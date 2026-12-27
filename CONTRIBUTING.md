# Contributing to pickyour.ai

Current team and Project names: [organization naming register](https://github.com/Pick-Your-AI/.github/blob/ce8c876f6331b4f427d7fc8c2deff4776d003cf5/docs/NAMING.md).

## Setup

Requirements: Node 22 LTS or newer, npm, git.

```sh
npm ci
npx playwright install chromium   # once, for end-to-end tests
npm run dev                        # http://localhost:5173
```

Copy `.env.example` to `.env.local` to change the data provider (`VITE_DATA_MODE=fixture|http`).

## Workflow

1. Open or pick an issue. Implementation issues link their research counterpart in `Pick-Your-AI/pick-your-ai-research`; do not duplicate research issues here.
2. Branch from `main`. Maintainers use `feat/…`, `fix/…`, `docs/…` or `ci/…`; early contributors use `contrib/<your-login>/<topic>`; other contributors work from a fork.
3. Keep changes small. Follow the existing code style; Prettier and ESLint are enforced.
4. Run the checks listed in `AGENTS.md`.
5. Open a PR using the template. Fill in traceability (research issues, contract dependencies, acceptance criteria, tests, unknowns).
6. `main` is protected: merging requires approvals from two different reviewers other than the author and the `ci-required` check, and only maintainers merge. Every merge to `main` deploys to production automatically.

The [organization contributing rules](https://github.com/Pick-Your-AI/.github/blob/main/CONTRIBUTING.md) define roles, credentials and enforcement.

## Access and roles

Access is granted through the Pick-Your-AI GitHub teams. The model below was first reported in [PR #317](https://github.com/Pick-Your-AI/pick-your-ai-website/pull/317); current GitHub team and repository settings govern installed permissions. Parent teams under `Organization Maintainers` get Triage; push access is held by the child teams listed below.

| Role                   | Team                                                                                                        | Access to this repository                               |
| ---------------------- | ----------------------------------------------------------------------------------------------------------- | ------------------------------------------------------- |
| Lead maintainers       | [Lead Maintainers - Main Website](https://github.com/orgs/Pick-Your-AI/teams/lead-maintainers-main-website) | Maintain                                                |
| Site team              | [Main Website](https://github.com/orgs/Pick-Your-AI/teams/main-website)                                     | Write                                                   |
| Website maintainers    | [Maintainers - Main Website](https://github.com/orgs/Pick-Your-AI/teams/maintainers-main-website)           | Maintain                                                |
| `Websites` parent team | [Websites](https://github.com/orgs/Pick-Your-AI/teams/websites)                                             | Triage                                                  |
| Early contributors     | [Early Contributors](https://github.com/orgs/Pick-Your-AI/teams/early-contributors)                         | Write, on branches named `contrib/<your-login>/<topic>` |
| Other contributors     | Anyone else                                                                                                 | Fork and pull request                                   |

Access levels were read back from GitHub on 2026-12-14; current team and repository settings govern. Team pages list current members. To join a team, start in the Pick Your AI Discord: request the GitHub organization through the bot, then use the bot's team picker, where the team's leads and maintainers vote. Nobody is added to a team by direct invitation. See also the [accepted delegation record](https://github.com/Pick-Your-AI/.github/issues/18). Organization administrators retain the authority described in the organization contributing rules. Team membership grants access but does not waive the review and CI requirements above.

## npm scripts

| Script                    | Purpose                                                                        |
| ------------------------- | ------------------------------------------------------------------------------ |
| `dev`                     | Vite dev server                                                                |
| `build`                   | Type-check and build the static site into `dist/` (writes `dist/version.json`) |
| `preview`                 | Serve `dist/` on port 4317                                                     |
| `format` / `format:check` | Prettier                                                                       |
| `lint`                    | ESLint (zero warnings)                                                         |
| `typecheck`               | `tsc -b` in strict mode                                                        |
| `contracts:verify`        | Check vendored contract hashes (`-- --upstream` also compares with GitHub)     |
| `contracts:update`        | Re-vendor `contracts/v1` (`-- --ref <sha>`)                                    |
| `contracts:types`         | Regenerate TypeScript types, validators, and declarations from JSON Schemas    |
| `contracts:inventory`     | Offline check of declared generator, constraints, provenance SHA, and outputs  |
| `vocab:patch`             | Generate a Knowledge Base patch from the website index                         |
| `vocab:check`             | Check glossary references against the pinned Knowledge Base dictionary         |
| `vocab:pin`               | Verify a reviewed dictionary revision and update its citations                 |
| `test`                    | Vitest unit and integration tests                                              |
| `test:e2e`                | Playwright smoke and axe accessibility tests against `vite preview`            |
| `audit`                   | `npm audit` for production dependencies (high and above)                       |

## Updating the vocabulary

Edit [INDEX.md](INDEX.md) when a definition moves. Give each local file one bullet with a matching path and link label. Run `npm test` to check paths, identifiers, glossary citations, and the export.

On vocabulary changes, CI checks the pinned dictionary and offers a `website-index` patch when the [Knowledge Base hand-back](https://github.com/Pick-Your-AI/pick-your-ai-knowledge-base/blob/main/vocab/pick-your-ai-website.yaml) differs. These cross-repository checks are advisory.

Preview the patch in the pull request’s **CI** run. After merge, download the artifact from **Deploy production** for the merged revision. Review the source commit and the changed rows, then run `git apply website-index.patch` from the Knowledge Base root. Review the diff in the existing hand-back PR.

If that branch has its own edits, generate the patch against the local Knowledge Base checkout instead. From the website root, with the other checkout at `../Knowledge-Base`, run

```sh
npm run --silent vocab:patch -- ../Knowledge-Base > ../website-index.patch
git -C ../Knowledge-Base apply --allow-empty ../website-index.patch
```

An empty patch means the index already matches. The patch covers only `index` and records the website commit that supplies its rows. Other sections may cite older revisions. If the patch says `local preview`, regenerate it after committing the index and its files. Leads review definitions, freeze requests and readiness separately.

To adopt a reviewed dictionary change, run `npm run vocab:pin -- <full-commit-sha>`. It checks shared IDs, deprecated concepts and the class and status of glossary meta terms before updating citations in `AGENTS.md`, `INDEX.md`, `GLOSSARY.md` and both public reader guides. Review any meaning changes and run `npm test`. Use `npm run vocab:check` for a read-only check of the current revision.

## Changing the contract

The contract is owned by the research repository. To adopt a new upstream version:

1. Get the change merged upstream (governed by research issue #40).
2. `npm run contracts:update -- --ref <new sha>` then `npm run contracts:types`.
3. Point `public/llms.txt` and `public/llms-full.txt` at the new SHA, and update the contract version in `public/llms-full.txt` (see `docs/AI_READERS.md`). `npm test` fails until they match `contracts/PROVENANCE.json`.
4. Run `npm run contracts:inventory` (checks generator, runtime/lockfile pins, `PROVENANCE.json` agreement, and declared outputs), fix any type errors and fixture validation failures, update `CHANGELOG.md`, and open a PR.

See `docs/DATA_INTEGRATION.md` for the full process.

## Toolchain major upgrades

[Issue #20](https://github.com/Pick-Your-AI/pick-your-ai-website/issues/20) tracks deliberate evaluation of major toolchain upgrades. The earlier Dependabot PRs [#3](https://github.com/Pick-Your-AI/pick-your-ai-website/pull/3), [#4](https://github.com/Pick-Your-AI/pick-your-ai-website/pull/4), [#5](https://github.com/Pick-Your-AI/pick-your-ai-website/pull/5) and [#6](https://github.com/Pick-Your-AI/pick-your-ai-website/pull/6) were closed because they targeted the pre-bootstrap tree; closing them did not establish upgrade compatibility. [PR #28](https://github.com/Pick-Your-AI/pick-your-ai-website/pull/28) added the current Dependabot major-version ignores for TypeScript, ESLint, `@eslint/js` and `@types/node`. Node types follow the Node 22 runtime baseline.

Before adopting a major, record its migration requirements and compatibility with the actual runtime, TypeScript/ESLint configuration, plugins and generated contract tooling. Test the proposed lockfile with the full `AGENTS.md` checks, document failures or deferral reasons in #20, and submit a focused PR. The ignore rules are a deferral mechanism, not evidence that the evaluation is complete.

## Commit messages

Use imperative, conventional-style subjects (`feat: …`, `fix: …`, `docs: …`, `ci: …`, `chore: …`).

## Routing decisions

For an unresolved decision, first read the existing issue, its assignees, relevant
decision record and related pull requests. Preserve accepted ownership and local
review, evidence, security and release requirements. Routing identifies a contact;
it does not grant access, appoint an owner, authorize publication or waive a gate.

Use the canonical [escalation guide](https://github.com/Pick-Your-AI/.github/blob/main/docs/governance/ESCALATION.md) and
[versioned routing policy](https://github.com/Pick-Your-AI/.github/blob/main/governance/escalation-policy.json). The organization governance change
merged on 2026-10-30 (Pick-Your-AI/.github#23). A merged policy does not establish
fresh private routing snapshots, accepted ownership, effective permissions or
active tooling; validate those independently before choosing a recipient.

The order is repository team → repository maintainer → repository lead maintainer
→ applicable parent teams → CompleteDotTech. Record a disposition at each level,
including unresolved, vacant, pending-acceptance or inaccessible roles; membership,
team-management status and repository permissions do not establish accepted
operational ownership. Keep owner placeholders for the final fallback. Do not
silently skip an unresolved role or treat a proposed mapping as accepted.

The `Main Website` team has no GitHub team maintainer yet, so the maintainer stage
is vacant. Its [approved interim fallback](https://github.com/Pick-Your-AI/.github/blob/main/docs/governance/DECISIONS.md#interim-fallbacks)
is `Lead Maintainers - Main Website`, which also reviews changes under `CODEOWNERS`.
Record the vacancy when you use it.

An operator with read access must refresh the private snapshot before resolving:

```sh
python /path/to/org-checkout/governance/router.py refresh --policy /path/to/org-checkout/governance/escalation-policy.json --snapshot /private/path/routing-snapshot.json --status /private/path/routing-status.json &&
python /path/to/org-checkout/governance/router.py resolve --policy /path/to/org-checkout/governance/escalation-policy.json --snapshot /private/path/routing-snapshot.json --repo Pick-Your-AI/pick-your-ai-website --max-age-seconds 86400 --status /private/path/routing-status.json
```

Here `86400` is an **operator-selected example**, not an approved default. Select
an appropriate explicit maximum age; a proposed policy value does not supply one.
Check that refresh succeeded. If refresh fails, stop recipient selection and
report the failure; the last successful snapshot is retained for diagnosis, not
as a current route. Report stale or incomplete coverage explicitly. Keep snapshots,
raw API responses, rosters and private
identities outside public Git and public issues. Share only the necessary public
team destination and a sanitized decision summary.

When escalation is needed, include the decision needed, current responsible role,
prior disposition and proposed next recipient. Reuse information already in the
issue or PR; routine contributions need no full escalation history. Send nothing
and change no assignment automatically. Sensitive reports follow the existing
private security/support process.
