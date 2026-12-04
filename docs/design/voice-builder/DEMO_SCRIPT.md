# Voice builder: demo script

Status: presenter script for `demo/voice-builder` (local demo). The same story runs as a guided tour (**Take the tour**, or `?tour=1`), so it can be shown without a microphone, without paid services and without a presenter. Companion to [INTERACTION_MODEL.md](INTERACTION_MODEL.md), [AUDIENCES.md](AUDIENCES.md), [LOAD_MODEL.md](LOAD_MODEL.md) and [DATA_SOURCES.md](DATA_SOURCES.md).

About 4 minutes, 18 steps. Every reply on screen is the assistant's real templated answer to the same click a visitor would make; nothing in the tour is pre-rendered.

## 1. Before you start

| Check       | How                                                                                                                                                                                                                         |
| ----------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Server      | `npm run demo:voice`, then open `http://127.0.0.1:5180/` (or the tailnet address). A stale page after an update: reload with the cache off.                                                                                 |
| Voice       | The speaker icon at the bottom left is **Voice on** after every reload. For a silent run, press it once (tooltip **Voice off**). The tour never speaks unless you tick **Read replies aloud** on the tour bar (paid voice). |
| Keys        | `.env` with `ELEVENLABS_API_KEY` (speech in and out) and `TYPESAFE_API_KEY` (Jev) for the live version only. The tour and every click work without them.                                                                    |
| Theme       | Moon / sun icon at the bottom right. Both themes are supported; light reads better on projectors.                                                                                                                           |
| Screen      | 1920 × 1080 shows the figure, the options and the speedometer side by side. On a phone the options sit below the figure and the page scrolls.                                                                               |
| Recording   | Every turn, clicked or spoken, is recorded to `demo/voice-builder/sessions/<id>.jsonl` (local, gitignored). Delete the file after a public demo if you like.                                                                |
| Live prices | Rented-GPU and colocation prices refresh from United Compute, Watt & Rack and Coloprice when online. Offline, cards say "snapshot · <date>" and use the committed snapshot.                                                 |

## 2. Two ways to run it

- **Guided tour.** Press **Take the tour** next to the talk button, or open `/?tour=1`. The bar at the top names the step, what a presenter would say, and what to notice. Controls: **‹ Back**, **Pause / Play**, **Next ›**, **Exit tour**; keys Space (pause), → (next), ← (back), Esc (exit). Back replays the script from the start without pauses up to the step before, so the screen is always exactly what that step expects. Under reduced motion the progress bar does not animate and scrolling jumps.
- **Live.** Talk (or type) the lines under "Say" below; click the control under "Click" when speech is not available. Speech and clicks produce the same engine actions.

The script is data: `demo/voice-builder/tour.json` (steps, captions, things to notice, and the clicks as selectors or click actions). Captions never state figures: every number comes from the catalog, the offers or `capacity.js` on screen, where it is marked.

## 3. The script

Each step: what to say, what to click if not speaking, and what to point at. "Numbers" says which figures on screen are estimates, sourced facts or measurements.

### 1. A tour without a microphone

- **Say:** "This builds an AI setup from a conversation. Everything you'll see comes from data: a catalog, vendor pages, and formulas."
- **Click:** Start over (circular arrow).
- **Notice:** the figure in the middle is the build; options on the right.

### 2. A newcomer asks for help

- **Say:** "What's the best AI for my mom?"
- **Click:** **Not sure? Help me choose**.
- **Notice:** six plain-language need tiles; no model names. Jev reads the request as advice from a newcomer (INTERACTION_MODEL.md, newcomer path).

### 3. Her needs, then her device

- **Say:** "Mostly everyday questions."
- **Click:** **Everyday questions**.
- **Notice:** the reply offers "just use an app" once, then asks for the device.

### 4. On a phone: a short list of free apps

- **Say:** "She only has her phone."
- **Click:** **Phone**, then a link icon (Show source) on the first card.
- **Notice:** 2–3 apps, cost in words, where the words go, official links; the source popover shows the vendor page and the check date.
- **Numbers:** prices are **sourced** (`offers/plans.json`, US market, check date on each fact).

### 5. Switch: run it on her own computer

- **Say:** "Actually, can it run on her Mac instead?"
- **Click:** **Run it on my own computer**, then **Mac**.
- **Notice:** one suggested build with the reason from the model card; memory marked as an estimate.

### 6. Qwen on a MacBook Pro with the M5 Max

- **Say:** "Use it, and make that the M5 Max MacBook Pro."
- **Click:** the suggested tile, then the machine in the figure, then **MacBook Pro · M5 Max**.
- **Notice:** the speedometer appears (tokens per second per conversation, memory bar under it).
- **Numbers:** speed and memory are **estimates** (`capacity.js`, `est.` tag on the dial). Machine specs (memory, bandwidth, list price) are **sourced** catalog facts.

### 7. Speed by conversation depth, and a KV-cache tip

- **Say:** "llama.cpp, with long conversations: 128K."
- **Click:** **llama.cpp**, then **128K**.
- **Notice:** under the dial, "at the start · ↓ … when a 128K conversation is full"; the reply suggests llama.cpp's 8-bit KV cache with the exact flags and quotes llama.cpp's docs on quality.
- **Numbers:** both speeds and the gain are **estimates**. The model is calibrated against published measurements (Spheron, llm-speed; LOAD_MODEL.md §7), but the figures on screen are not measurements of this machine.

### 8. Take the tip: an 8-bit KV cache

- **Say:** "Chat app. And yes, the 8-bit cache."
- **Click:** **Chat app**, then **8-bit** in the KV-cache step.
- **Notice:** the needle and the memory bar move; Compare and Add model appear with the finished build.

### 9. What can it handle? The capacity map

- **Say:** "What can it handle?"
- **Click:** the map icon under the speedometer, then a cell.
- **Notice:** context across, sessions up; bands by pattern and number as well as colour; the memory limit; picking a cell sets context and sessions; the figure moves aside.
- **Numbers:** every cell is an **estimate**.

### 10. Overview: one tile per part

- **Click:** the list icon at the top of the options (Overview), then a part.
- **Notice:** the figure glides to that part; the rest stays in view, dimmed.

### 11. Side by side: RTX 5090, a rented GPU, ChatGPT Plus

- **Say:** "Compare it with an RTX 5090, renting a GPU, and ChatGPT Plus."
- **Click:** **Compare with Desktop · RTX 5090**; in its column pick a RAM size (the tour picks 64 GB: a desktop's system RAM is unknown until stated, and unknown stays unknown); in **Add an option**, open **More rented GPUs** and pick an RTX 4090 rental (no RTX 5090 rental is offered for this model), then **ChatGPT Plus** under **App plans**.
- **Notice:** your build stays unchanged; one table for every way; `est.` on estimates, source buttons on sourced facts, `n/a` where a row does not apply, differences worded only between complete sourced figures.
- **Numbers:** local speed **estimated**; Mac list price **sourced** (Apple); the desktop's price may read "price not public"; rental per GPU-hour **sourced live** from United Compute (or the snapshot, dated); ChatGPT Plus price **sourced** (OpenAI help page, check date shown).

### 12. Several models on one machine

- **Say:** "Also run a second model for the family, the fastest one."
- **Click:** close the comparison, **Add model**, the **fastest** tile, the first engine offered, **32K**.
- **Notice:** **Models on this machine** lists both with speed per user; the reply says whether both fit and what limits them.
- **Numbers:** **estimates**. Several models on one GPU have no public measurement; the turn-taking rule is an assumption (LOAD_MODEL.md §7).

### 13. A team of 40 with health data

- **Say:** "Start over. It's for our clinic: 40 people, 10 at the same time, patient data."
- **Click:** Start over, **For a team or organisation**, **A team**, **An app**, then seats (40 is not a tile: type it, or say it), **10** at once, **Health or patient data**.
- **Notice:** seats and people at once are separate; the one-time reminder never to share records.

### 14. A signed BAA, and the evidence panel

- **Say:** "We need a signed BAA."
- **Click:** the **BAA** requirement chip; scroll to the evidence panel.
- **Notice:** plans left out or listed apart with reasons; met / missing evidence with sources; the buyer questions; the printable decision and evidence request. It never says "compliant".
- **Numbers:** seat prices **sourced**; BAA availability is **vendor_states** (what the vendor says on its own pages), never a verdict.

### 15. Our own rack: a spare node and colocation cost

- **Say:** "What if we buy servers instead? Qwen 3.5 122B, 16 at once, with a spare node."
- **Click:** **Servers you buy**, **Qwen models**, **Qwen 3.5 122B**, **16** sessions, **one spare node**; scroll to the load panel.
- **Notice:** capacity at the target and with one node down; up-front price for the nodes; energy lines; colocation shown as a market reference per kW-month, not a quote.
- **Numbers:** load and power **estimates**; server list prices and electricity price **sourced** (with tariff and PUE assumptions labelled); colocation reference **sourced** (Coloprice / Watt & Rack, CC BY 4.0), the fee itself unknown until quoted.

### 16. A hybrid split

- **Say:** "Keep patient data in-house and send the rest to an app. About 30/70."
- **Click:** **A split**, the preset "restricted data on your own server, public text on an app", then **30 / 70**.
- **Notice:** shares add up to 100%; each leg's cost follows its share; no leg falls back to the other; the own-server leg lists setups that meet the load.

### 17. The data sheet

- **Say:** "Take the first setup and give me its data sheet."
- **Click:** the first setup, then its data-sheet button (opens a printable page).
- **Notice:** isometric and plan views, specifications marked estimate or sourced, memory to scale, sources and assumptions. The tour shows the same sheet in place instead of opening a window.

### 18. Undo through history

- **Say:** "Go back."
- **Click:** Undo (←) a few times.
- **Notice:** the counter; the build, screen and reply come back exactly, with no new call to Jev or the voice.

## 4. Measured, sourced and estimated

| On screen                                                  | Kind                      | Where it comes from                                                                                               |
| ---------------------------------------------------------- | ------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| Tokens per second, memory in use, capacity map, load, mix  | estimate (`est.`)         | `capacity.js` / `load.js` formulas, calibrated against published measurements (LOAD_MODEL.md §7)                  |
| A speed marked measured                                    | measured                  | only where a benchmark row exists, with its source and run link; none of the tour's builds is claimed as measured |
| Machine specs, list prices                                 | sourced                   | `catalog.json` (vendor pages, checked dates)                                                                      |
| App plans, API prices, endpoints, team plans, BAA, servers | sourced / vendor_states   | `offers/*.json` (each fact with URL and check date)                                                               |
| Rented GPU per hour                                        | sourced, live or snapshot | United Compute (CC BY 4.0), "live · checked hh:mm" or "snapshot · date"                                           |
| Colocation                                                 | sourced reference         | Watt & Rack, Coloprice (CC BY 4.0); the fee stays unknown until quoted                                            |
| Electricity price                                          | sourced                   | `electricity.json` (EIA, Eurostat, Ofgem) by the browser's time zone; unknown regions say so                      |
| Anything not known                                         | unknown                   | shown as "unknown" or "not stated", never 0 and never a pass                                                      |

## 5. When something is down

| Down                               | What happens                                                                                                 | What to do                                                                                            |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------- |
| Jev (TypeSafe) or its key          | Spoken and typed turns show "Jev is disabled"; clicks keep working.                                          | Run the tour, or click through section 3.                                                             |
| ElevenLabs (speech in or out)      | The talk button is disabled or the voice is silent; replies still appear in the conversation band.           | Type, click, or run the tour. Turn the voice off so no reply waits for audio.                         |
| Network                            | Live rental and colocation prices keep the snapshot ("snapshot · date"); source links do not open.           | Say "these are the committed snapshots, dated on each card".                                          |
| The demo server                    | Nothing loads (it serves the page and records turns).                                                        | `npm run demo:voice`; on the shared machine restart the `voice-demo3` service instead of stopping it. |
| A step's control is missing        | The tour commits the same click action where a step has no control on screen, or skips the part and says so. | Carry on; mention it if asked.                                                                        |
| A pop-up blocker on the data sheet | "Open printable sheet" falls back to downloading the SVG.                                                    | Show the in-page preview instead.                                                                     |
