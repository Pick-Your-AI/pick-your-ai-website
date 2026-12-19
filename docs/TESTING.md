# Testing strategy

| Layer                                | Tool                                      | Location                                                             | What it proves                                                                                                                                                                                                                                                                                                                                                                          |
| ------------------------------------ | ----------------------------------------- | -------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Contract                             | Vitest + generated Ajv validators         | `tests/unit/contracts.test.ts`                                       | Upstream examples, baseline graph (59 edges) and ruleset (45 rules) validate; malformed payloads are rejected; the synthetic catalog validates, covers all 29 kinds, is tagged synthetic, and its references resolve                                                                                                                                                                    |
| Contract integrity                   | `scripts/contracts.mjs verify --upstream` | CI `quality` job                                                     | The vendored bytes equal upstream at the pinned SHA; the frozen baseline matches `UPSTREAM_SHA256SUMS`                                                                                                                                                                                                                                                                                  |
| Generated code                       | `npm run contracts:freshness`             | CI `quality` job, `tests/unit/generated-freshness.test.ts`           | Every declared output regenerates byte-for-byte in an isolated root, twice; missing, stale, extra, undeclared and untracked outputs are reported with a repair command                                                                                                                                                                                                                  |
| Contract generator inventory         | `npm run contracts:inventory`             | CI `unit` job (via `npm test`), `contracts/GENERATED_INVENTORY.json` | Generator presence, Node/CI/npm lockfile pins, `PROVENANCE.json` alignment, `.prettierignore`/`eslint.config.js` exclusions, `CODEOWNERS` review routing, and the 15-input / 3-output set (`contract-types.ts`, `validators.js`, `validators.d.ts`)                                                                                                                                     |
| Policy parity                        | Vitest + Python `reference/evaluate.py`   | `tests/unit/evaluator-parity.test.ts`                                | The TS evaluator reproduces `examples/evaluation-report.json` exactly and equals the Python reference on 7 scenarios. The Python part is skipped only when no Python 3 is installed; CI always has it                                                                                                                                                                                   |
| Domain scenarios (MASTER_PROMPT §11) | Vitest                                    | `tests/unit/scenarios.test.ts`                                       | Optional workstreams, contradictory selections, unknown compatibility, cross-tier and bidirectional invalidation, stale evidence after revisions, missing prices, unknown billing, currency mismatch, capture dates without a TTL, newer-snapshot invariance, version drift, revisions and history, import/export and share fragments, rejection of malformed or secret-bearing imports |
| Data layer                           | Vitest with an in-memory fake API         | `tests/unit/providers.test.ts`                                       | Fixture and HTTP providers return equal results; config selection; malformed JSON, schema-invalid payloads, wrong-revision responses, network failure with retry, HTTP 500/404, 409 conflicts; local repository CAS and corrupt-record handling                                                                                                                                         |
| Browser smoke + a11y                 | Playwright + axe                          | `tests/e2e/smoke.spec.ts`                                            | Every route renders an h1, the demo banner and the build SHA, with no page errors and no axe violations, on desktop 1440 px and Pixel 7. Flows covered: starter → mode switch → fail + invalidation → export → persistence → dark mode; selection buckets; share-link round trip; mobile cards                                                                                          |
| CES demo guard                       | Playwright                                | `tests/e2e/ces-demo-walkthrough.spec.ts`                             | The one-GPU starter still shows the values the CES 2027 script and offline card quote (website #359), on desktop 1440 px and Pixel 7                                                                                                                                                                                                                                                    |
| Route scroll reset                   | Playwright                                | `tests/e2e/route-scroll-reset.spec.ts`                               | A route change lands at the top at once, with no smooth-scroll animation, and stays there while the page content loads (website #359)                                                                                                                                                                                                                                                   |
| Build contract                       | `scripts/check-dist.mjs`                  | CI `build` job                                                       | `version.json` shape and commit, hashed assets                                                                                                                                                                                                                                                                                                                                          |
| Dependencies                         | `npm audit`, dependency review            | CI `audit`, `dependency-review`                                      | No high-severity production vulnerabilities                                                                                                                                                                                                                                                                                                                                             |
| Live site                            | Operations                                | `tests/e2e-live/**`, `scripts/deploy/verify-live.sh`                 | Owned by operations                                                                                                                                                                                                                                                                                                                                                                     |

Run locally:

```sh
npm run format:check && npm run lint && npm run typecheck
npm run contracts:verify
npm run contracts:inventory
npm run contracts:freshness
npm test
npm run build && npm run test:e2e
npm run audit
```

## Contract generator inventory and offline check

`contracts/GENERATED_INVENTORY.json` declares the Website contract generator
inventory ([issue #450](https://github.com/Pick-Your-AI/pick-your-ai-website/issues/450)):

- **Generator & regeneration command:** `scripts/generate-contract-types.mjs`,
  run locally with `npm run contracts:types` (after `npm ci` against
  `package-lock.json` lockfile v3 on Node `>=22`, `.nvmrc` `22`, CI
  `NODE_VERSION: '22'`).
- **Locked tooling:** `json-schema-to-typescript@16.0.0`, `ajv@8.20.0`,
  `ajv-formats@3.0.1`, and `prettier@3.10.2` (generator inline Prettier options
  `singleQuote: true`, `printWidth: 100`, parser `typescript`;
  `src/contracts/generated` excluded in `.prettierignore` and
  `eslint.config.js`).
- **Inputs & provenance:** reads `contracts/PROVENANCE.json` as the single
  source of truth for `sourceSha` and the 15 schema files under
  `contracts/v1/schemas/` (`Pick-Your-AI/pick-your-ai-research`, `contracts/v1`).
- **Declared outputs:** `src/contracts/generated/contract-types.ts`,
  `src/contracts/generated/validators.js`, and
  `src/contracts/generated/validators.d.ts`.
- **Review routing (`CODEOWNERS`):** entries in `CODEOWNERS` route reviews (they
  do not establish accepted ownership). Changes under `contracts/` route to
  `@CompleteDotTech`; changes to `scripts/generate-contract-types.mjs`,
  `package.json`, and `src/contracts/generated/` match the `*` default rule
  (`@CompleteDotTech` and `@Pick-Your-AI/lead-maintainers-main-website`).
  Upstream schema changes go through research issue `#40`.

Run the reproducible offline check directly (also exercised with
missing-generator, missing-output, and drift fixtures in CI `unit` via `npm test`
through `tests/unit/contract-generator-inventory.test.ts`):

```sh
npm run contracts:inventory
```

**Limits:** `contracts:inventory` verifies declared inventory metadata, runtime
and lockfile pins, `PROVENANCE.json` schema/SHA agreement, generator presence,
`CODEOWNERS` review routing, and input/output set completeness offline without
network access. It does not re-execute the generator; `npm run contracts:freshness`
(below) does that. Neither check fetches upstream GitHub
(`npm run contracts:verify -- --upstream`).

## Generated-file freshness

`npm run contracts:freshness` runs `scripts/check-generated-freshness.mjs`
([issue #448](https://github.com/Pick-Your-AI/pick-your-ai-website/issues/448);
detection [#451](https://github.com/Pick-Your-AI/pick-your-ai-website/issues/451),
CI use [#452](https://github.com/Pick-Your-AI/pick-your-ai-website/issues/452),
evidence and enrolment [#453](https://github.com/Pick-Your-AI/pick-your-ai-website/issues/453)).
It reads `contracts/GENERATED_INVENTORY.json`, copies `scripts/` and `contracts/`
into a temporary directory that shares only `node_modules`, runs the declared
generator there twice with `TZ=UTC` and `LC_ALL=C`, and compares the result with
`src/contracts/generated/` by path and by bytes. It never writes inside the
repository.

| Finding                  | Category         | Meaning                                                                | Repair                                                                   |
| ------------------------ | ---------------- | ---------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| `vendored-modified`      | upstream-vendor  | A file in `contracts/v1/` no longer matches its `PROVENANCE.json` hash | `npm run contracts:verify`; re-vendor with `npm run contracts:update`    |
| `vendored-missing`       | upstream-vendor  | A file listed in `PROVENANCE.json` is missing                          | As above                                                                 |
| `vendored-unlisted`      | upstream-vendor  | A file in `contracts/v1/` is not listed in `PROVENANCE.json`           | As above                                                                 |
| `stale-output`           | local-generation | Committed bytes differ from fresh output (a bounded diff is printed)   | `npm run contracts:types`, then commit                                   |
| `missing-output`         | local-generation | A declared output is missing from the working tree                     | `npm run contracts:types`, then commit                                   |
| `untracked-output`       | local-generation | A declared output exists but is not committed                          | `git add` the path                                                       |
| `stale-extra`            | local-generation | A file in the output directory is neither declared nor regenerated     | `git rm` the path                                                        |
| `undeclared-generated`   | local-generation | The generator writes a file the inventory does not declare             | Declare it, or stop generating it                                        |
| `declared-not-generated` | local-generation | A declared output is no longer produced                                | Restore the generator step, or retire the output                         |
| `missing-generator`      | local-generation | The declared generator file is gone                                    | Restore it, or retire its outputs                                        |
| `generator-failed`       | local-generation | The generator exited non-zero (its last error lines are printed)       | Run `npm run contracts:types` and fix the error                          |
| `nondeterministic`       | local-generation | Two runs with identical inputs produced different bytes                | Remove timestamps, absolute paths or ordering effects from the generator |

Upstream vendor findings come first in the report and never hide local
findings: an unrecorded schema edit shows both `vendored-modified` and the
`stale-output` it causes. Binary differences are reported as sizes and SHA-256
prefixes only, and text diffs stop after 40 lines, so CI logs stay small. In CI
the same report is written to the job summary.

**CI:** the `quality` job runs `npm run contracts:inventory && npm run contracts:freshness`
after the separate "Verify vendored contract against pinned upstream SHA" step,
on every pull request with no path filter. A change to the generator,
`package-lock.json`, the workflow or the inventory is therefore checked even when
no schema changed. The job feeds `ci-required`. Deployment workflows are untouched.

**Limits:** the check runs offline against the installed `node_modules`, so run
`npm ci` first (it reports `missing-dependencies` otherwise). The `untracked-output`
check needs a git checkout; outside one it is skipped and the summary reports
`gitChecked: false`. It covers the output family declared in the inventory and
nothing else (see the table below).

### Covered and outstanding artifact families

| Family                                   | Generator                             | Status                                                                                                                  |
| ---------------------------------------- | ------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| Contract types, validators, declarations | `scripts/generate-contract-types.mjs` | Covered: 3 declared outputs in `src/contracts/generated/`                                                               |
| Subset web fonts in `public/fonts/`      | `scripts/subset-fonts.mjs`            | Outstanding. Binary output; reproducibility across `subset-font` builds is not yet shown, so it is not a blocking check |
| `dist/` and `dist/version.json`          | `npm run build`                       | Not committed; checked by `scripts/check-dist.mjs` in the `build` job                                                   |

### Evidence: clean baseline, a previous false negative, the repaired rerun

`tests/unit/generated-freshness.test.ts` runs each case against a throwaway git
copy of the repository:

- **Clean baseline:** the live repository and a clean copy pass with two
  identical runs, and the copy's files and `git status` are unchanged afterwards.
- **Previous false negatives:** the old CI step
  (`npm run contracts:types && git diff --exit-code -- src/contracts/generated`,
  skipped when the generator file was absent) passed three broken states that the
  guard fails: a generator that writes a new, uncommitted validator; an
  uncommitted stray file in the output directory; and a removed generator.
- **Repaired rerun:** after a recorded schema change the guard reports
  `stale-output`; running `npm run contracts:types` clears it and leaves the
  `PROVENANCE.json` `sourceSha` pin unchanged.

### Enrolling a new generated output

1. Make the generator write the file inside `outputDirectory`.
2. Add it to `outputs` in `contracts/GENERATED_INVENTORY.json` with its `kind`
   and `description`.
3. Run `npm run contracts:types`, commit the output, and run
   `npm run contracts:inventory && npm run contracts:freshness`.
4. A new generator family needs its own inventory first; the guard checks one
   declared family per inventory file.

### Retiring an output

Remove the generator step, remove the entry from `outputs`, and `git rm` the file
in the same pull request. If only some of these happen, the guard reports
`declared-not-generated`, `stale-extra` or `undeclared-generated`.

### Intentional generator or tooling upgrades

Bump the package in `package.json` and `package-lock.json` (and the pinned
version under `tooling` in the inventory, which `contracts:inventory` checks), run
`npm ci && npm run contracts:types`, and commit the regenerated outputs with the
upgrade. Reviewers see the generated diff next to the version change. A contract
upgrade follows "Changing the contract" in `CONTRIBUTING.md`; the frozen Research
v1 baseline keeps its own verification in `contracts:verify`.

### Nondeterministic outputs

If two runs differ, the guard reports `nondeterministic` instead of
`stale-output`. Fix the cause (timestamps, absolute paths, locale, unstable
ordering, network input) before enrolling the output. An export that cannot be
made deterministic stays out of the inventory and is reviewed by hand in its pull
request, with the command and tool versions recorded in the PR description.

### Catalog Pipeline comparison

The Catalog Pipeline's `python scripts/render_docs.py --check`
([`validate.yml` at `0826f24`](https://github.com/Pick-Your-AI/pick-your-ai-catalog-pipeline/blob/0826f24ec5595c5467d48fb9ecced21058bbff9d/.github/workflows/validate.yml))
is the second adopter of the same pattern and is sufficient as it stands; this
work does not change it. Checked on 2026-12-16 at that commit:

| Behaviour                      | Website guard                    | Catalog renderer                                                      |
| ------------------------------ | -------------------------------- | --------------------------------------------------------------------- |
| Isolated, no repository writes | Temporary root                   | Renders in memory; `--check` never writes                             |
| Byte drift                     | `stale-output` with bounded diff | "Generated output drift" with the path, no diff                       |
| Missing output                 | `missing-output`                 | "Missing generated output"                                            |
| Unexpected extras              | Whole output directory           | `planning/issues/*.md` only; outputs elsewhere are named files        |
| Determinism                    | Two runs compared                | One run per check; two consecutive `--check` runs passed (85 outputs) |
| Required CI on every PR        | `quality` → `ci-required`        | `ci-required` job, no path filter                                     |

A stray file in its `docs/` directory is not reported, because the renderer
owns named files there rather than the whole directory. That is a deliberate
scope, not a gap that blocks this pattern.

## Visual regression and Lighthouse gates

`CI` requires the `visual-performance` job through `ci-required`. It checks
six full-page desktop screenshots: `/`, `/builder`, and `/catalog/model`, each
in light and dark themes. Baselines live in `tests/visual/baselines/`.
The tests fix the clock, locale, timezone, viewport, reduced motion, and theme;
wait for route content, the homepage's resolved fixture cost and evaluation, network idle, and fonts; and mask only the changing build
SHA. Fresh browser contexts keep saved drafts out of the baselines.

The screenshot environment uses the lockfile-pinned Playwright Chromium. Text
renders in the brand kit's self-hosted fonts (`--font-display`, `--font-body`,
`--font-mono` from `src/styles/brand/tokens.css`), so screenshots do not depend on
system fonts; the tests do not override the font variables. CI runs on
`ubuntu-24.04` and explicitly installs `fonts-dejavu-core`, so the generic
last-resort families resolve the same way. Chromium LCD text rendering
is disabled to avoid host-specific colored subpixel fringes. Other operating systems,
font versions, and browser versions can still render differently. Review any
runner-specific differences; do not raise tolerances to hide them. Pixel diffs
have zero allowed differing pixels beyond Playwright's default per-pixel color
threshold, and screenshots do not retry.

```sh
npm ci
npx playwright install --with-deps chromium
# Linux: install fonts-dejavu-core using your package manager.
npm run build
npm run test:visual
# Only after inspecting an intentional UI change:
npm run test:visual -- --update-snapshots
npm run test:visual
# Lighthouse uses the same pinned Chromium automatically.
npm run test:lighthouse
```

Visual tests serve the production build on port 4318; Lighthouse uses port 4319.
Lighthouse runs default mobile emulation and simulated throttling three times
per route. The median performance score must be at least 90; accessibility must
be 100 on **every** run. There are no ignored audits or score rounding overrides.
Reports, screenshots, traces, and diffs are retained as the
`visual-performance-reports` CI artifact for 14 days, including failed runs.
Lighthouse reports remain local/CI artifacts; they are not uploaded to a public
report service. Scores measure fixture-mode routes, not backend latency or all
possible builder states.

Baselines must be visually reviewed along with the source changes. Generate them
on Linux with the pinned browser and the documented fonts, then verify a second
run without updating snapshots. CI remains the authority for runner parity.

## Historical manual evidence

Manual Lighthouse 12 run on 2026-10-16 against `vite preview` (headless Chromium, mobile emulation with default throttling):

| Route            | Performance | Accessibility | Best practices | SEO                         | LCP   | CLS   |
| ---------------- | ----------- | ------------- | -------------- | --------------------------- | ----- | ----- |
| `/`              | 95          | 100           | 100            | 92 → 100 after `robots.txt` | 2.6 s | 0     |
| `/builder`       | 93          | 100           | 100            | 100                         | 2.8 s | 0.005 |
| `/catalog/model` | 95          | 100           | 100            | 100                         | 2.6 s | 0.042 |

The first builder run measured CLS 0.385, caused by the content swap after loading. Reserving viewport height for `main` fixed it.
