# Agent and contributor instructions — pickyour.ai (website)

This repository is the PickYour.AI website: a static React + TypeScript SPA served by Apache on GoDaddy shared hosting. Read `CONTRIBUTING.md` and `docs/ARCHITECTURE.md` before changing code.

## Non-negotiables

- **The research contract is authoritative.** `contracts/v1/` is vendored verbatim from `Pick-Your-AI/pick-your-ai-research` at the SHA in `contracts/PROVENANCE.json`. Never edit it by hand. Re-vendor with `npm run contracts:update -- --ref <sha>`; propose contract changes through research issue #40.
- **Use canonical identifiers.** Component kinds, tiers, outcome states (`pass`/`fail`/`unknown`/`skipped`), and severities (`info`/`warning`/`error`) come from the contract. Do not invent new enums or a separate compatibility policy; evaluation consumes `baseline/core-dependency-graph.json` and `baseline/core-ruleset.json`.
- **Generated types are generated.** `src/contracts/generated/` is produced by `npm run contracts:types`. Do not edit it; CI fails if it drifts.
- **No fabricated facts.** Fixtures are synthetic and must be labelled as such in the UI. Never present invented prices, benchmarks, citations, vendor names, or compatibility verdicts as real.
- **Unknown is not pass.** Missing information must surface as `unknown`, never as compatible.
- **Static only.** The host has no Node runtime. `npm run build` must produce a fully static `dist/` (see `docs/ARCHITECTURE.md` and the build contract in `docs/DEPLOYMENT_CONTRACT.md`).
- **Accessibility.** Target WCAG 2.2 AA. Never convey status with colour alone.
- **No secrets.** Never commit credentials, `.env` files with values, or private build content.

## Ownership

Operations files — `public/.htaccess`, `.github/workflows/deploy-production.yml` and any workflow other than `ci.yml`, `scripts/deploy/**`, `tests/e2e-live/**`, `docs/operations/**`, `docs/research/pcpartpicker-*` — are owned by the operations workstream. Request changes rather than editing them directly.

## Before you open a PR

```sh
npm ci
npm run format:check && npm run lint && npm run typecheck
npm run contracts:verify
npm test
npm run build && npm run test:e2e
npm run audit
```

Work on a `feat/…`, `fix/…`, `docs/…`, or `ci/…` branch. Merge only through a PR with the `ci-required` check green.

## Decisions and escalation

For unresolved decisions, follow [CONTRIBUTING.md#routing-decisions](CONTRIBUTING.md#routing-decisions)
and the [canonical escalation guide](https://github.com/Pick-Your-AI/.github/blob/main/docs/governance/ESCALATION.md).
Refresh private routing evidence before choosing a recipient. Report unresolved
roles and failed or stale lookups explicitly; do not infer accepted ownership from
membership or access. Preserve the existing assignee, local gates and private-reporting
boundaries. The organization governance change merged on 2026-10-30
(Pick-Your-AI/.github#23); published policy alone does not establish current
private snapshots, accepted ownership, active routing, permission changes
or recurring jobs.

## Automated review

Pullfrog reviews every pull request and every new issue in this repo, running
`deepseek-v4.1-flash-fast` through the Coral Bricks gateway. Two workflows:
`.github/workflows/pullfrog-review.yml` for pull requests and
`.github/workflows/pullfrog-issue-review.yml` for issues. Both post as `pullfrog[bot]`.

**Both reviewers are advisory.** Neither is a required check and neither blocks a merge.
Their threads still get resolved, but nobody waits on them and nobody has to act on a
finding.

Add the `no-review` label to a pull request or an issue to skip it. Pullfrog reviews a
pull request once, when it opens or becomes ready for review, so pushing a fix does not
trigger another round.

### Handling review feedback

1. Poll the pull request for new reviewer comments.
2. For each finding, decide whether it is real and in scope. Fix it if so. If it is not,
   say why in a reply (wrong, out of scope, or already handled) and move on.
3. Commit the fix and push.
4. Reply on the thread naming what changed (for example `fixed in <sha>`), or give the
   reason you are declining, then resolve the thread either way.

On issues, Pullfrog posts at most one comment, and only when something would change what
a maintainer does next. Most issues get no comment at all. It never labels, closes or
edits an issue, so there is nothing to resolve there.
