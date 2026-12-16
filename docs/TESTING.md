# Testing strategy

| Layer                                | Tool                                       | Location                                                             | What it proves                                                                                                                                                                                                                                                                                                                                                                          |
| ------------------------------------ | ------------------------------------------ | -------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Contract                             | Vitest + generated Ajv validators          | `tests/unit/contracts.test.ts`                                       | Upstream examples, baseline graph (59 edges) and ruleset (45 rules) validate; malformed payloads are rejected; the synthetic catalog validates, covers all 29 kinds, is tagged synthetic, and its references resolve                                                                                                                                                                    |
| Contract integrity                   | `scripts/contracts.mjs verify --upstream`  | CI `quality` job                                                     | The vendored bytes equal upstream at the pinned SHA; the frozen baseline matches `UPSTREAM_SHA256SUMS`                                                                                                                                                                                                                                                                                  |
| Generated code                       | `contracts:types` + `git diff --exit-code` | CI `quality` job                                                     | Types and validators are current                                                                                                                                                                                                                                                                                                                                                        |
| Contract generator inventory         | `npm run contracts:inventory`              | CI `unit` job (via `npm test`), `contracts/GENERATED_INVENTORY.json` | Generator presence, Node/CI/npm lockfile pins, `PROVENANCE.json` alignment, `.prettierignore`/`eslint.config.js` exclusions, `CODEOWNERS` review routing, and the 15-input / 3-output set (`contract-types.ts`, `validators.js`, `validators.d.ts`)                                                                                                                                     |
| Policy parity                        | Vitest + Python `reference/evaluate.py`    | `tests/unit/evaluator-parity.test.ts`                                | The TS evaluator reproduces `examples/evaluation-report.json` exactly and equals the Python reference on 7 scenarios. The Python part is skipped only when no Python 3 is installed; CI always has it                                                                                                                                                                                   |
| Domain scenarios (MASTER_PROMPT §11) | Vitest                                     | `tests/unit/scenarios.test.ts`                                       | Optional workstreams, contradictory selections, unknown compatibility, cross-tier and bidirectional invalidation, stale evidence after revisions, missing prices, unknown billing, currency mismatch, capture dates without a TTL, newer-snapshot invariance, version drift, revisions and history, import/export and share fragments, rejection of malformed or secret-bearing imports |
| Data layer                           | Vitest with an in-memory fake API          | `tests/unit/providers.test.ts`                                       | Fixture and HTTP providers return equal results; config selection; malformed JSON, schema-invalid payloads, wrong-revision responses, network failure with retry, HTTP 500/404, 409 conflicts; local repository CAS and corrupt-record handling                                                                                                                                         |
| Browser smoke + a11y                 | Playwright + axe                           | `tests/e2e/smoke.spec.ts`                                            | Every route renders an h1, the demo banner and the build SHA, with no page errors and no axe violations, on desktop 1440 px and Pixel 7. Flows covered: starter → mode switch → fail + invalidation → export → persistence → dark mode; selection buckets; share-link round trip; mobile cards                                                                                          |
| Build contract                       | `scripts/check-dist.mjs`                   | CI `build` job                                                       | `version.json` shape and commit, hashed assets, `dist/route-heads.json` present, each prerendered `<route>/index.html` title/canonical/`og:url`/robots matching it, and `dist/sitemap.xml` listing exactly the indexable routes; `tests/unit/prerender-heads.test.ts` covers the head rewriting itself                                                                                  |
| CES demo guard                       | Playwright                                 | `tests/e2e/ces-demo-walkthrough.spec.ts`                             | The one-GPU starter still shows the values the CES 2027 script and offline card quote (website #359), on desktop 1440 px and Pixel 7                                                                                                                                                                                                                                                    |
| Route scroll reset                   | Playwright                                 | `tests/e2e/route-scroll-reset.spec.ts`                               | A route change lands at the top at once, with no smooth-scroll animation, and stays there while the page content loads (website #359)                                                                                                                                                                                                                                                   |
| Build contract                       | `scripts/check-dist.mjs`                   | CI `build` job                                                       | `version.json` shape and commit, hashed assets                                                                                                                                                                                                                                                                                                                                          |
| Dependencies                         | `npm audit`, dependency review             | CI `audit`, `dependency-review`                                      | No high-severity production vulnerabilities                                                                                                                                                                                                                                                                                                                                             |
| Live site                            | Operations                                 | `tests/e2e-live/**`, `scripts/deploy/verify-live.sh`                 | Owned by operations                                                                                                                                                                                                                                                                                                                                                                     |

Run locally:

```sh
npm run format:check && npm run lint && npm run typecheck
npm run contracts:verify
npm run contracts:inventory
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
network access. It does not re-execute `npm run contracts:types` to diff
generated bytes against freshly compiled output (run
`npm run contracts:types && git diff --exit-code -- src/contracts/generated`),
and it does not fetch upstream GitHub (`npm run contracts:verify -- --upstream`).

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
