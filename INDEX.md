# Vocabulary Index — pick-your-ai-website

> Points to where this repository's terms, contracts, types, compatibility rules, UI labels, and governance rules live. An index directs readers to definitions; it never defines terms itself.

## Local vocabulary and roadmap documents

- [`INDEX.md`](INDEX.md): Locations of website definitions, contracts, and contributor guidance (`#382`).
- [`tests/unit/vocab-index.test.ts`](tests/unit/vocab-index.test.ts): Checks index links, code symbols, schema fields, and coverage of the folders listed below.
- [`GLOSSARY.md`](GLOSSARY.md): Draft domain and UI glossary mapped to pinned `Knowledge-Base` `upper.*` classes and `term.*` IDs (`#383`).
- [`ROADMAP.md`](ROADMAP.md): Repository milestones grounded in open issues (`#354`–`#357`, `#359`, `#382`–`#386`).
- [`AGENTS.md`](AGENTS.md): Contributor and agent invariants, verification gates, ownership boundaries, `Knowledge-Base` dictionary link, and untrusted external text rules (`data-quality#9`).
- [`CODEOWNERS`](CODEOWNERS): Default and scoped review ownership rules (`#384`).
- [`public/llms.txt`](public/llms.txt): Curated entry points for AI readers of the static site (`#389` for `#386`).
- [`public/llms-full.txt`](public/llms-full.txt): Expanded source interpretation, publication limits, and external-text handling guidance.
- [`docs/AI_READERS.md`](docs/AI_READERS.md): Published AI-reader files, the agents and prompts here that read outside text, and files that could carry injected text (`#386`, `data-quality#9`).

## Upstream dictionary (pinned Knowledge-Base reference)

- [`dictionary/upper.json`](https://github.com/Pick-Your-AI/Knowledge-Base/blob/2927363c509d91bd800086ca124be5f181ae9a02/dictionary/upper.json): Pinned upper-ontology classes (`upper.*`, `draft`) at Knowledge-Base commit `2927363c509d91bd800086ca124be5f181ae9a02`.
- [`dictionary/terms.json`](https://github.com/Pick-Your-AI/Knowledge-Base/blob/2927363c509d91bd800086ca124be5f181ae9a02/dictionary/terms.json): Canonical shared `term.*` concepts (`draft`, `frozen`, `deprecated`), including frozen `term.meta.*` concepts.

## Vendored research contract (`contracts/v1/`) and label sidecar

The research contract is authoritative for identifiers, component kinds, tiers, schemas, rules, and compatibility semantics; `contracts/v1/` is vendored verbatim from `Pick-Your-AI/pick-your-ai-research` at the commit recorded in `contracts/PROVENANCE.json` (`d4bdca479f78439b3b98e7418b37acbaccbaa63c`).

- [`contracts/PROVENANCE.json`](contracts/PROVENANCE.json): Pinned research commit SHA, contract version (`1.0.0`), and per-file SHA-256 manifest.
- [`contracts/GENERATED_INVENTORY.json`](contracts/GENERATED_INVENTORY.json): Declared contract generator inventory (`generator`, `runtimeConstraints`, inputs, and every generated output), checked by `npm run contracts:inventory` (`#450`).
- [`contracts/v1/schemas/component-registry.json`](contracts/v1/schemas/component-registry.json): Canonical 29 `ComponentKind` identifiers, `T0`–`T6` tiers, cardinality (`one`/`many`), and activation classes (`always`/`non_api`/`self_hosted`/`optional`).
- [`contracts/v1/schemas/catalog-item.schema.json`](contracts/v1/schemas/catalog-item.schema.json): `CatalogItem` envelope (`id`, `kind`, `tier`, `status`, `billing_class`, `spec`, `provenance`) and 29 per-kind `spec` schemas.
- [`contracts/v1/schemas/catalog-snapshot.schema.json`](contracts/v1/schemas/catalog-snapshot.schema.json): Immutable `CatalogSnapshot` envelope (`id`, `captured_at`, `items`).
- [`contracts/v1/schemas/build.schema.json`](contracts/v1/schemas/build.schema.json): `BuildSnapshot` schema (`revision`, `lifecycle`, `objectives`, `locks`, `selections`, `links`, `policy`).
- [`contracts/v1/schemas/selection.schema.json`](contracts/v1/schemas/selection.schema.json): `Selection` schema (`kind`, `role`, `enabled`, `settings`).
- [`contracts/v1/schemas/ruleset.schema.json`](contracts/v1/schemas/ruleset.schema.json): `Ruleset`, `Rule` (`applies_when`, `assert`, `on_unknown`), and expression/metric schema.
- [`contracts/v1/schemas/dependency-graph.schema.json`](contracts/v1/schemas/dependency-graph.schema.json): `DependencyGraph` edges (`requires`/`constrains`/`informs`/`produces`) and edge `activation` enums.
- [`contracts/v1/schemas/evaluation-report.schema.json`](contracts/v1/schemas/evaluation-report.schema.json): `EvaluationReport`, `result` (`valid`/`invalid`/`indeterminate`), `deployment_readiness`, and `findings` (`outcome`, `severity`, `code`, `evidence`).
- [`contracts/v1/schemas/pricebook.schema.json`](contracts/v1/schemas/pricebook.schema.json): `Pricebook`, `rates` (`meter`, `unit_price`, `valid_from`, `valid_until`), and `price_type` (`list`/`contract`/`estimate`).
- [`contracts/v1/schemas/cost-estimate.schema.json`](contracts/v1/schemas/cost-estimate.schema.json): `CostEstimate`, `line_items` (`method`, `confidence`, `assumptions`), `coverage`, `unpriced_selection_ids`, and `warnings`.
- [`contracts/v1/schemas/resource-estimate.schema.json`](contracts/v1/schemas/resource-estimate.schema.json): `ResourceEstimate`, capacity units (`gb`, `tokens_per_second`, `watt`, `gpu_hour`), and estimate verification statuses.
- [`contracts/v1/schemas/common.schema.json`](contracts/v1/schemas/common.schema.json): Shared `id`, `semver`, `timestamp`, `decimal`, `currency`, `secret_ref`, `Provenance`, `verification_status`, and `x_*` extension rules.
- [`contracts/v1/schemas/deployment-manifest.schema.json`](contracts/v1/schemas/deployment-manifest.schema.json): Deployment manifest schema.
- [`contracts/v1/schemas/event.schema.json`](contracts/v1/schemas/event.schema.json): Event payload schema.
- [`contracts/v1/schemas/quality-evaluation-run.schema.json`](contracts/v1/schemas/quality-evaluation-run.schema.json): Quality evaluation run schema.
- [`contracts/v1/baseline/core-ruleset.json`](contracts/v1/baseline/core-ruleset.json): Baseline v1 compatibility ruleset.
- [`contracts/v1/baseline/core-dependency-graph.json`](contracts/v1/baseline/core-dependency-graph.json): Baseline v1 dependency graph.
- [`contracts/v1/api/openapi.yaml`](contracts/v1/api/openapi.yaml): Contract HTTP API specification (`/v1`).
- [`contracts/v1/reference/evaluate.py`](contracts/v1/reference/evaluate.py): Reference Python rule evaluator used for parity checks.
- [`contracts/v1/docs/COMPONENTS.md`](contracts/v1/docs/COMPONENTS.md): Component kinds, envelope fields, token/memory/region conventions.
- [`contracts/v1/docs/DEPENDENCIES.md`](contracts/v1/docs/DEPENDENCIES.md): Dependency graph, activation rules, and rule DSL operators.
- [`contracts/v1/docs/PRICING_AND_GATES.md`](contracts/v1/docs/PRICING_AND_GATES.md): Pricing meters, coverage, and admission gates.
- [`contracts/v1/docs/AGENT_PROTOCOL.md`](contracts/v1/docs/AGENT_PROTOCOL.md): Agent interaction protocol in v1.
- [`contracts/display-labels/PROVENANCE.json`](contracts/display-labels/PROVENANCE.json): Independent provenance pin for the accepted English display-label sidecar.
- [`contracts/display-labels/v1.0.0.json`](contracts/display-labels/v1.0.0.json): Accepted English display labels (`KIND_LABELS`) keyed by the 29 `ComponentKind` IDs.

## Generated contract bindings and presentation helpers (`src/contracts/`)

- [`src/contracts/generated/contract-types.ts`](src/contracts/generated/contract-types.ts): Generated TypeScript types from `contracts/v1/schemas/*` (`npm run contracts:types`).
- [`src/contracts/generated/validators.js`](src/contracts/generated/validators.js): Ahead-of-time Ajv standalone validators (no `eval`).
- [`src/contracts/generated/validators.d.ts`](src/contracts/generated/validators.d.ts): Type declarations for the standalone validators.
- [`src/contracts/index.ts`](src/contracts/index.ts): Public barrel that re-exports the generated types, `registry`, and `presentation`.
- [`src/contracts/registry.ts`](src/contracts/registry.ts): `KINDS`, `TIERS`, `KIND_BY_ID`, `Cardinality`, and `KindActivation` wrappers.
- [`src/contracts/presentation.ts`](src/contracts/presentation.ts): `TIER_LABELS`, `TIER_SUMMARIES`, frozen `KIND_LABELS` from the sidecar, and URL slug helpers (`kindSlug`/`kindFromSlug`).
- [`src/contracts/baseline.ts`](src/contracts/baseline.ts): Imported baseline ruleset and dependency graph.
- [`src/contracts/validation.ts`](src/contracts/validation.ts): `validateContract` and `assertContract` helpers.
- [`src/contracts/after-first-paint.ts`](src/contracts/after-first-paint.ts): `afterFirstPaint`, which defers validator loading until the browser has painted and gone idle.

## Domain semantics and provider interfaces (`src/domain/`, `src/data/`, `src/lib/`, `src/components/`, `src/features/`)

- [`src/data/types.ts`](src/data/types.ts): Provider seam interfaces (`CatalogRepository`, `BuildRepository`, `CompatibilityEvaluator`, `PricingProvider`, `ResourceEstimateProvider`, `EvidenceProvider`, `DataProviders`), `StoredBuild`, `CompatibilityVerdict`, and `CompatibleOption`.
- [`src/data/config.ts`](src/data/config.ts): Build-time `VITE_DATA_MODE` (`fixture` | `http`) and `VITE_*` endpoint configuration.
- [`src/data/shared.ts`](src/data/shared.ts): `ProvenanceEvidenceProvider` (used by both the fixture and HTTP providers) and the fixture evaluator's `compatibleOptionsLocal`.
- [`src/data/team.ts`](src/data/team.ts): Team page data read live from the Discord bridge (`DEFAULT_TEAM_API_URL`, `TEAM_SCHEMA_VERSION`, `TeamMember`, `TeamList`, `LINK_KEYS`, `LINK_LABELS`).
- [`src/data/errors.ts`](src/data/errors.ts): Typed `DataError` kinds (`conflict`, network/validation failures).
- [`src/data/local-builds.ts`](src/data/local-builds.ts): Browser `localStorage` `BuildRepository` with compare-and-swap revisions.
- [`src/data/http/providers.ts`](src/data/http/providers.ts): HTTP provider implementations validating responses against contract schemas.
- [`src/data/http/client.ts`](src/data/http/client.ts): `ContractHttpClient` and `idempotencyKey`, the validated fetch layer under the HTTP providers.
- [`src/data/fixture/providers.ts`](src/data/fixture/providers.ts): `createFixtureProviders` and the in-browser fixture implementations (`FixtureCatalogRepository`, `LocalCompatibilityEvaluator`, `FixturePricingProvider`, `UnavailableResourceEstimateProvider`).
- [`src/data/fixture/catalog.ts`](src/data/fixture/catalog.ts): Synthetic demonstration catalog items (`demo.*`, `tags: ['synthetic']`).
- [`src/data/fixture/pricebook.ts`](src/data/fixture/pricebook.ts): Synthetic demonstration pricebook with `rate.demo.*` rates, filed under `DEFAULT_PRICEBOOK_ID` (defined in `src/domain/build.ts`).
- [`src/data/fixture/starters.ts`](src/data/fixture/starters.ts): Synthetic demonstration starter builds.
- [`src/domain/activation.ts`](src/domain/activation.ts): `DeploymentModeValue`, `BuildContext`, `edgeActive`, `KindNeed`, `KIND_NEED_LABEL`, and `Coverage`.
- [`src/domain/build.ts`](src/domain/build.ts): Immutable `BuildSnapshot` revisioning (`MAX_REVISIONS_KEPT = 50`, `MIN_SELECTIONS_FOR_SNAPSHOT = 2`, `DEFAULT_PRICEBOOK_ID`).
- [`src/domain/cost.ts`](src/domain/cost.ts): Provisional preview cost estimator (`estimateCost`, coverage, billing-class admission).
- [`src/domain/date-time.ts`](src/domain/date-time.ts): `compareDateTimes` for contract timestamps (offsets, fractional seconds, and leap seconds).
- [`src/domain/decimal.ts`](src/domain/decimal.ts): Exact decimal-string arithmetic for money calculations.
- [`src/domain/evaluation-number.ts`](src/domain/evaluation-number.ts): Private-branded `EvaluationNumber` exact decimal representation for rule evaluation.
- [`src/domain/evaluator.ts`](src/domain/evaluator.ts): Three-valued `RuleEvaluator` (`UNKNOWN` symbol, parity-tested against `reference/evaluate.py`).
- [`src/domain/freshness.ts`](src/domain/freshness.ts): Descriptive `EvidenceDate` (`source_check` | `item_update` | `capture`) and `BuildStaleness` drift detection (no age-based TTL).
- [`src/domain/invalidation.ts`](src/domain/invalidation.ts): Bidirectional graph invalidation (`affectedByChange`).
- [`src/domain/share.ts`](src/domain/share.ts): `BuildExport` (`pickyour.ai/build-export` v1), `MAX_IMPORT_BYTES` (512 KiB), and `#b1.` URL-fragment sharing.
- [`src/lib/layers.ts`](src/lib/layers.ts): Seven UI `LAYERS` mapped 1:1 to contract `T0`–`T6` tiers.
- [`src/lib/catalog-path.ts`](src/lib/catalog-path.ts): `idToSlug`/`slugToId` (`~` dot encoding), `kindPath`, and `itemPath`.
- [`src/lib/catalog-view.ts`](src/lib/catalog-view.ts): `KEY_FIELDS`, `BILLING_LABELS`, and `rowSubtitle`.
- [`src/lib/schema-fields.ts`](src/lib/schema-fields.ts): `FieldDef`, `specFields`, `settingsFields`, and `formatValue`, derived from the contract schemas for facets, spec tables, and settings forms.
- [`src/lib/crm-tracking.ts`](src/lib/crm-tracking.ts): Optional CRM recognition consent (`CONSENT_KEY`, `CrmConsent`, `CRM_SOURCE`, `CRM_MEDIUM`, `shouldAsk`, `loadCrm`).
- [`src/lib/analytics.ts`](src/lib/analytics.ts): `trackPageView`, `trackEvent` and `AnalyticsEvent` for Google Tag Manager (see `docs/ANALYTICS.md`).
- [`src/lib/ascii-stack.ts`](src/lib/ascii-stack.ts): `renderStack` and `StackFrame` for the original text-art stack (see `docs/ASSETS.md`).
- [`src/lib/compat.ts`](src/lib/compat.ts): `useCompatByKind` and `VerdictMap` query helpers.
- [`src/lib/item-cost.ts`](src/lib/item-cost.ts): Per-item probe pricing (`ItemPrice`, lower-bound `≥` formatting, `Included`/`Included*`/`Unknown`).
- [`src/lib/version.ts`](src/lib/version.ts): Runtime `buildVersion` metadata (`__PYAI_VERSION__`).
- [`src/components/status.tsx`](src/components/status.tsx): `OutcomeBadge`, `SeverityLabel`, `VerdictBadge`, and `SyntheticBadge`.
- [`src/components/parts.tsx`](src/components/parts.tsx): Parts-list primitives (`Verdict`, `CompatChip`, `BillingChip`, `CompatFilter`, `Bucket`, `Facet`).
- [`src/features/catalog/shared.ts`](src/features/catalog/shared.ts): Catalog presentation helpers (`accessSummary`, `verificationLabel`, `recordLine`, `licenseLine`, `specChips`) that derive every line from contract fields and never invent a vendor.
- [`src/features/builder/evidence.ts`](src/features/builder/evidence.ts): `evidenceLine` (`Recorded: verified` / `unverified` provenance wording).
- [`src/features/builder/incomplete.ts`](src/features/builder/incomplete.ts): Provisional `incompleteBuild` presentation inference from primary selection-presence rules.
- [`src/features/builder/analysis.ts`](src/features/builder/analysis.ts): `flaggedFindings`, `costHeadline`, and `nextAction` builder summaries.
- [`src/features/builder/numeric-input.ts`](src/features/builder/numeric-input.ts): Decimal syntax (`DECIMAL_INPUT`) and exact integer parsing (`parseExactSafeInteger`) for builder objectives and settings.

## Routes and page metadata (`src/app/`)

- [`src/app/routes.tsx`](src/app/routes.tsx): The route table (`routes`, `createRouter`).
- [`src/app/route-meta.ts`](src/app/route-meta.ts): Per-route titles, descriptions, canonical and Open Graph tags (`SITE_NAME`, `SITE_ORIGIN`, `STATIC_ROUTE_META`, `INDEXABLE_PATHS`, `resolveRouteMeta`).
- [`src/app/queries.ts`](src/app/queries.ts): `useCatalog` reads the catalog. `useBuildAnalysis` and `useCompatibleOptions` key draft queries by build ID and revision. `useBuildAnalysis` adds a separate key for each shared preview.
- [`src/app/builder-context.tsx`](src/app/builder-context.tsx): The working build (`BuilderProvider`, `useBuilder`, `LastChange`).
- [`src/app/data-context.tsx`](src/app/data-context.tsx): `DataContext` and `useData`, the provider seam every data hook reads from.
- [`src/app/validators.ts`](src/app/validators.ts): `useValidatorsReady`, which re-renders a component once the lazy contract validators have loaded.
- [`src/app/App.tsx`](src/app/App.tsx): The `App` root component.

## Documentation, build tooling, and CI

- [`docs/ANALYTICS.md`](docs/ANALYTICS.md): Google Tag Manager rules and event plan.
- [`docs/PRODUCT.md`](docs/PRODUCT.md): Product scope, sitemap, user journeys, and UI terminology rules.
- [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md): Static SPA constraints, layer boundaries, state keys, and routes.
- [`docs/DATA_INTEGRATION.md`](docs/DATA_INTEGRATION.md): Real-data intake pipeline, `VITE_*` flags, v1 API gaps, and accepted display-label receiving record.
- [`docs/RESEARCH_MAPPING.md`](docs/RESEARCH_MAPPING.md): Dated research reconciliation, architecture traceability, and source-use gates.
- [`docs/EVALUATOR_NUMBERS.md`](docs/EVALUATOR_NUMBERS.md): Evaluator numeric representation and regression scope.
- [`docs/DEPLOYMENT_CONTRACT.md`](docs/DEPLOYMENT_CONTRACT.md): Build inputs (`PYAI_COMMIT_SHA`, `VITE_DATA_MODE`), `dist/version.json`, and CI job contract.
- [`docs/DESIGN_SYSTEM.md`](docs/DESIGN_SYSTEM.md): Design system and accessibility requirements.
- [`docs/TESTING.md`](docs/TESTING.md): Unit, parity, and Playwright/axe test strategy.
- [`docs/ASSETS.md`](docs/ASSETS.md): Image provenance.
- [`docs/ASCII_ART_DIRECTION.md`](docs/ASCII_ART_DIRECTION.md): ASCII art direction study.
- [`docs/operations/README.md`](docs/operations/README.md): Operations runbooks (deploy, rollback, DNS and SSL, environment variables, troubleshooting); owned by the operations workstream.
- [`docs/research/pcpartpicker-ux-notes.md`](docs/research/pcpartpicker-ux-notes.md): Observed interaction patterns.
- [`docs/design/builder-first-run.md`](docs/design/builder-first-run.md): First-run builder design (shipped in #399, after the document's status header).
- [`CHANGELOG.md`](CHANGELOG.md): Release history.
- [`CONTRIBUTING.md`](CONTRIBUTING.md): Contributor roles, verification commands, and escalation procedure.
- [`scripts/contracts.mjs`](scripts/contracts.mjs): Verification and updates of the research contract and display labels.
- [`scripts/generate-contract-types.mjs`](scripts/generate-contract-types.mjs): Contract type and validator generation.
- [`scripts/version-plugin.ts`](scripts/version-plugin.ts): Build metadata in `version.json`.
- [`scripts/check-dist.mjs`](scripts/check-dist.mjs): Static build validation.
- [`scripts/check-contract-inventory.mjs`](scripts/check-contract-inventory.mjs): Generator inventory check.
- [`scripts/vocabulary.mjs`](scripts/vocabulary.mjs): Knowledge Base index export, shared concept checks, and dictionary revision updates.
- [`scripts/subset-fonts.mjs`](scripts/subset-fonts.mjs): Self-hosted font subsetting.
- [`scripts/font-charset.mjs`](scripts/font-charset.mjs): Character coverage for font subsets.
- [`scripts/lighthouse.mjs`](scripts/lighthouse.mjs): Lighthouse measurements.
- [`scripts/lighthouse-budget.mjs`](scripts/lighthouse-budget.mjs): Lighthouse performance budgets.
- [`scripts/deploy/`](scripts/deploy/): Deploy, live admission, and live verification scripts; owned by the operations workstream.
- [`.github/workflows/ci.yml`](.github/workflows/ci.yml): CI quality, test, build, browser, and audit gates.
- [`.github/workflows/pullfrog.yml`](.github/workflows/pullfrog.yml): Pullfrog review workflow.
- [`.github/workflows/pullfrog-routine.yml`](.github/workflows/pullfrog-routine.yml): Runs targeted reviews of pull request changes and publishes code findings.
- [`.github/workflows/pullfrog-final.yml`](.github/workflows/pullfrog-final.yml): Runs independent reviews of the merge candidate and reports the final verdict.
- [`.github/workflows/pullfrog-specialists.yml`](.github/workflows/pullfrog-specialists.yml): Pullfrog specialist reviews pilot.
- [`.github/workflows/deploy-production.yml`](.github/workflows/deploy-production.yml): Production deploy from `main` with manual redeploy and rollback.
- [`.github/workflows/e2e-live.yml`](.github/workflows/e2e-live.yml): Read-only Playwright checks against the live site after a deploy, daily and on demand.

## Keeping this index current

[`tests/unit/vocab-index.test.ts`](tests/unit/vocab-index.test.ts) runs with `npm test` and checks three things:

1. Every relative link above points to a file or folder that exists.
2. Every backticked identifier on a line that links source code (`src/`, `scripts/`) still appears in that file, and every snake_case field on a line that links a contract JSON file still appears in it as a quoted key or value.
3. Coverage includes top-level `src/contracts/` files, all files under `src/data/`, `src/domain/` and `src/lib/`, and `.ts` helpers under `src/features/`. It also includes top-level `contracts/*.json`, `contracts/v1/schemas/`, `.github/workflows/` and top-level `docs/*.md`.

Give each local file its own bullet with a matching link label and path, followed by a short description on the same line. The [Knowledge Base export](CONTRIBUTING.md#updating-the-vocabulary) turns these bullets into the `index` entries for #382. External dictionary links stay here. Coverage of `src/app/` is pending the route changes for #441.
