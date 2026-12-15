# Builder first-run redesign

> **Status:** proposal, not implemented. This document specifies a first-run redesign of `/builder`
> and records every other surface that shares the register's layout, styling and tests, so the
> change can be planned as one piece of work instead of a page-local edit.

## Summary

`/builder` is a good instrument presented in the wrong order. A first visit currently renders the
complete two-and-a-half-thousand-pixel register — seven tiers, six columns, eighteen buttons — for
a build with zero selections, and opens with a disclaimer and three output actions that cannot work
yet.

The proposal is not a new visual language. It keeps the dense parts register exactly as it is once a
build exists, and puts **one decision** in front of it:

1. An outcome sentence instead of a disclaimer.
2. One primary action instead of three dead-end ones.
3. A first-run panel that asks "what are you building?" using the starter fixtures that already
   ship.
4. The register, unchanged, one click away — and the automatic view once anything is chosen.
5. Findings that read as questions not yet answered, rather than failures.

## Why this fits the approved design

This is a **restoration**, not a departure. `docs/design/pickyourai-complete.html` — the approved
mock whose stylesheet is vendored verbatim as `src/styles/mock.css` — specifies a builder with:

- a `builder-shell` / `step-sidebar` / `summary-sidebar` layout whose sidebar is headed
  **"YOUR COMPONENTS · Stack completion"** and carries the guidance _"Need help choosing? Start with
  the model and serving layer. Other choices are checked against those selections."_;
- sort and filter controls ordered **"Recommended first"**, then `Name A–Z`, then `Lowest priced`;
- export grouped at the foot of a summary column as `Export configuration`, `Share link`,
  `View JSON` — outputs, not masthead actions;
- an explicit three-step journey on the same mock: **01 / DEFINE — "Pick a starting point. Start
  fresh or load a reference stack"**, 02 / CONFIGURE — swap and compare, 03 / EXPORT — leave with a
  real plan.

The shipped builder implements 02 and 03 and skips 01. `docs/DESIGN_SYSTEM.md` already records the
consequence, calling `.builder-shell`, `.step-sidebar` and `.summary-sidebar` _"the mock's seven-step
builder wizard. **The app does not render these**"_, and PR #298 (merged 2026-10-21) moved the parts
pages to the register.

So the fastest route to "easier to understand and use" is to finish the approved design for the
first run rather than invent a third layout: **the register is the working view, and the first run
is DEFINE.**

## Evidence

Measured from the live page at 1440×900 and 390×844 with zero selections, and read from `src/`.

| Observation                                 | Value                                                                                                           | Source                                            |
| ------------------------------------------- | --------------------------------------------------------------------------------------------------------------- | ------------------------------------------------- |
| First control that starts a build           | `y = 443` of 900 (49%); `695` of 844 (82%) on a phone                                                           | live DOM                                          |
| Document height, zero selections            | 2193 px desktop, 3711 px mobile                                                                                 | live DOM                                          |
| Only accent-filled (primary) control        | `Export`                                                                                                        | `features/builder/BuilderPage.tsx:481`            |
| What it does when clicked on an empty build | refuses: _"Add at least 2 components before exporting — the contract's BuildSnapshot requires two selections."_ | `domain/share.ts:28-30`, `domain/build.ts:404`    |
| "Required" denominators on one screen       | `0/5`, `0 of 4`, and `0/2` + `0/3`                                                                              | `BuilderPage.tsx:532`, `:555`, `:68` (group bars) |
| Rules whose severity is `error`             | 45 of 45 — the `Error` chip never varies                                                                        | `contracts/v1/baseline/core-ruleset.json`         |
| `Error` and `Fail` rendering                | same class, same icon                                                                                           | `components/parts.tsx:431-444`                    |
| Next-step sentence                          | `nextAction()` composes it and is called from nowhere                                                           | `features/builder/analysis.ts:83`                 |
| Per-tier one-line explanations              | `TIER_SUMMARIES` exists and is never rendered                                                                   | `contracts/presentation.ts:20`                    |
| Both context policies' configured tokens    | 4,096, so the 8K and 128K choices are identical in effect                                                       | `domain/build.ts:173-180`                         |
| `Choose model provider` destination         | two demo providers (`/catalog/model-provider`) — the row is not a dead end                                      | `BuilderPage.tsx:419` → `lib/catalog-view.ts:15`  |

## Principles

1. **Unknown is not pass.** Missing information surfaces as `unknown`, never as compatible, blank or
   zero.
2. **No fabricated facts.** Prices and compatibility remain synthetic demo data, labelled at every
   point of claim.
3. **The contract is authoritative.** Component kinds, tiers, outcome states and severities come
   from `contracts/`. This proposal adds no enums and no compatibility policy.
4. **Honesty at the point of claim, not before it.** A warning belongs next to the number it
   qualifies, not as the page's second sentence.
5. **One thing to do next, always.** Every state names the single next action, in tier order.
6. **The register is not the onboarding.** It is the working surface, and it stays dense on purpose.

## The reordered first run

These are renders of the real `/builder` (before) and of the proposed entry state (after), both at
1440×900 with zero selections. The "after" panels are built from the app's own stylesheet, tokens
and header, using the same fixtures the phases below propose to reuse — they are a design
reference, not shipped code.

The rendered comparisons — dark and light at 1440×900, and the full document at 390×844 — are
posted in the [pull request discussion](https://github.com/Pick-Your-AI/pick-your-ai-website/pull/399)
rather than committed here, so the images stay out of the tree.

**How those images were produced**, since they are not shipped assets:

- The "before" panels are screenshots of the built site (`npm run build`, served by
  `vite preview`) at the commit they were taken from — not of production, and not a mock.
- The "after" panels are the same stylesheet, tokens, header and fonts as the app, rendering the
  entry state below; the page is generated for the screenshot and is not part of the build.
- Both at device scale factor 1, 1440×900 and 390×844, with zero selections; the theme is chosen
  the way `public/theme-init.js` chooses it, so each panel reflects a real visitor's first paint.
- They were re-shot after rebasing onto the brand kit (#395), which is why the header shows the
  kit's mark and the name reads "Pick Your AI".

### Entry state (zero selections)

```
Pick Your AI / Builder
Build your stack
Make the required choices and you have a stack: what it costs, what conflicts,
and the rule behind every verdict.                                          [ Templates ]

T0 0/2   T1 0/3   T2 mode   T3 opt   T4 opt   T5 opt   T6 opt     <- LayerRail

What are you building?
Answer one question and we seed the first two layers. You can change anything after.

  Customer support chat            3 of 7 layers ->   Hosted model API, guardrail...
  Answers over our own documents  4 of 7 layers ->   Retrieval on a hosted model...
  An agent that takes actions     4 of 7 layers ->   Tools and memory, with guardrails...

[ Start with my workload / use case -> ]     or  browse all 65 components

NEXT · Choose a workload / use case                                    ->
Your stack — 0 of 5 required chosen · show all 7 layers          v
Checks — nothing to check yet. They run automatically as you pick.  v
Draft · saved in this browser · revision 1
```

The three cards map to the fixtures that already exist in `src/data/fixture/starters.ts`
(`api-support-chat`, `document-qa-rag`, `ticket-triage-agent`); picking one calls the existing
`startNew(template, name)` path. No new data is required.

**The card counts must be derived, never typed.** `api-support-chat` and `self-hosted-one-gpu`
prefill 3 of the 7 tiers; `document-qa-rag` and `ticket-triage-agent` prefill 4. Every starter
already satisfies all five required kinds, so a card must not imply required choices are still
missing — reading a complete starter as incomplete is the same mistake the page makes today. Compute
the label from the fixture's tiers, and let the coverage check own the required count.

### What moves where

| Element                                  | Today                                     | Proposed                                                                                                       |
| ---------------------------------------- | ----------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| `View JSON`, `Copy share link`, `Export` | Masthead, `Export` primary (`:475-484`)   | Summary column / foot of the register; `Export` becomes primary only when `canExport()` passes                 |
| Disclaimer sentence                      | `BUILDER_DESCRIPTION` under the `h1`      | Removed — `DemoBanner` already carries it on every route; point-of-claim labels stay                           |
| Next-step sentence                       | Four-item remediation in the strip detail | One `NEXT · …` line that advances through `nextAction()`                                                       |
| Register table                           | Immediately under the strip               | Behind `show all 7 layers` at zero selections; automatic once `selections.length > 0`                          |
| Findings                                 | Six lettered cards with `Error` + `Fail`  | One line when nothing fails; one card per finding with a single outcome word and a derived "waiting on" kicker |
| `Summary` toolbar link                   | Reads like a status indicator             | `Printable summary`                                                                                            |

### Required count

`incomplete.total` (4, from `rule.required.foundation`) and `cov.needed.length` (5, from the
registry, which also requires `model_provider`) are different measures of different things. Both are
correct; showing both unlabelled is not.

Rule: the register counts **required kinds** (`cov.needed`), and any narrower contract assertion is
labelled where it appears. The strip becomes `0 of 5 required choices made`, and
`tests/unit/incomplete-ui.test.tsx:53`, `tests/e2e/smoke.spec.ts:371,378,384,391` and
`tests/e2e/start-blank-build.spec.ts:25` move from `of 4` to `of 5` in the same change.

### Findings

One outcome word per finding (`Pass` / `Fail` / `Unknown` / `Skipped`). The severity chip leaves the
card — on all 45 rules it is `error`, so it carries nothing — and stays in the disclosure. An
`unknown` finding gains a derived kicker from the kinds the rule's expressions read that have no
enabled primary selection yet (required in the current mode); an external-estimate metric adds no
kinds, since no pick can resolve it:
_"Can't tell yet — waiting on: Deployment mode."_ The rule id moves behind `Why this applies >`,
which links to `/methodology#compatibility`.

## Blast radius

The register is a **shared layer**, not a builder detail. Any change to its layout, tokens or
component contracts lands on three other routes at once.

### `src/styles/dense.css` — imported by six entry points

| Importer                                                    | Route(s)                                           |
| ----------------------------------------------------------- | -------------------------------------------------- |
| `features/builder/BuilderPage.tsx:13`, `BuilderRoute.tsx:1` | `/builder`                                         |
| `features/catalog/CatalogIndexPage.tsx:6`                   | `/catalog`                                         |
| `features/catalog/PartList.tsx:13`                          | `/catalog/:kind`                                   |
| `features/catalog/SelectionPage.tsx:8`                      | `/catalog/:kind/:item`                             |
| `pages/ComparePage.tsx:17`                                  | `/compare` (and `/compare?builds=`, `?revisions=`) |

Every selector in the proposal's table — `.pt`, `.pbar`, `.pchip`, `.pbtn`, `.pbox`, `.parts-page`,
`.parts-head` — is used by three or more of those routes. New rules must be scoped
(`.builder-first-run …`) rather than added to the shared block.

Two existing defects in this file must be fixed with the work, because the redesign moves the
controls they break:

- **Tap targets.** `dense.css:1445` raises in-table buttons to `min-height: 30px` inside
  `@media (max-width: 760px)`, but `dense.css:1569` sets `min-height: 23px` later in the file and
  wins at every width. 23 px is below the WCAG 2.2 (2.5.8) 24 px minimum.
- **Mobile column labels.** The <=760 px block (`dense.css:1338+`) hides `.pt thead` and restores
  column names with `content: attr(data-label)`. A first-run panel rendered inside `.pt` would lose
  its headings; it must not be a table row.

### Shared components

| Component                                                                                                  | File                       | Consumers                                                                                                                    |
| ---------------------------------------------------------------------------------------------------------- | -------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `PartsHead`                                                                                                | `components/PartsHead.tsx` | builder, catalog `PartList`, compare (three call sites in `ComparePage.tsx`), `BuilderLoading`                               |
| `StatusStrip`                                                                                              | `components/parts.tsx:115` | builder only — safe to change shape, not to remove                                                                           |
| `Findings`                                                                                                 | `components/parts.tsx:393` | builder only — but it renders `OutcomeBadge` + `SeverityLabel`, so a change here changes what every findings view looks like |
| `Money`, `CompatChip`, `BillingChip`, `CompareTray`, `MiniBuild`, `CompatFilter`, `Facet`, `ActiveFilters` | `components/parts.tsx`     | builder, catalog, compare                                                                                                    |
| `OutcomeBadge`, `SeverityLabel`, `VerdictBadge`, `SyntheticBadge`                                          | `components/status.tsx`    | `analysis.ts`, `BuildSummaryPage`, `ComparePage`, `MethodologyPage`, `SharedBuildPage`                                       |

`PartList` (the kind chooser) is the surface that `Choose model provider` lands on, at
`/catalog/:kind`. The fix that matters is explaining an `Unknown` option's cause; it is visible from
`/catalog/:kind` launched from a builder row _and_ from `/catalog` entered directly, so it is a
shared change too.

### Other routes that must be re-checked

| Route                               | Why it moves                                                                                                                                                                 |
| ----------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/summary` (`BuildSummaryPage.tsx`) | Opens with a nine-row provenance panel (`local.browser`, catalog snapshot id, ruleset id) before selections; the proposal's five-line block belongs here first               |
| `/shared` (`SharedBuildPage.tsx`)   | _"Import to my builds"_ calls `startNew(build, …)` (`:188`), which persists over the recipient's own draft, while the hint only says _"creates a new build in this browser"_ |
| `/builds` (`MyBuildsPage.tsx`)      | Uses `.pt-sub` from the shared block only; verify spacing after token changes                                                                                                |
| `/compare`                          | Three `PartsHead` call sites and the whole dense table                                                                                                                       |
| `/methodology`                      | Holds the only definition of `Unknown`; new anchors (`#compatibility`) must resolve                                                                                          |
| `/templates`, home                  | The proposal links "Templates" from the masthead; starters must keep their current entry points                                                                              |

### Tests that encode the current copy

| Test                                                                                                      | Pinned text                                                          |
| --------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| `tests/e2e/smoke.spec.ts:11,179,353`                                                                      | `/Choose your parts/i` as the `/builder` `h1`                        |
| `tests/e2e/builder-focus.spec.ts:20`                                                                      | `h1` name `Choose your parts`, focus on arrival                      |
| `tests/e2e/font-fallback-metrics.spec.ts:28`                                                              | the `h1` string                                                      |
| `tests/unit/builder-route-loading.test.tsx:25`                                                            | `h1` "Choose your parts"                                             |
| `tests/e2e/smoke.spec.ts:371-397`, `start-blank-build.spec.ts:25`, `incomplete-ui.test.tsx:53`            | `n of 4 required choices made`                                       |
| `tests/unit/builder-selection-controls.test.tsx:170`, `smoke.spec.ts:334,393`, `review-fixes.spec.ts:167` | `Copy share link` as a reachable button                              |
| `tests/visual/routes.spec.ts:5` + `tests/visual/baselines/builder-{dark,light}.png`                       | the whole first screen, pixel-compared                               |
| `tests/e2e/no-horizontal-scroll.spec.ts`                                                                  | every route at five widths (320–820)                                 |
| `tests/e2e/document-structure.spec.ts`                                                                    | exactly one `h1` per route, accessible name on every visible control |
| `tests/e2e/builder-focus.spec.ts`                                                                         | skip link and focus order                                            |

`npm test` runs `scripts/deploy/live-admission.test.mjs` **before** Vitest; `npm run test:e2e` runs
the smoke and axe suites; `npm run test:visual` compares against the six baselines in
`tests/visual/baselines/`. `builder-dark.png` and `builder-light.png` must be regenerated, and the
regeneration reviewed as an image, not accepted blindly.

## Delivery phases

Each phase leaves the site shippable and independently reviewable.

| Phase | Scope                                                                                                                                   | Touches                                                   | Cost | Status              |
| ----- | --------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------- | ---- | ------------------- |
| 0     | Fix the two `dense.css` defects (tap target cascade, `min-width` on grid children), re-baseline visual tests                            | `dense.css`                                               | S    | **Shipped in #399** |
| 1     | Copy and hierarchy: outcome sentence, one `NEXT` line, disclaimer removed, one required count, four tests updated                       | `BuilderPage`, `analysis.ts`, tests                       | S    | **Shipped in #399** |
| 2     | Masthead actions become conditional; `Export` primary only when it can succeed                                                          | `BuilderPage`, `share.ts` (no API change)                 | S    | **Shipped in #399** |
| 3     | First-run panel + `LayerRail` behind one flag; register behind a disclosure at zero selections                                          | new `features/builder/FirstRunPanel.tsx`, `LayerRail.tsx` | M    | **Shipped in #399** |
| 4     | Findings: one outcome word, derived "waiting on" kicker, rule id behind a disclosure                                                    | `parts.tsx:393-450`, `analysis.ts`                        | M    | **Shipped in #399** |
| 5     | The five-line "Your stack" block shared by builder, `/summary`, `/shared`; import semantics fixed                                       | `BuilderPage`, `BuildSummaryPage`, `SharedBuildPage`      | M    | **Shipped in #399** |
| 6     | Input fixes: an `Unknown` option states its cause instead of a bare Unknown; the context policy shows the tokens it actually configures | `PartList`, `build.ts` defaults                           | M    | **Shipped in #399** |

## Open questions

1. **Does DEFINE belong on `/builder` or on `/`?** The mock makes it the first screen of the builder;
   the current home page already offers starter cards. Duplicating them may be worse than linking.
2. **One route or three?** `/builder`, `/summary` and `/compare` are three views of one object. The
   information-architecture review proposed a single `/stack/:buildId` with Edit · Report · Changes
   tabs. That is a larger change than this document assumes, and it should be decided before phase 5.
3. **Is `blocked` a legitimate fourth outcome?** The review keeps surfacing "waiting on: deployment
   mode" as a distinct state from "we have no evidence". The contract allows four states; a fifth
   must go through research issue #40, not into the UI.
4. **What does a first-run panel do for a returning user** with a saved draft — reuse the draft, or
   offer the panel again behind `New`?

## References

- `docs/design/pickyourai-complete.html` — the approved mock (builder shell, three-step journey).
- `docs/DESIGN_SYSTEM.md` — tokens, the two visual registers, status semantics.
- `docs/research/pcpartpicker-ux-notes.md` — the register's interaction model.
- `docs/PRODUCT.md` — sitemap, journeys, fixed terminology.
- PR #298 — the redesign that introduced the dense register and left the first run unbuilt.
