# Build contract (producer side)

This is the interface between the site build (this repository's `ci.yml`, owned by the site workstream) and the production deploy workflow (`deploy-production.yml`, owned by operations). The deploy runbook lives in `docs/operations/`.

## Inputs

| Variable            | Default                                 | Meaning                                                                               |
| ------------------- | --------------------------------------- | ------------------------------------------------------------------------------------- |
| `PYAI_COMMIT_SHA`   | `GITHUB_SHA`, then `git rev-parse HEAD` | Commit stamped into `version.json`                                                    |
| `VITE_DATA_MODE`    | `fixture`                               | `fixture` (synthetic data) or `http` (contract API). Any other value fails the build. |
| `VITE_API_BASE_URL` | empty                                   | Contract API base URL, used only in `http` mode                                       |

## Output: `dist/`

- `index.html` - SPA entry and fallback for unknown/dynamic routes (Apache fallback to `/index.html`). It carries no canonical, so fallback responses do not alias to `/`.
- `<route>/index.html` for each non-root static route (`builder/`, `catalog/`, `compare/`, `templates/`, `methodology/`, `about/`, `team/`, `legal/`, `builds/`, `summary/`, `shared/`, `ascii-study/`) - prerendered copies of the SPA entry with that route's title, description, canonical, Open Graph/Twitter, and robots tags in the static HTML, so link previews from clients that do not run JavaScript show the page, not the homepage. Apache serves the real directory directly; no fallback rule change is needed. `route-heads.json` records the emitted routes and heads; `scripts/check-dist.mjs` verifies each file and `sitemap.xml` against it.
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

Workflow `CI` (`.github/workflows/ci.yml`) runs on `pull_request`, `push` to any branch, and `workflow_call`. Jobs:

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
