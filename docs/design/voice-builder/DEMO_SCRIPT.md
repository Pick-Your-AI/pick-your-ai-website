# Voice builder: demo script

Status: presenter script for `demo/voice-builder` (local demo). The same story runs as a guided tour (**Take the tour**, or `?tour=1`), so it can be shown without a microphone, without paid services and without a presenter. Companion to [INTERACTION_MODEL.md](INTERACTION_MODEL.md), [AUDIENCES.md](AUDIENCES.md), [LOAD_MODEL.md](LOAD_MODEL.md) and [DATA_SOURCES.md](DATA_SOURCES.md).

About 4½ minutes, 20 steps. Every reply on screen is the assistant's real templated answer to the same click a visitor would make; nothing in the tour is pre-rendered.

## 1. Before you start

| Check       | How                                                                                                                                                                                                                         |
| ----------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Server      | `npm run demo:voice`, then open `http://127.0.0.1:5180/` (or the tailnet address). A stale page after an update: reload with the cache off.                                                                                 |
| Voice       | The speaker icon at the bottom left is **Voice on** after every reload. For a silent run, press it once (tooltip **Voice off**). The tour never speaks unless you tick **Read replies aloud** on the tour bar (paid voice). |
| Keys        | `.env` with `ELEVENLABS_API_KEY` (speech in and out) and `TYPESAFE_API_KEY` (Jev) for the live version only. The tour and every click work without them.                                                                    |
| Theme       | Moon / sun icon at the bottom right. Both themes are supported; light reads better on projectors.                                                                                                                           |
| Screen      | 1920 × 1080 shows the speedometer (left), the figure and the options (right) side by side. On a phone the options sit below the figure and the page scrolls; the tour's notes start folded under **Notice ▸**.              |
| Recording   | Every turn, clicked or spoken, is recorded to `demo/voice-builder/sessions/<id>.jsonl` (local, gitignored). Delete the file after a public demo if you like.                                                                |
| Live prices | Rented-GPU and colocation prices refresh from United Compute, Watt & Rack and Coloprice when online. Offline, cards say "snapshot · <date>" and use the committed snapshot.                                                 |

## 2. Two ways to run it

- **Guided tour.** Press **Take the tour** next to the talk button, or open `/?tour=1`. The bar at the top names the step, what a presenter would say, and what to notice (tap **Notice** to fold or unfold the notes; on a phone they start folded). Controls: **‹ Back**, **Pause / Play**, **Next ›**, **Exit tour**; keys Space (pause), → (next), ← (back), Esc (exit). Back replays the script from the start without pauses up to the step before, so the screen is always exactly what that step expects. Under reduced motion the progress bar does not animate and scrolling jumps.
- **Live.** Talk (or type) the lines under "Say" below; click the control under "Click" when speech is not available. Speech and clicks produce the same engine actions.

The script is data: `demo/voice-builder/tour.json` (steps, captions, things to notice, and the clicks as selectors or click actions; a what-if slider is moved stop by stop with the same input events as a drag). Captions never state figures: every number comes from the catalog, the offers, `capacity.js` or `quality.json` on screen, where it is marked. The only numbers in the "Say" lines are the visitor's own answers (a context size, a head count).

## 3. The script

Each step: what to say, what to click if not speaking, and what to point at. "Numbers" says which figures on screen are estimates, sourced facts or measurements.

### 1. A tour without a microphone

- **Say:** "This builds an AI setup from a conversation. Everything you'll see comes from data: a catalog, vendor pages, and formulas."
- **Click:** Start over (circular arrow).
- **Notice:** the figure in the middle is the build; options on the right.

### 2. A newcomer asks for help

- **Say:** "What's the best AI for my mom?"
- **Click:** **Not sure? Help me choose**.
- **Notice:** plain-language need tiles; no model names. Jev reads the request as advice from a newcomer (INTERACTION_MODEL.md, newcomer path).

### 3. Her needs, then her device

- **Say:** "Mostly everyday questions."
- **Click:** **Everyday questions**.
- **Notice:** the reply offers "just use an app" once, then asks for the device.

### 4. On a phone: a short list of free apps

- **Say:** "She only has her phone."
- **Click:** **Phone**, then a link icon (Show source) on the first card.
- **Notice:** a few apps, cost in words, where the words go, official links; the source popover shows the vendor page and the check date.
- **Numbers:** prices are **sourced** (`offers/plans.json`, US market, check date on each fact).

### 5. Undo, and her Mac instead

- **Say:** "Go back. She has a Mac too."
- **Click:** close the source popover, Undo (←) once, then **Mac**.
- **Notice:** undo brings back the device question and its reply exactly, with no new call to Jev or the voice; the counter beside the arrows; one suggested build for a Mac with the reason from the model card, memory marked as an estimate; **Show apps instead** stays offered.

### 6. A bigger Mac, a bigger pick

- **Say:** "It's the M5 Max MacBook Pro. Use what you'd pick for that."
- **Click:** the machine in the figure, **MacBook Pro · M5 Max**, then the suggested tile (it moves up to Qwen3-Next 80B-A3B once the machine has the memory).
- **Notice:** the suggestion follows the machine; the speedometer appears (tokens per second per conversation, memory bar under it).
- **Numbers:** speed and memory are **estimates** (`capacity.js`, `est.` tag on the dial). Machine specs (memory, bandwidth, list price) are **sourced** catalog facts.

### 7. Speed by conversation depth, and a KV-cache tip

- **Say:** "MLX, with long conversations: 128K."
- **Click:** **MLX**, then **128K**.
- **Notice:** under the dial, "at the start · ↓ … with 128K filled"; the reply suggests MLX's 8-bit KV cache with the exact flag (`--kv-bits 8`), the estimated gain, that MLX's docs give no quality note, and the trade-off (one request at a time).
- **Numbers:** both speeds and the gain are **estimates**. The model is calibrated against published measurements (LOAD_MODEL.md §7), but the figures on screen are not measurements of this machine.

### 8. Take the tip: an 8-bit KV cache

- **Say:** "Yes, the 8-bit cache."
- **Click:** **8-bit** in the KV-cache step.
- **Notice:** the speed when full rises; Compare, Add model and the lab buttons under the dial (**How is this calculated?**, **What if…**, **Run it**, **Share**) come with the finished build.

### 9. What can it handle? The capacity map

- **Say:** "What can it handle?"
- **Click:** the map icon under the speedometer, then a cell (the tour picks one session at 64K: with the 8-bit cache MLX serves one session at a time, and the map shows the other rows as not fitting).
- **Notice:** context across, sessions up; bands by pattern and number as well as colour; the memory limit; picking a cell sets context and sessions; the figure moves aside.
- **Numbers:** every cell is an **estimate**.

### 10. How is this calculated?

- **Say:** "How do you get that speed?"
- **Click:** **How is this calculated?** under the dial (or the dial itself).
- **Notice:** the time per token split into its parts (a bar), then term by term: memory bandwidth, weights and KV cache read per token, the ideal time, the engine's share of peak bandwidth with its calibration (runs, sources, held-out error, confidence), per-layer costs, the result, and the sessions the engine serves at once. Each input links its source and check date; a public measurement of the same build appears beside the estimate when one exists, otherwise the panel says the estimate stands alone.
- **Numbers:** the result is an **estimate**; bandwidth and file sizes are **sourced** (vendor page, model config); the efficiency and per-layer costs are **fitted to measurements** (named in the panel).

### 11. What if the conversations were longer?

- **Say:** "What if her conversations get longer?"
- **Click:** **What if…**, drag **Context per conversation** to the right end, then **Back to my build**.
- **Notice:** the dial, the memory bar and the capacity map follow the slider at once; the dial is tagged "What-if preview: not applied"; a before → after line under the sliders; nothing is decided until **Apply**. **Back to my build** drops the preview.
- **Numbers:** **estimates**, the same formulas as the dial.

### 12. Run it yourself

- **Say:** "How do I start it?"
- **Click:** **Run it**.
- **Notice:** launch commands generated from the build's values (model file, KV-cache flag, context), the chosen engine first and the others that can run it after; each marked **untested command** with the engine docs its flags come from; **Copy** per command.
- **Numbers:** none. The commands are generated, not run: check them against the linked docs.

### 13. Side by side: RTX 5090, ChatGPT Plus, a rented GPU

- **Say:** "Compare it with an RTX 5090, ChatGPT Plus and a rented GPU. She'd ask about a hundred things a day."
- **Click:** (the use is a spoken answer: 100 requests a day, about 500 tokens in and 200 out; no tile offers it on this path, so the tour commits the same click actions), **Compare with Desktop · RTX 5090**; in its column pick a RAM size (the tour picks 64 GB: a desktop's system RAM is unknown until stated, and unknown stays unknown); in **Add an option**, **ChatGPT Plus** under **App plans**, then the first rented GPU offered for this model.
- **Notice:** your build stays unchanged; one table for every way, all at the stated use (in the title); `est.` on estimates, source buttons on sourced facts, `n/a` where a row does not apply, differences worded only between complete sourced figures. On a phone one column shows at a time (the arrows page through them).
- **Numbers:** local speed **estimated**; Mac list price **sourced** (Apple); the desktop's price may read "price not public"; rental per GPU-hour **sourced live** from United Compute (or the snapshot, dated); ChatGPT Plus price **sourced** (OpenAI help page, check date shown).

### 14. Unit economics and quality

- **Click:** scroll the comparison to **Unit economics**, its **Break-even with an API** row, then **Quality**. On a phone the rented-GPU column is the one in view, so its chart shows.
- **Notice:** cost per million output tokens at the stated use; **Break-even with an API**: a chart of $ a month against requests a day for the rented GPU (renting, solid; the cheapest API at this use, dashed; the crossing and what the option can serve, worded under it); cash over 1, 3 and 5 years; options whose inputs are missing (the Mac's power draw, hours of use) say "unknown" and name what is missing. Quality: the Epoch Capabilities Index, per task an independent score (LMArena, a leaderboard) beside the vendor's own number labelled vendor-reported, "no independent benchmark" or "vendor figures only" where that is all there is, and **This version**: what the chosen quantization costs, from a general study, not this model.
- **Numbers:** cost and break-even are **estimates** built from **sourced** prices (rental per hour, API rates, electricity) and the use you stated; scores are **sourced** (Epoch AI, LMArena, model cards; source and date per score).

### 15. The data sheet

- **Say:** "Give me its data sheet."
- **Click:** close the comparison, then **Data sheet** (opens a printable page).
- **Notice:** isometric and plan views, specifications marked estimate or sourced, memory to scale, sources and assumptions. The tour shows the same sheet in place instead of opening a window.

### 16. A clinic team with health data

- **Say:** "Start over. It's for our clinic: 40 people, 10 at the same time, patient data."
- **Click:** Start over, **For a team or organisation**, **A team**, **An app**, then seats (40 is not a tile: type it, or say it), **10** at once, **Health or patient data**.
- **Notice:** seats and people at once are separate; the one-time reminder never to share records.

### 17. A signed BAA, and the evidence panel

- **Say:** "We need a signed BAA."
- **Click:** the **BAA** requirement chip; scroll to the evidence panel.
- **Notice:** plans left out or listed apart with reasons; met / missing evidence with sources; the buyer questions; the printable decision and evidence request. It never says "compliant".
- **Numbers:** seat prices **sourced**; BAA availability is **vendor_states** (what the vendor says on its own pages), never a verdict.

### 18. Our own rack: a spare node and colocation cost

- **Say:** "What if we buy servers instead? Qwen 3.5 122B, 16 at once, with a spare node."
- **Click:** **Servers you buy**, **Qwen models**, **Qwen 3.5 122B**, **16** sessions, **one spare node**; scroll to the load panel.
- **Notice:** capacity at the target and with one node down; the peak-load card on the figure (speed per user, the chance a request waits, reply time); up-front price for the nodes; energy lines; colocation shown as a market reference per kW-month, not a quote.
- **Numbers:** load and power **estimates**; server list prices and electricity price **sourced** (with tariff and PUE assumptions labelled); colocation reference **sourced** (Coloprice / Watt & Rack, CC BY 4.0), the fee itself unknown until quoted.

### 19. A hybrid split

- **Say:** "Keep patient data in-house and send the rest to an app. About 30/70."
- **Click:** **A split**, the preset "restricted data on your own server, public text on an app", then **30 / 70**.
- **Notice:** shares add up to 100%; each leg's cost follows its share; no leg falls back to the other; the own-server leg lists setups that meet the load.

### 20. Her phone again: notes that never leave it

- **Say:** "Start over. My mom wants private notes, and they must stay on her phone. It's a Galaxy S26 Ultra."
- **Click:** Start over, **Not sure? Help me choose**, **Private notes**, **Must stay on my device**, **Phone**, **Galaxy S26 Ultra**, then the suggested tile.
- **Notice:** the contrast with step 4: the same phone, but a must-stay-on-the-device boundary takes the app shortlist off the table (the reply says why); a small model runs offline in an on-device chat app, and the dial and memory bar now describe the phone.
- **Numbers:** the phone's speed and memory are **estimates**, marked low-confidence; the phone's memory and bandwidth are **sourced** (vendor page). The device reply may quote a vendor's own measurement of a different model on the same phone, with the vendor named.

## 4. Measured, sourced and estimated

| On screen                                                       | Kind                         | Where it comes from                                                                                                                    |
| --------------------------------------------------------------- | ---------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| Tokens per second, memory in use, capacity map, load, peak load | estimate (`est.`)            | `capacity.js` / `load.js` formulas, calibrated against published measurements (LOAD_MODEL.md §7)                                       |
| What-if preview                                                 | estimate, not applied        | the same formulas on a copy of the build; nothing changes until **Apply**                                                              |
| How is this calculated?                                         | estimate, inputs sourced     | bandwidth and file sizes from vendor pages and model configs; engine efficiency and per-layer costs fitted to measured runs (named)    |
| A speed marked measured                                         | measured                     | only where a benchmark row exists, with its source and run link; none of the tour's builds is claimed as measured                      |
| Run it commands                                                 | generated, untested          | built from the build's values and each engine's documented flags (linked); never run by the demo                                       |
| Machine specs, list prices                                      | sourced                      | `catalog.json` (vendor pages, checked dates)                                                                                           |
| App plans, API prices, endpoints, team plans, BAA, servers      | sourced / vendor_states      | `offers/*.json` (each fact with URL and check date)                                                                                    |
| Rented GPU per hour                                             | sourced, live or snapshot    | United Compute (CC BY 4.0), "live · checked hh:mm" or "snapshot · date"                                                                |
| Cost per million tokens, break-even, cash over years            | estimate from sourced prices | sourced rental, API and electricity prices × the use you stated (`offers.js` `economicsFor`); missing inputs named, never summed as $0 |
| Quality scores                                                  | sourced                      | `quality.json`: Epoch AI (CC BY 4.0), LMArena, independent leaderboards; vendor numbers labelled vendor-reported; source and date each |
| Quality cost of a version                                       | sourced, general             | published quantization studies, labelled "general study, not this model"                                                               |
| Colocation                                                      | sourced reference            | Watt & Rack, Coloprice (CC BY 4.0); the fee stays unknown until quoted                                                                 |
| Electricity price                                               | sourced                      | `electricity.json` (EIA, Eurostat, Ofgem) by the browser's time zone; unknown regions say so                                           |
| Anything not known                                              | unknown                      | shown as "unknown" or "not stated", never 0 and never a pass                                                                           |

## 5. When something is down

| Down                               | What happens                                                                                                                                                        | What to do                                                                                            |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| Jev (TypeSafe) or its key          | Spoken and typed turns show "Jev is disabled"; clicks keep working.                                                                                                 | Run the tour, or click through section 3.                                                             |
| ElevenLabs (speech in or out)      | The talk button is disabled or the voice is silent; replies still appear in the conversation band.                                                                  | Type, click, or run the tour. Turn the voice off so no reply waits for audio.                         |
| Network                            | Live rental and colocation prices keep the snapshot ("snapshot · date"); source links and engine docs do not open. Break-even and cash rows use the snapshot rates. | Say "these are the committed snapshots, dated on each card".                                          |
| The demo server                    | Nothing loads (it serves the page and records turns).                                                                                                               | `npm run demo:voice`; on the shared machine restart the `voice-demo3` service instead of stopping it. |
| A step's control is missing        | The tour commits the same click action where a step has no control on screen, or skips the part and says so.                                                        | Carry on; mention it if asked.                                                                        |
| A what-if left open                | The dial stays tagged "What-if preview: not applied" until it ends.                                                                                                 | **Back to my build**, or close the panel (×, Esc): the build was never changed.                       |
| The clipboard (Copy, Copy link)    | A browser that blocks the clipboard turns the button into "Select and copy".                                                                                        | Select the command or link by hand.                                                                   |
| A pop-up blocker on the data sheet | "Open printable sheet" falls back to downloading the SVG.                                                                                                           | Show the in-page preview instead.                                                                     |
