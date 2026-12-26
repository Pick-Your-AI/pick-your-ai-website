"""Tests for routine review evidence and finding anchors."""
import copy
import json
import os
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / '.github' / 'scripts'))
with patch.dict(os.environ, {'REPO': 'example/repo', 'GITHUB_RUN_ID': '1', 'GITHUB_RUN_ATTEMPT': '1'}):
    import pullfrog_final
import pullfrog_routine as routine


class PrepareEvidenceTest(unittest.TestCase):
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
                    # Include both files for the specialist to exercise mixed evidence.
                    with patch.object(routine, 'CONTEXT', context), \
                         patch.object(pullfrog_final, 'load_packet', return_value=packet), \
                         patch.object(pullfrog_final, 'stage_evidence', side_effect=stage), \
                         patch.object(routine.subprocess, 'run'), \
                         patch.object(routine, 'scope_for', return_value=['image.svg', 'example.py']), \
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
