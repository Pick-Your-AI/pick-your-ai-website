# Voice builder: interaction model and improvement loop

Status: working model behind `demo/voice-builder` (local demo). Companion to [CONCEPT.md](CONCEPT.md) and [DATA_SOURCES.md](DATA_SOURCES.md).

The goal is to hard-code nothing about the domain. The demo is split into **data** (what exists, what can be decided, what is said), a **generic engine** (how talk and clicks change decisions and the screen), and a **recording + replay loop** that turns real mistakes into measurable cases.

## 1. The abstraction

```mermaid
flowchart LR
  mic[Speech] --> hear[Hearing: echo, dictionary]
  hear --> q[Jev questions generated from the schema]
  click[Click] --> act
  q --> a[Typed answers + probabilities]
  a --> r[Resolution rules]
  r --> act[Actions]
  act --> s[State: decided values + view state]
  s --> plan[Screen planner]
  s --> say[Narration from phrase templates]
  plan --> ui[Left: decided · Right: open]
  say --> tts[ElevenLabs voice]
```

### What is data and what is code

| File                           | Kind | Holds                                                                                                             |
| ------------------------------ | ---- | ----------------------------------------------------------------------------------------------------------------- |
| `catalog.json`                 | data | Models, file sizes, hardware, RAM sizes, context sizes, estimator assumptions                                     |
| `schema.json`                  | data | Every decision (slot), its options (as queries over the catalog), conditions, layout, facts, Jev prompts, budgets |
| `phrasebook.json`              | data | Every user-facing sentence and label, with variants                                                               |
| `dictionary.json`              | data | Recognizer hints, "heard → meant" corrections, glossary for "what is …?"                                          |
| `expressions.js`               | code | Condition evaluator in the research contract's rule-expression format                                             |
| `template.js`                  | code | Phrase templates: placeholders, formatters, composition, seeded variants                                          |
| `providers.js`, `estimator.js` | code | Derived numbers only (fit, memory, tags): the one place that knows the catalog's shape; produces no text          |
| `domain.js`                    | code | Turns `schema.json` into slot objects for the engine                                                              |
| `engine.js`                    | code | Generic: open questions, Jev questions, resolution rules, screen planning, narration order                        |

Adding a model or machine is a `catalog.json` edit; adding a decision is a `schema.json` entry plus phrases; changing wording is a `phrasebook.json` edit. The engine does not change.

### Slots (`schema.json`)

| Field                                         | Meaning                                                                                                                                                                                                                                                                   |
| --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `relevant`, `required`                        | Conditions (contract rule expressions over decided answers and the derived context): RAM only when the hardware has configurable RAM; ways out only when nothing fits                                                                                                     |
| `static`                                      | Options do not depend on other answers, so it can be answered in any order and waits until relevant                                                                                                                                                                       |
| `options`                                     | A `list`, or `from` a collection (`models`, `hardware`, `placements`, …) with `orderBy`; every field is a template; `disabled` (with the reason said aloud), `transient` + `effect`; `note` (said when chosen) and `screenNote` (shown, not said)                         |
| `aliases`                                     | Extra answers resolved to an option by position (`index`) or by condition (`first`, e.g. "the newest model that fits")                                                                                                                                                    |
| `derive`                                      | Fill this step from a stated preference: take the first enabled option whose fields `match` the preference option ("full precision" → the 16-bit version)                                                                                                                 |
| `unsupported`                                 | Out-of-scope answers with an honest reply                                                                                                                                                                                                                                 |
| `render`, `pill`, `facts`, `say`              | How the slot appears on the right, on the left, in "tell me more" and comparisons, and aloud                                                                                                                                                                              |
| `label`, `topic`, `plural`, `jev`, `question` | Names used in prompts ("the hardware"), in "still open: …", in "which kind of options?", and the Jev / spoken questions                                                                                                                                                   |
| `range`, `yieldsTo`, `summarize`              | A number step (any whole number in range, Jev picks the nearest listed one and the number said is kept); a step that gives way to another answered in the same utterance ("50 users" is not also 50 sessions); `false`: changing it does not re-read the finished summary |
| `groups` (top level)                          | Repeatable steps: each model on the machine answers them on its own (`model@1`, `users@1`, …); every other step is shared                                                                                                                                                 |
| `openUntil`                                   | A condition that settles the step: until it holds, the step stays open even when answered ("only a phone" is kept, and the device step is asked again)                                                                                                                    |
| `conditions` (top level)                      | Named conditions: `"@needsPath"` wherever a condition goes stands for `conditions.needsPath`                                                                                                                                                                              |

### Templates (`phrasebook.json`, `template.js`)

- `{path}` inserts a value; `{path|format}` formats it (`gb`, `month`, `list`, `list:or`, `where:field`, `map:phrase`, `phrase:prefix`); `{@key}` inserts another phrase, so phrases combine.
- `{fit|phrase:status.fit}` picks the phrase `status.fit.<value>`, which is how data values choose words without code.
- A phrase may have several variants, optionally per detail level. Variants are picked with a seeded random generator (seed = conversation id + turn): the wording varies, a replay with the same seed says the same words, and the same variant is not used twice in a row. Decisions are never random.

## 2. Hearing (before Jev)

Recorded sessions showed three causes of "Sorry, I didn't catch that": the assistant hearing its own voice, mishearings of names ("coin", "Quinn" for Qwen; "recoder" for Coder), and speech that was not meant for it.

- **Echo**: while the assistant is talking (and for 0.5 s after), a leading run of its own words, matched near the current playback position, is cut from the transcript. Words the user says before the echo are kept, and after their own words a match needs three or more words, so quoting the assistant ("Why llama.cpp?") is not echo. Nothing is cut when it was not talking, so answers that repeat its question ("MacBook Pro") survive.
- **Dictionary**: "heard → meant" corrections apply to whole words, also when glued to a version number ("Quen3Coder" → "Qwen3Coder"). Its terms and the catalog fields named in `schema.json` (`hearing.keyterms`) are sent to ElevenLabs as recognizer hints. The page has a form to add corrections.
- **Noise**: ElevenLabs background-audio filtering, a minimum speech duration, and optional push-to-talk (hold Space).
- **Partial transcripts only preview**: while you speak, confident readings highlight options; only the final transcript changes the build, read once with all rules. Readings that return after the utterance ended are dropped. (Early-applying partials chose a model while "What Qwen models are there?" was still being said.)
- **One action, one effect**: identical actions in a turn apply once, and each step is acknowledged once.

## 3. Resolution rules (learned from failures, kept generic)

Each rule came from a turn that went wrong. None of them names a phrase.

| #   | Rule                                                                                                                                                                 | Failure that produced it                                                          |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| 0   | The **speech act** (decide / ask / compare / navigate / social / other) gates navigation                                                                             | "I have an RTX 5090" was read as "tell me about the RTX 5090"                     |
| 1   | Comparing outranks inspecting one option or revisiting a step                                                                                                        | "Compare the 4-bit and the 8-bit" opened one card                                 |
| 2   | Inspect vs revisit on the same step: keep the more probable                                                                                                          | "Show me the models again" opened one model                                       |
| 3   | Asking about or comparing an option is not choosing it                                                                                                               | "Tell me more about the 4-bit one" chose it                                       |
| 4   | Revisiting or removing a step while naming another of its options is a replacement                                                                                   | "What about the RTX 5090 instead?" removed the hardware                           |
| 5   | Prefer the non-destructive reading: removals apply last and never to a step set in the same turn                                                                     | "Different model." set the new model and removed it again                         |
| 6   | A general "more detail" yields to a question about one option or term                                                                                                | "What's quantization?" raised the detail level                                    |
| 7   | An option's side effect never overrides an explicit answer in the same turn                                                                                          | "The 35B one then" + "a different model" switched to another model                |
| 8   | Static steps can be answered early; aliases resolve after the turn's other answers                                                                                   | "The newest model that fits" with the hardware in the same sentence               |
| 9   | Views close when the build changes                                                                                                                                   | The model list stayed open after choosing new hardware                            |
| 10  | Compare targets come from first- and last-named option; nothing named → "which kind of options?" over the slots' `plural` names                                      | "Compare the two machines" did nothing                                            |
| 11  | A topic slot (`mentionSelects`) opens when mentioned, even in a question                                                                                             | "What Qwen models are there?" did not open the list                               |
| 12  | The step whose question is on screen accepts a lower threshold                                                                                                       | A bare "Best quality." was not applied                                            |
| 13  | Speech not clearly meant for the assistant is ignored silently; chatting back needs confident addressing                                                             | Side talk ("Yo, want to see a demo?") and filler got "Sorry, I didn't catch that" |
| 14  | A preference fills its step when the step appears; choosing the step directly replaces a contradicting preference                                                    | "I want full precision" said before versions were shown was lost                  |
| 15  | A step that does not apply yet needs stronger evidence than one on screen                                                                                            | "Most headroom" (for the version) also set the maximum context                    |
| 16  | Corroboration: a reading below threshold counts when, while deciding, another question names the same option                                                         | "Qwen Next on a MacBook Pro" set the Mac but dropped the model                    |
| 17  | Unsure, not silent: two close readings of a step, one reading of the step on screen, or an on-screen option the words sound like → "Did you mean …?"; a yes confirms | "Chatter up" (= "chat app") got an off-topic reply                                |
| 18  | A question about one fact of the build is answered from that fact; missing facts are said to be missing                                                              | "How many tokens per second?" got "I help you pick a model…"                      |
| 19  | No removal while asking or comparing                                                                                                                                 | "What engine?" removed the model                                                  |
| 20  | Small talk never rides along with a choice, a fact or a clarifying question                                                                                          | "Chat up." set the app and also said "Hello!"                                     |
| 21  | A turn about another model on the machine (adding one, or "the second one") points its answers at that model; removing one model removes no step                     | "Also run Qwen 27B for 50 users" would have replaced the first model              |
| 22  | A number step keeps the number said when it is near Jev's listed choice; numbers glued to letters (27B, 128K) are sizes                                              | "37 users" became 50                                                              |
| 23  | A borderline "talking to me?" (0.4–0.5) counts when the utterance clearly states a choice                                                                            | "They're coding agents." was ignored as a remark                                  |
| 24  | A newcomer, a request for a suggestion, or a stuck conversation is asked what it is for and on which device before which model                                       | "What is the best AI for a housewife to use?" got "What would you like to run?"   |
| 25  | Turns that change nothing change the wording and then the question; a fourth offers to start over                                                                    | The same question for four minutes                                                |
| 26  | A technical statement probably meant for the assistant is answered, even when nothing in it can be applied; a recognised goal gets its own answer                    | "I'm looking to do some inference engine hill climbing" was ignored               |

Jev sees only the latest utterance, plus what is on screen and already decided. Giving it earlier turns made it re-apply old answers.

## 4. Conversation

- **Say everything at once.** Every static slot is asked every turn, so "I've got a 5090 desktop with 64 GB, I want the Qwen coder in full precision with 128K context, for coding" fills six steps in one turn. Preferences (`precision`, `purpose`) are slots too; the version is derived from the precision preference once the model and machine are known. After two or more facts the reply says what is still open ("Still open: the context length and how you'll use it").
- **Small talk** (`schema.json` `conversation.social`): greetings, thanks, "what can you do?" get a templated reply, then the open question.
- **Explanations**: "what is quantization?" picks a glossary entry from `dictionary.json`; plain or technical by the detail level.
- **Leeway**: off-topic remarks aimed at the assistant get a friendly reply without steering; from the second one in a row (`conversation.leeway`), the reply steers back with the open question.
- **Goals** (`conversation.goals`): a goal that takes several steps gets its own templated answer. "I'm looking to do some inference engine hill climbing" (tuning an engine's settings for speed) gets what the tool offers for it (compare engines for one model on one machine, which settings change the speed: context, sessions at once, version, engine; the capacity map; estimates, not benchmarks) and "Which model and machine are you tuning?" in place of the open question (`replacesQuestion`).
- **On topic is addressed**: a technical statement (Jev literacy for the utterance at or above `conversation.onTopic.literacyFrom`, 2) that is probably meant for the assistant (0.5 or more) gets an answer even with nothing to apply; before, "inference engine hill climbing" right after "Hey" was ignored as a remark. A general "Can you help me with that?" is small talk (`help`), answered with the open question, not the off-topic reply.
- **Mix that cannot be estimated**: says why in plain words ("I can't estimate several users yet when part of the AI runs from system memory.") and, when the catalog has one, what would make it estimable: a shorter context, a smaller version (or both), or 1 user for a single model (one model for one user is the single-model estimate, not a mix). `providers.js` `mixUnknown` / `mixHelp`.
- **Notes**: a requirement no slot covers ("it has to work offline on a plane") is kept and shown as "Noted, not used in the build yet", instead of being dropped.
- **Facts**: "how many tokens per second?", "what engine?" pick one fact row of the decided steps (from `schema.json` `facts`) and read it out. Unknown values say so ("not measured yet") instead of guessing.
- **Did you mean …?**: when a reading is unsure, the assistant asks instead of ignoring or guessing, shows that step, and accepts "yes" or a name as the answer.
- **Options are not read out by default.** Questions are short ("Which engine should run it?"); the options are on screen. They are read aloud when asked ("list the options"; "what hardware can I pick from?" lists that step), and always for someone who says they cannot see the screen. That preference is a profile that survives "start over" and page reloads (`localStorage`); "I can see the screen again" turns it off.
- **Ask about any option, before or after choosing.** "Tell me about vLLM" works before the engine step is open: options of any step that the utterance names join the "tell me more" and compare questions. Engines and machines carry sourced pros and cons (`catalog.json`), read out in "tell me more" and compared side by side.
- **Suggestions.** A step may declare `recommend` rules in `schema.json` (the first rule an enabled option satisfies wins, with a spoken reason). When the step opens, the assistant says "I'd suggest llama.cpp, because part of the model sits in system RAM …" and the card is tagged SUGGESTED. Rules use the contract's condition format over catalog facts only (an engine's `bestFor` tags, a model's `goodFor` from its card).
- **Three ready-made builds.** When the machine is known and the speaker described what they do (purpose) or asked for a recommendation, the `bundle` step offers three complete builds (model + version) computed by `providers.js`: best quality at a usable speed, fastest, and lightest. Models whose card names the purpose are preferred. Choosing one sets the model and version; the engine step follows with its own suggestion.
- **Stop and go on.** "Stop", "quiet please" cut the voice at once and keep it off (replies are still shown, and the Voice button shows "Voice off"); nothing else is read into those words. "Go on" / "you can talk again" turns the voice back on and says what was missed: the interrupted reply from the start of the sentence it was cut in, or the latest reply given while quiet. Said together with a choice ("go on, the 4-bit one"), the choice gets its own fresh reply instead.
- **Speed at a glance.** Once a model and a machine are known, a speedometer replaces the text readout: per-session tok/s on the needle, total tok/s at the chosen session count on the outer ring, memory in use below; estimates say so. "What can it handle?" opens the capacity map: context across, concurrent sessions up, each cell banded by per-session tok/s (fast / usable / slow / doesn't fit, by pattern and number as well as colour), with the memory limit drawn. Picking a cell sets the context (and the session count where that is one of its options); engine chips compare engines in place.
- **Start from requirements.** "I want a system that can do 512 concurrent sessions of 256K context running Qwen3.8 Flash-Next" fills `concurrency`, `ctx` and the model; with no machine yet, the rail lists every combination from `capacity.js` `solve()` that meets it (units × machine, engine, version, est. speed, power, electricity, list price or "price not public"), cheapest first, or says why nothing in the catalog can. Picking one sets machine, count, RAM, version and engine.
- **Data sheet.** A finished build, or any listed combination, exports a one-page data sheet (A4, Letter or square; SVG or print to PDF): isometric and plan views, a specifications table where every row is marked estimate or sourced, a block diagram with memory drawn to scale, key features, sources and assumptions.
- **History.** Every turn (spoken, typed or clicked) leaves a frame. ‹ Undo / Redo › (also ← / → when nothing else has focus, Ctrl+Z / Ctrl+Shift+Z) step through the frames and put the build, the screen and that turn's reply text back exactly, without asking Jev or speaking again. Taking a new turn from an earlier frame drops the frames after it, like undo in an editor. Spoken "go back" stays a normal turn with a spoken reply.
- **Several GPUs or machines.** The `count` step (offered up to what the machine allows, and reachable from a "+" bay on the figure) draws extra cards in the same machine or identical machines side by side, each with its memory fill; the RTX PRO server has its own drawing.
- **Several models on one machine.** "Also run Qwen 27B for 50 chat users", "add a coding model for my team of 10" or **Add model** (in "Models on this machine", shown with the finished build and whenever there is a mix) add a model to the same machine; its steps open (only engines that run on this machine are offered) while the machine's steps stay shared. "Make that 100 users", "they're coding agents" change the model in view; "switch the second one to vLLM" brings that model into view first; "drop the second model" or the row's remove icon takes it off. Each row shows the model, version, engine, usage profile (a select, once there is a mix), a users stepper (1–1,000, typed or −/+; unstated values are marked "assumed": 1 user, chat) and its speed per user at busy times; selecting a row brings that model's steps into view. Above the rows, the machine's verdict from the load model: fits / swaps / doesn't fit (shape and word), memory as weights | reserved cache | busy cache (solid, hatched, dotted, each named), and the limit (icon and word). Replies say the verdict, each model's tok/s at busy times as estimates, and the limit in words; a mix that cannot be estimated says why ("coding agents need at least 68,418 tokens of context"). The speedometer shows the model in view at busy times (its label names it); the capacity map maps the model in view alone. Undo/redo frames hold every model.
- **Overview.** Once anything is decided, an Overview button at the top of the rail lists one tile per part of the build. Selecting a tile opens its description (with the same facts as the hover captions, estimates marked) and glides the figure to that part; the rest of the bench stays in view, dimmed.
- **Room for panels.** When a panel such as the capacity map opens over the stage, the figure moves and turns (within the angles where every part keeps its drawing order) into the largest free area, and goes back when the panel closes. Below 1700 px wide the map takes the options' place on the right, so the figure keeps the middle.
- **Compare builds side by side.** "Compare with …" on the finished build (action `compare:hw:<id>`) never changes the build: it applies the same click actions to a copy through the pure engine (no turn, no Jev, no voice; history stays where it is; the engine re-picks version and engine as a real switch would) and turns the screen into a comparison view (no route change; the dock stays). Opening it, the options slide off to the right, the speedometer to the left, the voice wash fades down, and the build figure flies into the first column's thumbnail; closing flies everything back (a cross-fade under reduced motion). The capacity map and the Overview close as it opens. The view is one table: a column per build (your build first, outlined and named "Your build"), then an "Add a machine" column listing the other machines; rows are the figures, grouped as Speed (per session, all sessions together), Capacity (most sessions at once, context windows that fit), Memory (used of capacity), Power & cost (rated power, electricity per hour and per month at 8 h and 24 h a day) and Price (list price or "price not public"). Row labels and "est." appear once, in a sticky column at the left; the conditions ("all at 64K context, 1 session") once in the header. Each figure is large with its unit, has a bar scaled across all columns with your build's value as a tick, and a worded difference from your build ("5.3× faster", "−17% cheaper"), never colour alone; unknown stays "unknown". It is a real `<table>` (column and row headers, one row group per section), so a screen reader reads it row by row. The columns scroll sideways: swipe, trackpad, or a vertical mouse wheel (one notch, one build), snapping to a build; Tab reaches the column heads, ←/→ (Home/End) move between builds, Esc or ✕ closes. A short window scales the table down slightly (to 86% at most) so it fits without scrolling up and down; phones show one build and the edge of the next and scroll vertically by touch. A column that needs system RAM offers the sizes. "Switch to this build" commits the actions as one click turn and closes the view.
- **Electricity price by location.** Running costs use the household (residential) price per kWh from `electricity.json`: EIA (US average and states), Eurostat (EU and neighbours, incl. taxes, in €) and the Ofgem price cap (Great Britain), each with its source and period. The region comes from the browser's time zone (`Intl.DateTimeFormat().resolvedOptions().timeZone`), with the language's region only breaking ties; no geo-IP service is called (it would send the visitor's address to a third party, and a local demo has none to look up). A zone covering several US states uses the US average; a zone without a sourced price shows "unknown, enter your price". The visitor can pick a region or type a price and currency (kept in `localStorage`).
- **Controls.** Tools are a compact icon toolbar (each with a name and a tooltip; toggles show their state with an icon change, not colour alone): voice, push to talk, undo/redo, simpler/more detail, that's wrong, start over, hide controls, light/dark theme (follows the system until chosen), diagnostics. Step actions (remove, close, overview, back) sit as icons beside the step heading. "Hide controls" folds the dock to the talk button and a way back (remembered across reloads). The voice wash below the figure is a muted teal-to-indigo band whose colour and brightness rise with the mic and the voice.
- **Loop breaker.** `state.stalled` counts turns in a row that changed nothing (no decision, no view, no fact, list, explanation or small-talk answer; "say that again" neither counts nor resets). From `conversation.stall.rephrase` (2) on, the miss is said differently and the question becomes the needs tiles with other words; from `restart` (4) on, the needs step also offers a worded **Start over** chip. The open question never repeats word for word for minutes.

### Newcomer path

Recorded case: someone new to AI said "Hello?", "Find me something", "What is the best AI for a housewife to use?", "No. The best AI." for four minutes, and every reply was "What would you like to run? You can say: the new Qwen model." Jev had read the request for a suggestion (`advice`, 0.97) and her literacy as a newcomer (0.13); nothing used them. The newcomer path asks about her life first and the machine second, and names one pick.

```mermaid
flowchart LR
  start[Newcomer, a request for a suggestion, or stuck] --> needs["What do you want help with? (needs tiles)"]
  needs --> device["What do you use? (device tiles)"]
  device -->|laptop, Mac, gaming PC| pick["My pick for your laptop: one model + version, why from its card (est.)"]
  device -->|phone, not sure| honest[Honest line + I have a Windows laptop / I have a Mac chips]
  honest --> pick
  pick --> rest[Engine, context, usage in plain words]
```

- **When it opens** (`schema.json` `conditions.needsPath`): no model family yet, the speaker is not an expert (smoothed literacy below `conversation.newcomer.expertFrom`, 1.5), and they asked for a suggestion (`advice`), or read as a newcomer (literacy below `conversation.newcomer.literacyBelow`, 0.75; a "Hello?" with no technical words gets there), or the conversation is stuck. Someone who talks about inference engines never gets the needs tiles. The family step stays on screen below as "Or pick a family of models" at detail 2 and up, and is hidden at detail 1. On the family step, **Not sure? Help me choose** opens the path by click.
- **Needs** (`needs`, priority 3): six tiles from `catalog.json` `needs`: writing & emails, everyday questions, documents & photos, homework & learning, coding, private notes. Each maps to an existing purpose (option `effect`; homework has none) and to model-card tags (`goodFor`: chat, multilingual, documents, vision, reasoning, coding) for the pick. Its acknowledgement covers the purpose it sets (a side effect of an acknowledged answer is not said again).
- **Device** (`device`, priority 2): phone, Windows laptop, Mac, gaming PC, not sure (`catalog.json` `devices`). A device sets a machine through its `effect`: Windows laptop → a typical 16 GB laptop with integrated graphics (`winlaptop16`, every figure an `[assumption]`), Mac → MacBook Air M5 16 GB (`mbair5`, Apple spec page), gaming PC → RTX 5080 desktop with 32 GB RAM `[assumption]`. The reply acknowledges only the device ("Okay: a Windows laptop."); the assumption and "you can change that later" are an on-screen note (option `screenNote`), not spoken. Phone and not sure set no machine: the step stays open (`openUntil`: a machine exists), says honestly (option `note`, spoken) that a ready-made assistant app is simplest on a phone, and offers **I have a Windows laptop** / **I have a Mac**.
- **The pick**: the `bundle` step's `recommend` rules choose one of the three builds: a model whose card names the purpose, else one sharing a card tag with the need, else the best-quality build that runs at a usable speed. With a need answered, the rail shows only that build ("My pick for your laptop", tagged SUGGESTED, best quality / fastest / lightest, how fast it answers, memory est.) and a "+2" tile for the others. At detail 1 the reply is two short sentences: "For emails on your laptop, I'd pick Qwen 3.5 9B: it handles many languages, and it fits your laptop's memory (estimate). Tap it to use it." The reason names only card traits that match the need, in plain words (phrasebook `trait.<need>.<tag>`: writing → "writes well", "handles many languages"; photos → "can read photos"; providers.js puts the matching tags on each build as `traits`), else "a good all-rounder that fits"; a model partly in system RAM "fits on your desktop, partly in slower system memory". The on-screen "Why:" line uses the same words. At detail 2 and up the fuller text stays (the model card's own words, version, GB).
- **Honest scope, once** (`conversation.once`): when the purpose is general chat and the speaker is a newcomer or on the needs path: "If you just want to chat, a ready-made assistant app is the simplest; I help you run AI on your own computer, which keeps it private." No vendor names or prices. `state.told` keeps it to once per conversation (start over clears it).
- **Plain words at detail 1** (literacy below 0.5): phrases carry `minDetail` / `maxDetail` variants. No "run", "model", "quantization", "tokens per second", "build", "4-bit GGUF" or "model card" where a plain word works: "Which kind of AI would you like?", "an AI that works on your own computer", "how fast it answers" (the estimated speed as quick / steady / slow against `assumptions.fastTps` and `minUsableTps`), "Which app should it use on your laptop?". Examples are needs ("Try: help me write emails"), never "You can say: the new Qwen model". "Still open: the context length …" is left out.
- **Tiles are evidence too**: choosing a needs or device tile counts as everyday vocabulary (slot `literacy: 0`, smoothed like Jev's score), so someone who only clicks reaches the plain wording by the time the pick is named.
- **Speed words agree with the memory verdict**: a version partly in system RAM has its own pace words (`paceKey` `fast_offload`, …): "It fits, with part of it in slower system memory. … Even so, it should still answer quickly, as an estimate." never "it will be slower … it should answer quickly".
- **Regression cases**: her turns are review labels (`sessions/review-labels.jsonl`) with `expected.asks: "needs"`: the evaluator checks the first question on screen as well as the values. `asks` may list several acceptable questions, and `addressed: true` fails a turn that is ignored.

## 5. Scale: many options, bounded requests

Jev limits: 64k tokens per request, 32k per question, 255 options per choice. The current schema produces about 3–4.5k tokens per request.

- **Candidates**: a slot with more options than `budget.maxOptionsPerQuestion` sends only the options whose label or description shares words with the utterance, plus its current value and highlight.
- **Routing**: when a request would exceed `budget.requestTokens`, a first pass asks one yes/no per slot ("does the speaker say anything about the hardware?"); the second pass asks only those slots plus the one on screen. The app shows the request size and routed slots per turn.
- **Lean questions**: only static or relevant slots are asked; navigation questions only list what is on screen or decided.

## 6. Recording, correcting, replaying

```mermaid
sequenceDiagram
  participant You
  participant App
  participant Log as sessions/*.jsonl
  participant Eval as npm run demo:voice:eval
  You->>App: speak, type or click
  App->>Log: turn: raw + cleaned text, Jev answers, actions, state before/after, reply
  You->>App: "That's wrong" (button or voice)
  App->>App: restore the state before that turn
  You->>App: show what should have happened (voice or clicks)
  App->>Log: correction: expected state (+ note)
  Eval->>Log: replay every spoken/typed turn through hearing + engine + Jev
  Eval-->>You: PASS/FAIL per turn, mismatches by field
```

- One file per conversation: a new file on page load and after every "start over". Text only (no audio), in `demo/voice-builder/sessions/` (gitignored); ignored utterances (echo, not addressed) are recorded too.
- **Expected outcome** = your correction if you flagged it (or a review label), otherwise what the UI did.
- `npm run demo:voice:eval` replays each turn from its recorded "before" state. Answers to slots that did not exist when an accepted turn was recorded are reported as `new`, not as failures. `--session <id>`, `--corrected-only`, `--replies` (print the new spoken reply), `--evals <dir>` (or `VOICE_EVALS_DIR`): also read `<dir>/sessions`, a private, separately versioned copy of the recordings and review labels (`sessions/review-labels.jsonl`); recordings hold real people's words, so they never go into this public repo.

How to use the loop: talk to the demo, press **That's wrong** whenever it misreads you, show the right result, save. Run the evaluator; fix the **data** (descriptions, conditions, phrases, dictionary) or add a **generic rule**, never a phrase; rerun until corrected turns pass without breaking accepted ones.

## 7. Mapping to the product

| Demo                         | Product                                                                 |
| ---------------------------- | ----------------------------------------------------------------------- |
| Slot                         | Contract component kind or selection setting                            |
| `relevant` / `required`      | Dependency graph activation and required kinds (same expression format) |
| `facts`                      | Spec sheet rows with provenance (CONCEPT.md §12)                        |
| Fit status                   | Evaluator result on a `ResourceEstimate` (pass / fail / unknown)        |
| Recorded turns + corrections | A regression set for the decision layer                                 |

## 8. Known limits

- Domain coverage is the demo's: four Qwen models, two machines, llama.cpp recipes.
- Replies are templates, not generated text: off-topic chat gets a polite deflection, not a conversation.
- Thresholds (`THRESHOLDS` in `engine.js`, `conversation.confidentlyAddressed`) are hand-set; the replay loop is the way to tune them.
- "Compare the versions" with another step on screen can still pick the wrong kind of option.
- Echo removal depends on the browser's echo cancellation and timing; headphones or push-to-talk avoid it.
