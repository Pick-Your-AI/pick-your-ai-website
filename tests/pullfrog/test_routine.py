"""Tests for routine review evidence and finding anchors."""
import copy
import json
import os
from pathlib import Path
import re
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / '.github' / 'scripts'))
with patch.dict(os.environ, {'REPO': 'example/repo', 'GITHUB_RUN_ID': '1', 'GITHUB_RUN_ATTEMPT': '1'}):
    import pullfrog_final
from pullfrog_context import split_evidence
import pullfrog_routine as routine


class PrepareEvidenceTest(unittest.TestCase):
    def test_policy_requires_changed_additions_and_keeps_file_level_rule(self):
        policy = routine.LEAD_POLICY
        self.assertIn('context lines are reference only', policy)
        self.assertIn('labeled additions within file_inventory.changed_lines', policy)
        self.assertIn('no added-line range in file_inventory, use line 0', policy)
        packet = {'file_inventory': [{'path': 'example.py', 'changed_lines': [[6, 6]]}]}
        with self.assertRaises(ValueError):
            routine.anchored_findings([{'path': 'example.py', 'line': 5}], packet)
        self.assertEqual(routine.anchored_findings([{'path': 'example.py', 'line': 6}], packet),
                         [{'path': 'example.py', 'line': 6}])

    def test_tests_question_asks_only_for_missing_cases(self):
        question = routine.ROLES['tests'][2]
        self.assertNotIn('existing test', question)
        self.assertIn('Report only a missing case, on the added line', question)

    def test_every_reviewer_reads_the_whole_change(self):
        files = ['src/api.py', 'docs/guide.md', 'tests/test_limits.py']
        patches = {path: (f'diff --git a/{path} b/{path}\n--- a/{path}\n+++ b/{path}\n'
                          '@@ -1 +1 @@\n-old\n+new\n') for path in files}
        # The files that match a topic still decide only which specialists run.
        self.assertEqual(routine.scope_for('contracts', patches), ['src/api.py'])
        self.assertEqual(routine.scope_for('tests', patches), ['tests/test_limits.py'])
        inventory = [{'path': path, 'changed_lines': [[1, 1]]} for path in files]
        # This caller names a changed function, not a changed file.
        callers = [{'path': 'web/client.py', 'lines': ['load_limits()']}]
        for role in routine.ROLES:
            with self.subTest(role=role), tempfile.TemporaryDirectory() as tmp:
                context = Path(tmp) / 'context.json'
                packet = {
                    'repository': 'example/repo', 'pr': 1, 'head_sha': 'a' * 40,
                    'base_sha': 'b' * 40, 'diff_base': 'b' * 40, 'title': '', 'body': '',
                    'issues': [], 'evidence_limits': {}, 'related_sources': callers,
                    'files': files, 'file_inventory': inventory,
                    'diff': ''.join(patches.values()), 'diff_parts': [], 'evidence_files': [],
                }
                captured = []
                def stage(c, reports, expected_model):
                    captured.append(copy.deepcopy(c))
                env = {'REVIEW_LANE': role, 'REVIEW_MODEL': routine.ROLES[role][0]}
                with patch.object(routine, 'CONTEXT', context), \
                     patch.object(pullfrog_final, 'load_packet', return_value=packet), \
                     patch.object(pullfrog_final, 'stage_evidence', side_effect=stage), \
                     patch.object(routine.subprocess, 'run'), \
                     patch.dict(os.environ, env, clear=True):
                    routine.prepare()
                prepared = captured[0]
                self.assertEqual(prepared['files'], files)
                self.assertEqual(prepared['file_inventory'], inventory)
                self.assertEqual(prepared['related_sources'], callers)
                self.assertEqual(re.findall(r'^diff --git a/(\S+)', prepared['diff'], re.M), files)
                task = context.with_name('task.txt').read_text()
                # Only the lead may still call a review incomplete over unchanged code.
                self.assertEqual('even when unchanged code such as a caller or test is not supplied' in task,
                                 role != 'lead')

    def test_split_lead_stages_embedded_line_separators_losslessly(self):
        separators = '\r\v\f\x1c\x1d\x1e\x85\u2028\u2029'
        diff = ('diff --git a/example.py b/example.py\n--- a/example.py\n+++ b/example.py\n'
                '@@ -1 +1 @@\n-old\n+value = "a' + separators + r'\u2028' + 'b"\n')
        pages, task = self.stage_split_diff(diff, 'lead')
        expected = r'[L1] +value = "a\r\v\f\x1c\x1d\x1e\x85\u2028\u2029\\u2028b"'
        self.assertIn(expected + '\n', pages)
        self.assertNotIn('\u2028', pages)
        self.assertIn('backslashes', task)

    def test_split_diff_stages_wrapped_rows_losslessly(self):
        header = ('diff --git a/example.py b/example.py\n--- a/example.py\n+++ b/example.py\n'
                  '@@ -1,2 +1 @@\n')
        first = '-' + 'a' * 899
        middle = '-' + 'b' * 899
        last = '-c'
        addition = '+' + 'd' * 28000 + '[L999] +looks like another addition'
        for role in ('lead', 'behavior'):
            for deletions in ((first + middle, last), (first, middle + last)):
                with self.subTest(role=role, first_row_length=len(deletions[0])):
                    diff = '\n'.join((header.rstrip('\n'), *deletions, addition)) + '\n'
                    pages, task = self.stage_split_diff(diff, role)
                    physical_rows = pages.split('--- Candidate diff ---\n', 1)[1].splitlines()
                    rows = []
                    for row in physical_rows:
                        if row.startswith(r'\> '):
                            rows[-1] += row[3:]
                        else:
                            rows.append(row)
                    self.assertEqual(rows, [*header.splitlines(), *deletions, '[L1] ' + addition])
                    self.assertIn(r'\> ', task)

    def stage_split_diff(self, diff, role):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / '.git' / 'info').mkdir(parents=True)
            context = root / 'review' / 'context.json'
            context.parent.mkdir()
            stage = root / 'stage'
            packet = {
                'repository': 'example/repo', 'pr': 1, 'head_sha': 'a' * 40,
                'base_sha': 'b' * 40, 'diff_base': 'b' * 40, 'title': '', 'body': '',
                'issues': [], 'evidence_limits': {}, 'related_sources': [],
                'prior_reviews': [], 'review_comments': [],
                'files': ['example.py'],
                'file_inventory': [{'path': 'example.py', 'changed_lines': [[1, 1]]}],
                'diff': diff,
            }
            split_evidence(context, packet)
            # Force the fragment path for short fixtures as well.
            if not packet['diff_parts']:
                name = 'evidence-0001.txt'
                (context.parent / name).write_text(json.dumps(diff) + '\n')
                packet.update(diff='', diff_parts=[name], evidence_files=[name])
                context.write_text(json.dumps(packet))
            env = {'REVIEW_LANE': role, 'REVIEW_MODEL': routine.ROLES[role][0]}
            previous = Path.cwd()
            try:
                os.chdir(root)
                with patch.object(routine, 'CONTEXT', context), \
                     patch.object(pullfrog_final, 'CONTEXT', context), \
                     patch.object(pullfrog_final, 'stage_directory', return_value=stage), \
                     patch.object(pullfrog_final, 'load_packet', return_value=packet), \
                     patch.object(routine.subprocess, 'run'), patch.dict(os.environ, env, clear=True):
                    routine.prepare()
            finally:
                os.chdir(previous)
            pages = ''.join(p.read_text() for p in sorted(stage.glob('page-*.txt')))
            return pages, context.with_name('task.txt').read_text()

    def test_transformed_and_source_diffs_in_all_lanes_and_storage_modes(self):
        svg = ('diff --git a/image.svg b/image.svg\n--- a/image.svg\n+++ b/image.svg\n'
               '@@ -13510 +13510 @@\n-fill="red"\n+fill="blue"\n')
        code = ('diff --git a/example.py b/example.py\n--- a/example.py\n+++ b/example.py\n'
                '@@ -5,2 +5,2 @@\n context\n-old\n+new\n')
        for role in ('lead', 'behavior'):
            for split in (False, True):
                with self.subTest(role=role, split=split), tempfile.TemporaryDirectory() as tmp:
                    root = Path(tmp)
                    context = root / 'context.json'
                    packet = {
                        'repository': 'example/repo', 'pr': 1, 'head_sha': 'a' * 40,
                        'base_sha': 'b' * 40, 'diff_base': 'b' * 40, 'title': '', 'body': '',
                        'issues': [], 'evidence_limits': {}, 'related_sources': [],
                        'files': ['image.svg', 'example.py'],
                        'file_inventory': [
                            {'path': 'image.svg', 'representation': 'token diff', 'changed_lines': [[1, 1]]},
                            {'path': 'example.py', 'changed_lines': [[6, 6]]},
                        ],
                        'diff': '' if split else svg + code,
                        'diff_parts': ['evidence-0001.txt'] if split else [],
                        'evidence_files': ['evidence-0001.txt'] if split else [],
                    }
                    if split:
                        (root / 'evidence-0001.txt').write_text(json.dumps(svg + code) + '\n')
                    captured = []
                    def stage(c, reports, expected_model):
                        captured.append(copy.deepcopy(c))
                    env = {'REVIEW_LANE': role, 'REVIEW_MODEL': routine.ROLES[role][0]}
                    with patch.object(routine, 'CONTEXT', context), \
                         patch.object(pullfrog_final, 'load_packet', return_value=packet), \
                         patch.object(pullfrog_final, 'stage_evidence', side_effect=stage), \
                         patch.object(routine.subprocess, 'run'), \
                         patch.dict(os.environ, env, clear=True):
                        routine.prepare()
                    prepared = captured[0]
                    self.assertIn(svg, prepared['diff'])
                    self.assertNotIn('[L13510]', prepared['diff'])
                    self.assertIn('[L5]  context\n', prepared['diff'])
                    self.assertIn('[L6] +new\n', prepared['diff'])
                    self.assertIn('file_inventory.changed_lines', context.with_name('task.txt').read_text())
                    findings = [{'path': 'image.svg', 'line': 1}, {'path': 'example.py', 'line': 6}]
                    self.assertEqual(routine.anchored_findings(findings, prepared), findings)
                    with self.assertRaises(ValueError):
                        routine.anchored_findings([{'path': 'image.svg', 'line': 13510}], prepared)
                    if split:
                        self.assertFalse((root / 'evidence-0001.txt').exists())


if __name__ == '__main__':
    unittest.main()
