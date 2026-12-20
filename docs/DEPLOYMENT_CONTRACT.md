# Build contract (producer side)

This is the interface between the site build (this repository's `ci.yml`, owned by the site workstream) and the production deploy workflow (`deploy-production.yml`, owned by operations). The deploy runbook lives in `docs/operations/`.

## Inputs

| Variable            | Default                                 | Meaning                                                                                                                                                                                                                                                                                                                                                                                                                              |
| ------------------- | --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `PYAI_COMMIT_SHA`   | `GITHUB_SHA`, then `git rev-parse HEAD` | Commit stamped into `version.json`                                                                                                                                                                                                                                                                                                                                                                                                   |
| `VITE_DATA_MODE`    | `fixture`                               | `fixture` (synthetic data) or `http` (contract API). Any other value fails the build.                                                                                                                                                                                                                                                                                                                                                |
| `VITE_API_BASE_URL` | empty                                   | Contract API base URL, used only in `http` mode                                                                                                                                                                                                                                                                                                                                                                                      |
| `VITE_TEAM_API_URL` | `https://bridge.pickyour.ai`            | Team page (`src/data/team.ts`) and `/legal` (`src/pages/LegalPage.tsx`) bridge base URL. Not set by `ci.yml` or `deploy-production.yml`; set it on the `build` job in `ci.yml`. Changing this origin requires updating `connect-src` and `img-src` in `public/.htaccess` in the same release (operations-owned; see [Changing a security header or the CSP](operations/release-procedure.md#changing-a-security-header-or-the-csp)). |

## Output: `dist/`

- `index.html` - SPA entry and fallback for unknown/dynamic routes (Apache fallback to `/index.html`). It carries no canonical, so fallback responses do not alias to `/`.
- `<route>/index.html` for each non-root static route (`builder/`, `catalog/`, `compare/`, `templates/`, `methodology/`, `about/`, `team/`, `legal/`, `builds/`, `summary/`, `shared/`, `ascii-study/`) - prerendered copies of the SPA entry with that route's title, description, canonical, Open Graph/Twitter, and robots tags in the static HTML, so link previews from clients that do not run JavaScript show the page, not the homepage. Serving dependency: a real `<route>/` directory makes Apache `mod_dir` answer `GET /<route>` with `301 -> /<route>/` (`DirectorySlash`) unless operations first lands `DirectorySlash Off` plus an internal rewrite of an existing directory request to `<dir>/index.html` ahead of the SPA fallback in the operations-owned `.htaccess`. That keeps the no-slash canonical/`og:url`/sitemap form; without it `scripts/deploy/verify-live.sh` step 4 (no redirect following, requires `200`) fails and the deploy rolls back, so this output must not reach production before that operations change. `route-heads.json` records the emitted routes and heads; `scripts/check-dist.mjs` verifies each file and `sitemap.xml` against it.
- `version.json`:

  ```json
  {
    "commit": "<full sha>",
    "builtAt": "<ISO-8601>",
    "contractVersion": "1.0.0",
    "contractSourceSha": "<research repo sha>",
    "dataMode": "fixture"
  }
  ```

  `contractVersion` and `contractSourceSha` come from `contracts/PROVENANCE.json`. The footer shows the short commit SHA and data mode from the same object.

- `assets/*` — content-hashed JS, CSS, and images (safe to cache immutably).
- Other files copied from `public/` (favicon, `theme-init.js`, images, and the operations-owned `.htaccess`). These are not hashed and should be served with revalidation.

`node scripts/check-dist.mjs` verifies these properties; CI runs it after every build.

## CI

The `CI` workflow (`.github/workflows/ci.yml`) runs on pull requests and pushes to `release/**` branches. On pushes to `main`, the production deploy workflow runs the same checks through `workflow_call`.

| Job                 | Checks                                                                                                      |
| ------------------- | ----------------------------------------------------------------------------------------------------------- |
| `quality`           | `format:check`, `lint`, `typecheck`, `contracts:verify --upstream`, generated types are current             |
| `unit`              | `npm test` (Vitest)                                                                                         |
| `build`             | `npm run build` with `PYAI_COMMIT_SHA=${{ github.sha }}`, `check-dist.mjs`, upload artifact **`site-dist`** |
| `e2e`               | Playwright smoke + axe against `vite preview` of the `site-dist` artifact                                   |
| `audit`             | `npm run audit`                                                                                             |
| `dependency-review` | PRs only                                                                                                    |
| **`ci-required`**   | Aggregate; fails unless every job above succeeded (dependency review may be skipped outside PRs)            |

The deploy workflow calls `CI` with `uses: ./.github/workflows/ci.yml`, then downloads `site-dist` from the same run.
