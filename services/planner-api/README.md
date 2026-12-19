# Planner API pilot (`services/planner-api`)

> **Status: local pilot, not adopted, not deployed.** This package is a self-contained,
> locally testable prototype for website #54 (catalog API gaps). It is **not** the canonical
> planner service. Its OpenAPI is an **unadopted proposal** for research #40. It holds no
> production data, credentials, hosting configuration or authorization design.

## Why it exists

`docs/DATA_INTEGRATION.md` §7 records three gaps in the frozen v1 API (1.0.0):

1. No way to discover the **current** catalog snapshot, so the website pins it by build-time
   configuration (`VITE_CATALOG_SNAPSHOT`).
2. No **read** for resource estimates, so capacity (VRAM-fit) rules stay Unknown.
3. No catalog **write or ingest** path.

This pilot proposes operations for those gaps and implements them against the unchanged v1
schemas, so that contract owners can review them as running code.

## Placement and separation

The Android service decision
([`SERVICE_BASELINE.md`](https://github.com/Pick-Your-AI/pick-your-ai-android/blob/main/docs/SERVICE_BASELINE.md),
Android PR #344) selects `services/planner-api` in this repository as the single future
server package, built and deployed separately from the static site. That record also says
the canonical owner/coordinator must review the package and its deployment separation
before server code lands here. **That review has not happened.** This directory is
therefore a prototype in the selected location, offered for that review.

What stays unchanged:

- `contracts/v1/` (byte for byte), `src/contracts/generated/` and the website source.
- The static build: nothing under `src/` imports this package, and `npm run build` does
  not include it in `dist/`.
- CI and deployment: no workflow, `.htaccess`, CSP or deploy script changes. Root
  `vitest` only collects `tests/unit/**`, and root `tsc -b` does not include `services/`.
  Root Prettier and ESLint do cover these files, and they pass.

Note: under the current deploy workflow, any merge to `main` redeploys the static site, even
when only this directory changed. That side effect is one of the things the placement
review has to consider.

## What it reuses

- **Portable validation:** the website's generated, ahead-of-time compiled Ajv validators
  (`src/contracts/generated/validators.js`) and contract types. Nothing is regenerated or
  reimplemented.
- **Read models:** v1 `CatalogSnapshot`, `BuildSnapshot` and `ResourceEstimate`
  payloads, unchanged; the v1 `Error` shape.
- **Seed data:** the frozen upstream examples in `contracts/v1/examples/`, loaded byte for
  byte. They are **FICTIONAL test fixtures** (their provenance notes say so), not real
  records.

## Operations

| Route                                          | Spec             | Purpose                                                                                                                                          |
| ---------------------------------------------- | ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `GET /healthz`                                 | pilot only       | Local liveness. The real health path is an output of the later qualified lane.                                                                   |
| `GET /v1/catalog/snapshots/{id}`               | frozen v1        | Serves the exact stored bytes of previously activated snapshots, with `ETag: "sha256:…"`.                                                        |
| `GET /proposed/catalog/activation`             | proposal         | A **pointer** to the activated immutable snapshot (id, revision, SHA-256, history link). Never serves snapshot content under a "current" alias.  |
| `POST /proposed/catalog/activation`            | proposal (gated) | Compare-and-swap promotion of an already-ingested snapshot. Rollback = activate a retained earlier snapshot; history is appended.                |
| `GET /proposed/builds/{id}/resource-estimates` | proposal (SO-1)  | Revision-scoped evidence read: `build_revision` required, unchanged v1 records, opaque scope-bound cursor, empty list when there is no evidence. |
| `POST /proposed/ingest/catalog-snapshots`      | proposal (gated) | Stores an immutable snapshot after schema and unique-id checks. Does not activate.                                                               |
| `POST /proposed/ingest/resource-estimates`     | proposal (gated) | Stores an immutable estimate for an existing build revision and its selections. Confidence is stored as given, never upgraded.                   |

Ingestion is **gated** three ways: off unless `PLANNER_API_INGEST_ENABLED=true`; a separate
ingestion credential that must differ from the read credential; and schema and semantic
validation. Schema validity is not verification, source rights or publication eligibility.
Those reviews happen before activation, outside this service.

The response to a read is evidence or a pointer, never a compatibility verdict. Missing
information stays missing (an empty list or a 404), so downstream rules report `unknown`.

## Run and test locally

Requires Node 22.18 or newer (TypeScript runs through Node's type stripping; there is no
build step). Install the root dependencies first (`npm ci` at the repository root); the
pilot resolves `ajv`, `ajv-formats`, `yaml` and `typescript` from there.

```sh
cd services/planner-api
npm test                      # node:test suite (in-process HTTP server on an ephemeral port)
npm run typecheck             # tsc -p tsconfig.json

PLANNER_API_READ_TOKEN=local-read-token-0001 npm start   # http://127.0.0.1:8787
curl -H 'Authorization: Bearer local-read-token-0001' \
  http://127.0.0.1:8787/proposed/catalog/activation
```

| Variable                     | Default             | Meaning                                                     |
| ---------------------------- | ------------------- | ----------------------------------------------------------- |
| `PLANNER_API_READ_TOKEN`     | required            | Local read credential (≥ 16 characters, unpadded)           |
| `PLANNER_API_INGEST_ENABLED` | `false`             | Exactly `true` or `false`                                   |
| `PLANNER_API_INGEST_TOKEN`   | —                   | Required when ingestion is enabled; must differ from read   |
| `PLANNER_API_SEED`           | `contract-examples` | `contract-examples` (fictional upstream examples) or `none` |
| `PLANNER_API_HOST` / `PORT`  | `127.0.0.1` / 8787  | Loopback by default                                         |
| `PLANNER_API_PAGE_SIZE`      | 50                  | Pilot choice; page bounds are a #40 decision                |
| `PLANNER_API_MAX_BODY_BYTES` | 5 MiB               | Request size limit                                          |

The tokens are local shared secrets for exercising credential separation. They are not a
token-issuance or authorization model.

## Not included, and what is still needed

- **Persistence and recovery.** The store is in memory. The selected design (PostgreSQL,
  point-in-time recovery, logical exports) is not implemented or qualified.
- **Authorization.** No principal model, guest capability, object-level authority or
  disclosure policy. Those belong to website #17 and the research decisions it cites.
- **Deployable artifact.** No lockfile of its own, container image, hosting resource, URL,
  CSP change or workflow. The package imports the generated validators and examples by
  repository-relative path; packaging them is part of the placement review.
- **Contract adoption.** The `/proposed` root, page bounds, error disclosure, and the
  relationship to v1 `publishResourceEstimate` all need research #40 decisions and a
  published, versioned contract before any client relies on them.
- **Real evidence.** An agreed read endpoint does not complete website #16. That needs
  genuine, eligible, calibrated evidence and receiving-owner acceptance.
