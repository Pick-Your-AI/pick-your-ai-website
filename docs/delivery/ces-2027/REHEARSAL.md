# CES 2027 demo — rehearsal record

Status: **rehearsal evidence for review**, for [website #359](https://github.com/Pick-Your-AI/pick-your-ai-website/issues/359). This file records what was checked and what was not. It does not approve booth wording, a QR target or real-data claims. The draft run of show, claim table and open decisions are in the route and claim checklist in [PR #367](https://github.com/Pick-Your-AI/pick-your-ai-website/pull/367), which is open and not merged. The offline fallback is [`offline-demo.html`](offline-demo.html).

## Automated guard

[`tests/e2e/ces-demo-walkthrough.spec.ts`](../../../tests/e2e/ces-demo-walkthrough.spec.ts) does the same steps as the presenter on the `desktop-chromium` (1440×900) and `mobile-chromium` (Pixel 7) projects. It runs in the normal e2e suite on every PR. Every merge to `main` deploys to production, so this test is the first warning that the script is out of date.

The guard fails if one of these values changes:

- The starter card price: "$793.00 per 30 days · illustrative".
- After Enter on **Use this build**: `/builder` opens at the top, with focus on the "Build your stack" heading.
- The header layer counter: "3 of 7 layers selected".
- The status strip: "Unknowns — 2 checks unknown", "Unknown is not a pass.", Required 9/9, Selected 10, Est. monthly $793.00, Unknown checks 2.
- The two findings `rule.vram.estimate.fit` and `rule.vram.per.device.fit`, each with outcome `Unknown` on the badge and `{rule_id} · severity error` inside collapsed **Why this applies**.
- The total: "$793.00", "/30 days · synthetic estimate", "Not a quote · synthetic demo pricebook".
- On `/summary`, opened with the Summary link: "45 rule outcomes for revision 1: 19 pass, 0 fail, 2 unknown, 24 not applicable. Readiness: Blocked."; the parts Demo Open 8B, Demo Serve and Demo C24 GPU; "Requested context tokens: 4,096"; "$793.00 / 30 days"; the compute row 720 GPU-hours × $1.10 = $792.00; the "Demo data." notice.

Other tests already cover the demo banner on every route (`smoke.spec.ts`) and horizontal scroll on `/builder` and `/templates` (`no-horizontal-scroll.spec.ts`).

If the guard fails because of an intended change, update the spoken script, `offline-demo.html` and this file in the same PR.

## Scenario

| Field           | Value                                                                                                                                    |
| --------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| Starter         | **Self-hosted open model on one GPU (demo)** (`src/data/fixture/starters.ts`, id `self-hosted-one-gpu`)                                  |
| Data mode       | `fixture` (synthetic). Catalog `catalog.demo.1`, pricebook `prices.demo.1`, ruleset `rules.core.1@1.0.0`, graph `dependencies.core.1` r1 |
| Expected result | The values in the list above. All amounts are synthetic fixture output. They are not prices, quotes or capacity results.                 |

Steps:

1. Open `/templates`.
2. Move focus to **Use this build** on the starter and press Enter.
3. On `/builder`, read the status strip.
4. Read the two unknown findings.
5. Read the total.
6. Backup: select **Summary** to show the counts and the cost breakdown.

## Rehearsal — 2026-12-10

Build checked: `https://pickyour.ai/version.json` reported commit `e455d97c7900616451bd08b7fbeb9e5031a23474`, built 2026-12-09T14:53:12Z, `dataMode: "fixture"`, contract `1.0.0` @ `d4bdca479f78`. This was `main` at the time of the run; this 2026-12-10 live run (`e455d97`) predates PR #399 (merged 2026-12-14), which updated the builder heading to "Build your stack" and moved finding severity into collapsed **Why this applies**.

The offline card and the PR #367 checklist name the older build `9d0558bb1be3c2633d94bebb3dcaf030e5957419`. All values that they quote still matched at `e455d97`. A person must approve any change to the build line on the card.

| #   | Where                              | Browser and size                                                                                                                                                                                           | Input                    | Result                                                                                                  |
| --- | ---------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------ | ------------------------------------------------------------------------------------------------------- |
| 1   | Live `https://pickyour.ai`         | Chromium 156.0.8078.129 desktop browser (from `navigator.userAgentData`). 1024×768 CSS px, DPR 2.                                                                                                          | Focus + Enter (keyboard) | **Pass.** All expected values matched on `/templates`, `/builder` and `/summary`. No horizontal scroll. |
| 2   | Live `https://pickyour.ai`         | Same browser, 375×812 mobile emulation. User agent: `Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/156.0.0.0 Mobile Safari/537.36` (emulated, not a real device). | Click on the button      | **Pass on the second try.** See the first caution. All expected values matched. Scroll width 375.       |
| 3   | Local `npm run build` of `e455d97` | Chrome for Testing 158.0.8127.88 (preinstalled in the container), Playwright 1.65.2. CI uses the browser that Playwright 1.65.2 pins, which is newer.                                                      | Focus + Enter (keyboard) | **Pass.** Guard spec, 10 of 10 runs (5 on each project).                                                |

For rows 1 and 2, the browser profile had no `pickyour.ai` storage before the run. We cleared the storage that the run made. The site has no accounts, so the run was signed out.

We also ran an extra script, not in the repository, on the local build. It used 3 screen sizes (1440×900, Pixel 7, 375×812) and 3 input types (click, tap, keyboard), with no tap on desktop: 8 runs. In all 8 runs, `/builder` scrolled to the top within 1.5 s with focus on the heading. The guard spec now checks this on every PR.

### Presenter cautions

- In row 2, on the first try, `/builder` opened in the middle of the page (`scrollY` 2781). Focus was on the page heading. A second try on the same device and all local runs scrolled to the top.
  - **Likely cause.** `html { scroll-behavior: smooth }` made the scroll to the top on a route change a 0.5 s animation. The builder content loads during that time and makes the page about 2,700 px taller. A smooth scroll that started on the previous page can also continue on the new page. We could not make the exact 2781 result happen again, so this cause is not proved.
  - **Fix in this PR.** A route change now goes to the top at once and holds that position for about 160 ms. In-page links stay smooth. `tests/e2e/route-scroll-reset.spec.ts` fails without the fix (the builder was still 394 px and 891 px down after 100 ms) and passes with it. The fix also stops a second case that we found: focus on the button starts a smooth scroll that ended the builder at `scrollY` 17.
  - **Until the fix is deployed,** if the builder opens in the middle of the page, scroll to the top before you point at the status strip. After deploy, check this again on the live site and on a real phone.
- On a phone-size screen, the status strip and the total are not on the screen at the same time. Scroll down to the total after you read the verdict.
- The starter card shows "—" until its price loads. Wait for "$793.00" before you point at it.
- The two findings display outcome **Unknown** on the badge, while severity **error** lives inside collapsed **Why this applies**. Say "two unknown checks that block readiness", or expand **Why this applies** before citing error-level severity.

### Not done

These items in #359 stay open. A person must do them.

- **Fresh live rehearsal after PR #399.** The 2026-12-10 live run (`e455d97`) predates PR #399 (merged 2026-12-14). A fresh live rehearsal on a post-`#399` build is required before CES.
- **Physical phone.** Row 2 and the local runs are emulation only. Rehearse on a real phone and record the model, OS version and browser version.
- **Fresh desktop VM.** Row 1 used an existing browser profile with no site storage, not a fresh VM.
- **Safari and Firefox.** We used only Chromium-based browsers.
- **Screen reader and a full keyboard-only walk.** We checked only one Enter key press. The test moves focus with code, so it does not check the Tab order.
- **Fallback for this build.** PR #378 checked the offline card with no network at `9d0558b`. Nobody has checked the fallback again at `e455d97`.
- **Script and claim table.** These exist only as a draft in PR #367.
- **Check again on the event day.** Before the demo, open `/version.json` and compare the commit with the one above. If it is different, run the guard spec and do the steps again.
- **Approved wording, QR target and claim owners.** See the decisions in PR #367.
