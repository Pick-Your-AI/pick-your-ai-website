<!-- showcase:banner:start -->
<p align="center">
  <img src="docs/images/banner.png" alt="pick-your-ai-website by Pick Your AI" width="100%">
</p>
<!-- showcase:banner:end -->

<!-- showcase:nav:start -->

**Pick Your AI** · [All repositories](https://github.com/Pick-Your-AI) · [Docs](docs/) · [Contributing](CONTRIBUTING.md) · [Security](SECURITY.md)
<!-- showcase:nav:end -->

<div align="center">

# Pick Your AI

<!-- showcase:badges:start -->

![Node 22+](https://img.shields.io/badge/node-22%2B-115E59?logo=nodedotjs&logoColor=white)
![Type Web app](https://img.shields.io/badge/type-Web%20app-0F766E)
![License MIT](https://img.shields.io/badge/license-MIT-115E59)
[![CI](https://github.com/Pick-Your-AI/pick-your-ai-website/actions/workflows/ci.yml/badge.svg)](https://github.com/Pick-Your-AI/pick-your-ai-website/actions/workflows/ci.yml)
<!-- showcase:badges:end -->

<!-- showcase:tagline:start -->
<!-- showcase:tagline:generated sha256=e569aedf3a8db7b4b22525b6d63d9411ccb2fcacab66fb2f518e333fe994b22b -->

**PCPartPicker-inspired web builder for Pick Your AI stacks, previewing compatibility and costs with synthetic data.**
<!-- showcase:tagline:end -->

</div>

---

## About

**Build a compatible AI stack, part by part.** Pick Your AI is a volunteer project that is being set up as a non-profit, building a web-based builder for complete AI solutions in the spirit of a PC parts list: choose a workload and deployment mode, then models, infrastructure, data, tooling, and deployment evidence while checking compatibility as you go. Pick Your AI is independent of PCPartPicker.

> [!NOTE]
> **Preview status.** The real component catalog is still being researched. Every component, price, and compatibility result on the site today is **synthetic demonstration data**, labelled as such. Unknown information is never treated as compatible.

- Research and contracts: [Pick-Your-AI/pick-your-ai-research](https://github.com/Pick-Your-AI/pick-your-ai-research)
- Brand kit: [Pick-Your-AI/pick-your-ai-brand-kit](https://github.com/Pick-Your-AI/pick-your-ai-brand-kit) (design tokens, self-hosted fonts, and mark; version in the header of [`src/styles/brand/tokens.css`](src/styles/brand/tokens.css))
- Website delivery board: [Project 3](https://github.com/orgs/Pick-Your-AI/projects/3) · [Program tracking](https://github.com/Pick-Your-AI/pick-your-ai-website/issues/1)
- Contributor recognition planning: [pick-your-ai-leaderboard](https://github.com/Pick-Your-AI/pick-your-ai-leaderboard) · [Delivery project](https://github.com/orgs/Pick-Your-AI/projects/6)

## Live Site

**[pickyour.ai](https://pickyour.ai)**

## Features

- Assemble multi-tier AI stacks across `T0`–`T6` component kinds driven by the vendored research contract in `contracts/v1/`
- Evaluate compatibility deterministically using contract-defined enums (`pass`, `fail`, `unknown`, `skipped`) where unknown information is never treated as compatible
- Inspect synthetic cost estimates, compare two builds side by side (`ComparePage`), explore starter templates (`TemplatesPage`), and save or share local builds (`MyBuildsPage`, `SharedBuildPage`)
- Render light and dark themes using vendored [Pick Your AI brand kit](https://github.com/Pick-Your-AI/pick-your-ai-brand-kit) design tokens (version in the header of [`src/styles/brand/tokens.css`](src/styles/brand/tokens.css)), self-hosted Space Grotesk, DM Sans, and IBM Plex Mono fonts, and WCAG 2.2 AA accessibility checks
- Display opt-in contributor profiles on the live Team page (`TeamPage`) alongside static AI-reader entry points (`/llms.txt` and `/llms-full.txt`)

## Tech Stack

| Layer              | Technology                                                                                               |
| ------------------ | -------------------------------------------------------------------------------------------------------- |
| UI & Routing       | React 19, React Router 8, TypeScript 6                                                                   |
| Data & Validation  | TanStack React Query 5, Ajv 8 + `ajv-formats`, vendored `contracts/v1/` JSON Schemas                     |
| Build & Fonts      | Vite 8, `subset-font` / `fontverter` (`npm run fonts:subset`), self-hosted kit fonts                     |
| Testing & Budgets  | Vitest 5, Testing Library, Playwright + `@axe-core/playwright`, Lighthouse 13                            |
| Hosting & Edge     | Static SPA `dist/` served by Apache on GoDaddy shared hosting behind Cloudflare                          |
| Brand & Quality CI | ESLint 9, Prettier 3, `contracts:verify`, and `brand-check@v1` (warn mode in `.github/workflows/ci.yml`) |

### Repository layout

| Path            | Responsibility                                                                                                                                                                                                                                    |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/`          | React SPA pages (`AboutPage`, `BuildSummaryPage`, `ComparePage`, `LegalPage`, `MethodologyPage`, `MyBuildsPage`, `SharedBuildPage`, `TeamPage`, `TemplatesPage`, `AsciiStudyPage`), domain evaluators, generated contract types, and brand styles |
| `contracts/v1/` | Vendored verbatim `ai-builder-contract-v1` (v1.0.0) pinned in `contracts/PROVENANCE.json`                                                                                                                                                         |
| `public/`       | Static assets, vendored `public/brand/`, self-hosted `public/fonts/`, `theme-init.js`, `llms.txt`, and `llms-full.txt`                                                                                                                            |
| `tests/`        | Unit, integration, Playwright E2E, accessibility (`axe-core`), visual regression, and live-smoke tests                                                                                                                                            |
| `scripts/`      | Contract verification/typegen (`contracts.mjs`, `generate-contract-types.mjs`), build contract checker (`check-dist.mjs`), font subsetting, Lighthouse budgets, and release tooling                                                               |
| `docs/`         | Architecture, product, design system, data integration, testing, AI readers, asset provenance, and operations runbooks                                                                                                                            |

## Quick Start

Requires Node.js 22+ (see `.nvmrc`).

```sh
npm ci
npm run dev
```

Verify locally before opening a PR:

```sh
npm run format:check && npm run lint && npm run typecheck
npm run contracts:verify
npm test
npm run build && npm run test:e2e
npm run audit
```

Additional test commands in `package.json`: `npm run preview`, `npm run test:visual`, `npm run test:lighthouse`, `npm run contracts:types`, and `npm run fonts:subset`.

See [CONTRIBUTING.md](CONTRIBUTING.md) for scripts and workflow, and [AGENTS.md](AGENTS.md) for the rules every change must follow.

## Deployment

This site is intentionally static. The origin host has no Node runtime, so `npm run build` must produce a complete static `dist/` directory satisfying [`docs/DEPLOYMENT_CONTRACT.md`](docs/DEPLOYMENT_CONTRACT.md) (checked by `node scripts/check-dist.mjs`). Production releases and live verification are managed through `.github/workflows/deploy-production.yml`, `.github/workflows/e2e-live.yml`, and [`docs/operations/`](docs/operations/). No credentials, private build content, or secret values are committed to the repository.

## Status

- **Preview with synthetic demonstration data:** The real component catalog is still being researched in [`pick-your-ai-research`](https://github.com/Pick-Your-AI/pick-your-ai-research) and companion catalog repositories; preview prices and verdicts are synthetic fixtures, not live vendor quotes.
- **Brand kit adoption:** First adopted at v1.0.0 ([#395](https://github.com/Pick-Your-AI/pick-your-ai-website/pull/395)). Brand kit tokens, self-hosted fonts, logo files, and `brand-check@v1` (warn mode in `.github/workflows/ci.yml`) are active while remaining legacy CSS colour literals in `src/styles/*.css` migrate onto design tokens (`.brand-check.yml`, `#394`).
- **Roadmap & vocabulary:** See [`ROADMAP.md`](ROADMAP.md), [`INDEX.md`](INDEX.md), [`GLOSSARY.md`](GLOSSARY.md), and [`CHANGELOG.md`](CHANGELOG.md).

## Notes

### Documentation

| Topic                                       | Document                                                                     |
| ------------------------------------------- | ---------------------------------------------------------------------------- |
| Vocabulary index, glossary & roadmap        | [INDEX.md](INDEX.md) · [GLOSSARY.md](GLOSSARY.md) · [ROADMAP.md](ROADMAP.md) |
| Architecture, data flow, state              | [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)                                 |
| Research → website mapping and traceability | [docs/RESEARCH_MAPPING.md](docs/RESEARCH_MAPPING.md)                         |
| Moving from fixtures to real data           | [docs/DATA_INTEGRATION.md](docs/DATA_INTEGRATION.md)                         |
| Product, sitemap, journeys                  | [docs/PRODUCT.md](docs/PRODUCT.md)                                           |
| Design system and accessibility             | [docs/DESIGN_SYSTEM.md](docs/DESIGN_SYSTEM.md)                               |
| Testing strategy                            | [docs/TESTING.md](docs/TESTING.md)                                           |
| Build contract for deployment               | [docs/DEPLOYMENT_CONTRACT.md](docs/DEPLOYMENT_CONTRACT.md)                   |
| AI-reader guidance & injection boundaries   | [docs/AI_READERS.md](docs/AI_READERS.md)                                     |
| Image asset provenance                      | [docs/ASSETS.md](docs/ASSETS.md) · [assets/PROMPTS.md](assets/PROMPTS.md)    |
| Operations (deploy, DNS, rollback)          | [docs/operations/](docs/operations/)                                         |

Some documents are added by later PRs; see `CHANGELOG.md`.

### Public AI-reader guidance

[`public/llms.txt`](public/llms.txt) and [`public/llms-full.txt`](public/llms-full.txt) are maintained source guides copied by the static build to `/llms.txt` and `/llms-full.txt`. They link existing entry points, pinned contracts and vocabulary, and explain fixture limitations and untrusted external text. Refresh both files when those references or publication status change. Verify that `dist/` and the locally served responses match the source text; deployment remains the normal operations-owned process. [`docs/AI_READERS.md`](docs/AI_READERS.md) lists the agents and prompts here that read outside text and the files that could carry injected text, and `tests/unit/llms-guides.test.ts` keeps both guides on the current contract and dictionary pins.

These guides are not generated catalog exports. The eligible release inputs, actual JSON export paths and pipeline generation requested in [Data Quality #9](https://github.com/Pick-Your-AI/pick-your-ai-data-quality/issues/9) remain separate work, as do shared prompt adoption and consumer-side tests.

### Contract and source-of-truth rules

- `contracts/v1/` is vendored from `Pick-Your-AI/pick-your-ai-research` and is treated as authoritative.
- The generated types in `src/contracts/generated/` are produced by `npm run contracts:types`; do not edit them by hand.
- Compatibility results must use the contract-defined enums and identifiers, including `pass`, `fail`, `unknown`, and `skipped`.
- Unknown information is never treated as compatible.
- No credentials, private build content, or secret values are committed to the repo.

### Contributing

Please read [CONTRIBUTING.md](CONTRIBUTING.md) and [AGENTS.md](AGENTS.md) before making changes. Work on a feature branch (or `contrib/<login>/...` per repository policy) and merge changes through a pull request with the required CI status green.

### Contributor routing

For a blocked decision, use [the repository routing procedure](CONTRIBUTING.md#routing-decisions).
Start with the existing issue and its accepted owner; preserve its scope and evidence requirements.

## License

Code and documentation are licensed under the MIT License; see [LICENSE](LICENSE).
