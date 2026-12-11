# CES 2027 demo — route and claim checklist

Status: **proposal for review**, prepared for [website #359](https://github.com/Pick-Your-AI/pick-your-ai-website/issues/359). Nothing here is an approval, an accepted owner or a released claim. Every "Proposed" entry needs a reviewer's decision.

Reconciled on 2026-12-03 against:

| Input                                | State observed                                                                                                                                                                                                                                                                                                                                      |
| ------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `main`                               | `9d0558bb1be3c2633d94bebb3dcaf030e5957419`                                                                                                                                                                                                                                                                                                          |
| Public site `https://pickyour.ai/`   | `/version.json` reports commit `9d0558bb…`, `dataMode: "fixture"`, contract `1.0.0` @ `d4bdca479f78`, built 2026-12-03T04:11:04Z. Every SPA route below returns 200. `/v1/pricebooks/prices.pilot.1` returns 404, so the static mirror is **not** deployed.                                                                                         |
| Routes                               | `src/app/routes.tsx` at `main`.                                                                                                                                                                                                                                                                                                                     |
| Feature flags                        | Build-time only: `VITE_DATA_MODE` (`fixture` default \| `http`), `VITE_API_BASE_URL`, `VITE_CATALOG_SNAPSHOT`, `VITE_PRICEBOOK_ID`, `VITE_BUILD_STORE` (`src/data/config.ts`). No runtime toggles. `VITE_API_SURFACE=static` exists only in PR #343.                                                                                                |
| Demo data                            | `src/data/fixture/` — synthetic catalog `catalog.demo.1` (every item tagged `synthetic`), synthetic pricebook `prices.demo.1` (`price_type: estimate`, `unverified`, one rate expired on purpose), four starters, all titled "(demo)".                                                                                                              |
| PR #365 (voice builder)              | Open, review required, head `c920729b48b5c2c664f97e90a70829f09976bc5e` (2026-12-04T00:20Z). A separate local Node demo (`npm run demo:voice` → `demo/voice-builder/server.mjs`) using third-party speech and interpretation services with keys, real vendor names and live third-party prices. Not part of `npm run build`, not on the public site. |
| PR #343 (static mirror, "real data") | Open, **changes requested** (latest review on head `b75838f2a313…`, 2026-11-19). Not deployed. Its pilot records are explicitly `unverified`, and the pilot price is a USD 0.00 licence fee, not a hosting or inference price.                                                                                                                      |
| Real-data acceptance                 | [Website #15](https://github.com/Pick-Your-AI/pick-your-ai-website/issues/15) open; [Catalog Pipeline #59](https://github.com/Pick-Your-AI/pick-your-ai-catalog-pipeline/issues/59) open; [Research #39](https://github.com/Pick-Your-AI/pick-your-ai-research/issues/39) closed (cost semantics).                                                  |

**Consequence:** the only build that can be demonstrated with a verified scenario is the **synthetic fixture build**. Do not make real-data, real-price or voice claims at the booth until the gates in [Decisions](#decisions-needed) are met.

## Proposed representative stack

| Field           | Value                                                                                                                                                                                                                                                                                                                                                                  |
| --------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Starter         | **Self-hosted open model on one GPU (demo)** (`src/data/fixture/starters.ts`, id `self-hosted-one-gpu`)                                                                                                                                                                                                                                                                |
| Use case        | Demo Customer Support Chat — 2,000 requests/day, 600 in / 300 out tokens, concurrency 4, 4,000 ms latency budget                                                                                                                                                                                                                                                       |
| Model           | Demo Open 8B (weights, bf16), Standard context (8K cap), 4,096 requested tokens                                                                                                                                                                                                                                                                                        |
| Runtime         | Demo Serve, tensor parallel 1                                                                                                                                                                                                                                                                                                                                          |
| Hardware        | Demo Nimbus Cloud, 1× Demo C24 GPU (24 GB), Nimbus 1× C24 instance, 720 h/month, region `us-east-demo`                                                                                                                                                                                                                                                                 |
| Data mode       | `fixture` (synthetic), catalog `catalog.demo.1`, pricebook `prices.demo.1`, ruleset `rules.core.1@1.0.0`, graph `dependencies.core.1` r1                                                                                                                                                                                                                               |
| Expected result | Status **"Unknowns — 2 checks unknown. Unknown is not a pass."**; 45 rule outcomes: 19 pass, 0 fail, 2 unknown, 24 not applicable; readiness **Blocked**. Unknowns: `rule.vram.estimate.fit`, `rule.vram.per.device.fit` (no calibrated VRAM estimate). Estimated total **$793.00 / 30 days**, labelled "synthetic estimate · NOT A QUOTE · SYNTHETIC DEMO PRICEBOOK". |

Why this one: it is the only starter that exercises model, runtime and hardware together. It also shows the product's main safety property on stage: missing capacity evidence stays `unknown` and blocks readiness instead of passing.

Presenter cautions seen during the rehearsal:

- The two findings show severity **Error** with outcome **Unknown**. Say "an error-level rule we could not decide", not "it failed".
- The header "Your stack" counter is **layers** filled (3 of 7, exposed as an aria-label), not parts. The status strip shows parts (Selected 10).
- Starter cards render "—" until their price query resolves. Wait for the amount before pointing at it.

## Route checklist and page ownership

Owner column: the **proposed** reviewer for that page's demo claims. The proposal is based on public sources only: `CODEOWNERS` (default reviewers for every path) and the public authors and assignees of the linked PRs and issues. These are not accepted owners. Routing has to be confirmed through [CONTRIBUTING.md#routing-decisions](../../../CONTRIBUTING.md#routing-decisions).

| Route                                                | Demo role (proposed)                                  | Verified locally at `9d0558b` (fixture)                                                                                                                                                                         | Proposed claim owner                                |
| ---------------------------------------------------- | ----------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------- |
| `/`                                                  | **In script**: open + QR landing candidate            | Renders; demo banner present; axe passes in both themes (smoke).                                                                                                                                                | Website CODEOWNERS                                  |
| `/templates`                                         | **In script**: pick the starter                       | The starter card is present; "Use this build" opens `/builder` with 10 selections (rehearsal).                                                                                                                  | Website CODEOWNERS                                  |
| `/builder`                                           | **In script**: compatibility + cost                   | Expected result above reproduced on desktop 1440×900 and Pixel 7 emulation; about 2.4 s from opening `/` to the verdict on localhost.                                                                           | Website CODEOWNERS                                  |
| `/summary`                                           | **Backup**: "show me the assumptions"                 | Lists locks (catalog, ruleset, graph, pricebook), objectives and every finding; "Demo data" notice present (rehearsal, print e2e).                                                                              | Website CODEOWNERS                                  |
| `/catalog`, `/catalog/:kind`, `/catalog/:kind/:item` | **Backup**: swap a part                               | Buckets, sort, search, add/replace flow (smoke).                                                                                                                                                                | Website CODEOWNERS                                  |
| `/compare`                                           | Backup                                                | Aligned rows and difference markers (smoke).                                                                                                                                                                    | Website CODEOWNERS                                  |
| `/shared`                                            | Backup / QR candidate                                 | A share link round-trips into a read-only view (smoke). Open question: should the QR point to a pinned shared build?                                                                                            | Website CODEOWNERS                                  |
| `/methodology`                                       | Q&A only                                              | Renders, axe passes. Explains `VITE_DATA_MODE`.                                                                                                                                                                 | Website CODEOWNERS (rules/cost semantics: research) |
| `/builds`                                            | **Exclude** on a shared kiosk                         | Saved builds live in this browser's storage. A booth browser would show earlier visitors' builds. Use a fresh profile per visitor or skip.                                                                      | Website CODEOWNERS                                  |
| `/about`, `/legal`                                   | Q&A only                                              | Render, axe passes.                                                                                                                                                                                             | Website CODEOWNERS                                  |
| `/ascii-study`                                       | **Exclude**                                           | A design study, not a product surface.                                                                                                                                                                          | Website CODEOWNERS                                  |
| `*` (404)                                            | n/a                                                   | Renders, banner present.                                                                                                                                                                                        | —                                                   |
| Voice builder (PR #365)                              | **Exclude from public-build claims** pending decision | Not merged, not deployed, needs a local Node server and paid third-party keys. Its script runs about 4 minutes, not 60–90 s. Its own numbers cite real vendors and live prices and need their own claim review. | PR #365 author + website CODEOWNERS (if adopted)    |
| Static mirror pilot (PR #343)                        | **Exclude**                                           | Changes requested; 404 on production.                                                                                                                                                                           | PR #343 author; acceptance via #15 / CP #59         |

## Claim table

| #   | Claim (booth wording)                                                              | Status                | Evidence                                                                                                                                                  |
| --- | ---------------------------------------------------------------------------------- | --------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | "Pick an AI stack layer by layer and check it against shared compatibility rules." | **OK**                | Builder rehearsal; contract `1.0.0` @ `d4bdca479f78` (`npm run contracts:verify`: 46 files intact, 43 baseline hashes match).                             |
| 2   | "If we don't know, it says unknown — never compatible."                            | **OK**                | Status strip text "Unknown is not a pass."; readiness Blocked with 0 fail / 2 unknown.                                                                    |
| 3   | "Everything you see here is synthetic demo data."                                  | **OK (must say)**     | Banner on every route (smoke asserts per route); items tagged `SYNTHETIC`; footer "DEMONSTRATION ONLY. NO LIVE CATALOG, BENCHMARKS OR PRICES."            |
| 4   | "$793 a month" for the stack                                                       | **Only as synthetic** | Say "an illustrative synthetic estimate, not a price or quote". Never present it as a vendor price.                                                       |
| 5   | "Every number shows its evidence and date."                                        | **Qualified**         | Rows show "Recorded: unverified · 2026-10-16". These are synthetic records; do not imply verification.                                                    |
| 6   | "Works on your phone."                                                             | **Qualified**         | Pixel 7 emulation only (Playwright device descriptor on Chromium 158). Real-device rehearsal pending.                                                     |
| 7   | "Accessible."                                                                      | **Qualified**         | Automated axe checks pass on all routes in both themes. Target is WCAG 2.2 AA; no conformance audit; manual keyboard and screen-reader rehearsal pending. |
| 8   | "Real catalog / real prices / real models."                                        | **Not approved**      | Production is `dataMode: fixture`. #343 changes requested, #15 and CP #59 open.                                                                           |
| 9   | "Talk to it" / voice picker                                                        | **Not approved**      | PR #365 open, review required, not on the public site.                                                                                                    |
| 10  | "Works offline."                                                                   | **No**                | Reloading `/builder` offline fails with `net::ERR_INTERNET_DISCONNECTED`. Use the static fallback.                                                        |
| 11  | Any named vendor, benchmark or price                                               | **Not approved**      | The fixture names are invented ("Demo …"); no primary sources apply.                                                                                      |

## Draft run of show (about 75 s, fixture build)

Draft wording only, pending approval of the claims above.

1. `/` — "PickYour.AI helps you plan an AI stack. Today's data is synthetic: see the banner." (10 s)
2. `/templates` → **Self-hosted open model on one GPU (demo)** → **Use this build**. (10 s)
3. `/builder` — "Ten selections across three of the seven layers. The rules come from our shared research contract." (15 s)
4. Point at the status strip — "Two checks are unknown: we have no calibrated memory estimate for this GPU. Unknown is not a pass, so the build is blocked, not green." (20 s)
5. Point at the total — "An illustrative synthetic estimate, $793 for 30 days. Not a price, not a quote." (10 s)
6. Close — QR (target to be decided). (10 s)

## Fallback

The live site has no offline mode (claim 10). The fallback must be a static capture of the exact build in `/version.json`. Local rehearsal screenshots (desktop and Pixel 7, builder and summary) were captured outside the repository. A reviewed recording or printed capture is still to be produced and labelled "synthetic demo data".

## Rehearsal record

| Item     | Value                                                                                                                          |
| -------- | ------------------------------------------------------------------------------------------------------------------------------ |
| Build    | Local `npm run build` of `9d0558b`; `dist/version.json` matches production except `builtAt`.                                   |
| Browsers | Chromium 158.0.8127.36 (Nix) driving Playwright 1.65.1 projects `desktop-chromium` (1440×900) and `mobile-chromium` (Pixel 7). |
| State    | Fresh browser context, signed out (the site has no accounts), no prior storage.                                                |
| Keyboard | Automated only: first Tab moves focus to a page control. Full keyboard-only walk-through not yet done by a person.             |
| Not done | Fresh desktop VM, physical phone, Safari/Firefox, projector, venue network, event-day re-check.                                |

Reproduce:

```sh
npm ci
npm run format:check && npm run lint && npm run typecheck && npm run contracts:verify
npm test && npm run build && npm run test:e2e && npm run audit
curl -s https://pickyour.ai/version.json   # must match the commit you rehearsed
```

Then walk the run of show above in a fresh browser profile and compare it with "Expected result".

## Decisions needed

1. **Build freeze.** Every merge to `main` deploys to production (CONTRIBUTING.md). Either freeze `main` before CES or re-run this checklist on the event day against `/version.json`.
2. **Representative stack.** Approve or replace the proposed starter.
3. **QR target.** Choose `/`, `/templates` or a pinned `/shared` build link.
4. **Voice builder (#365).** In or out of booth scope. If in: a separate machine and keys, a merged and reviewed head, and its own claim table for real vendors and live prices.
5. **Real data.** Default is no real-data claims. Revisit only after #343 is merged and deployed and #15 / CP #59 record acceptance.
6. **Owners.** Confirm a claim owner per row through the routing process; the owners above are proposals.
7. **Human rehearsal.** Fresh desktop VM, a physical phone, keyboard-only use and an offline fallback, with exact versions recorded.
