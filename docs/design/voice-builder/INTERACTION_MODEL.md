# Voice builder: interaction model and improvement loop

Status: working model behind `demo/voice-builder` (local demo). Companion to [CONCEPT.md](CONCEPT.md) and [DATA_SOURCES.md](DATA_SOURCES.md).

The goal is to stop hard-coding phrases and screens. The demo is split into a **domain schema** (what can be decided), a **generic engine** (how talk and clicks change decisions and the screen), and a **recording + replay loop** that turns real mistakes into measurable cases.

## 1. The abstraction

```mermaid
flowchart LR
  said[Utterance or click] --> q[Jev questions generated from the schema]
  q --> a[Typed answers + probabilities]
  a --> r[Resolution rules]
  r --> act[Actions]
  act --> s[State: decided values + view state]
  s --> plan[Screen planner]
  s --> say[Narration]
  plan --> ui[Left: decided · Right: open]
  say --> tts[ElevenLabs voice]
```

**Slots** (`slots.js`). Every decision is a slot: model family, hosting, model, hardware, RAM, keep-memory-free, way out, version (quantization), context, usage. A slot declares:

| Field                            | Meaning                                                                                                                                                                                 |
| -------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `relevant(c)`                    | Part of the build right now (RAM only for a desktop; ways out only when the model does not fit)                                                                                         |
| `required(c)`                    | An open question while relevant and unset                                                                                                                                               |
| `static`                         | Options do not depend on other answers, so it can be answered in any order and waits until relevant ("I'll call it from my code" before a model is chosen)                              |
| `options(c)`                     | Choices with a screen label, a spoken form and a description for Jev; may be `disabled` (with the reason said aloud), `transient` with an `effect` ("a different model" sets the model) |
| `aliases`, `unsupported`         | Extra ways to answer ("the newest one") and out-of-scope answers with an honest reply                                                                                                   |
| `render`, `pill`, `facts`, `say` | How the slot appears on the right, on the left, in "tell me more" and comparisons, and aloud                                                                                            |

**State** = decided values + view state (`focus` for "show me X again", `inspect` for "tell me more", `compare`) + undo history + smoothed literacy.

**Generic engine** (`engine.js`, no DOM, shared by the browser and the evaluator):

- **Open questions** = relevant, required, unset slots, in schema order.
- **Screen planner**: shows the view state first (inspect / compare / revisit), then as many open questions as fit; heights come from `metrics.js`. Nothing about the order of screens is hard-coded.
- **Invalidation**: after every change, values that stopped being valid are dropped (switching to a Mac drops nothing it does not have to; RAM waits in case you switch back).
- **Jev questions** are generated each turn: one per slot (from its options' descriptions) plus navigation intents (speech act, undo, reset, "that's wrong", repeat, more/less detail, revisit, remove, tell me more, compare first/last) and the literacy score. About 20–30 questions per call; measured round trip 100–200 ms.
- **Narration** is built from what changed, the consequence (fits / does not fit / spills to RAM) and the next open question, using the slots' spoken forms. Every word comes from data or templates; nothing is generated.

## 2. Resolution rules (learned from failures, kept generic)

Each rule came from a turn that went wrong in testing. None of them names a phrase.

| #   | Rule                                                                                                                                                         | Failure that produced it                                                                   |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------ |
| 0   | The **speech act** (decide / ask / compare / navigate) gates navigation: inspect only when asking, compare only when comparing, revisit only when navigating | "I have an RTX 5090" was read as "tell me about the RTX 5090" and the hardware was not set |
| 1   | Comparing outranks inspecting one option or revisiting a step                                                                                                | "Compare the 4-bit and the 8-bit" opened one card                                          |
| 2   | Inspect vs revisit on the same step: keep the more probable                                                                                                  | "Show me the models again" opened one model                                                |
| 3   | Asking about or comparing an option is not choosing it                                                                                                       | "Tell me more about the 4-bit one" chose it                                                |
| 4   | Revisiting a step while naming the new value is just choosing it                                                                                             | "Let me change the hardware to the Mac"                                                    |
| 5   | Prefer the non-destructive reading: no "remove" when the same turn navigates or sets that step                                                               | "Compare …" removed the chosen version                                                     |
| 6   | A general "more detail" yields to a question about one option                                                                                                | "Tell me more about X" raised the detail level                                             |
| 7   | An option's side effect never overrides an explicit answer in the same turn                                                                                  | "The 35B one then" + "a different model" switched to the Coder model                       |
| 8   | Steps that depend on other answers can only be set once they apply; static steps can be answered early                                                       | Answers to questions not yet on screen were lost or misapplied                             |
| 9   | Revisit / inspect / compare views close when the build changes                                                                                               | The model list stayed open after choosing new hardware                                     |
| 10  | Compare targets come from two relative questions (first- and last-named option), with the open or decided option as the fallback for "compare it with …"     | Independent yes/no per option was unreliable                                               |
| 11  | Echo = long runs of the assistant's own words (trigrams), not shared words                                                                                   | "I have an RTX 5090…" was dropped as echo because the question had said "RTX 5090"         |

Jev sees only the latest utterance, plus what is on screen and already decided. Giving it earlier turns made it re-apply old answers.

## 3. Recording, correcting, replaying

```mermaid
sequenceDiagram
  participant You
  participant App
  participant Log as sessions/*.jsonl
  participant Eval as npm run demo:voice:eval
  You->>App: speak, type or click
  App->>Log: turn: said, Jev answers, actions, state before/after, reply
  You->>App: "That's wrong" (button or voice)
  App->>App: restore the state before that turn
  You->>App: show what should have happened (voice or clicks)
  App->>Log: correction: expected state (+ note)
  Eval->>Log: replay every spoken/typed turn through the current engine + Jev
  Eval-->>You: PASS/FAIL per turn, mismatches by field
```

- Recordings are text only (no audio), in `demo/voice-builder/sessions/` (gitignored).
- **Expected outcome** of a turn = your correction if you flagged it, otherwise what the UI did (you let it stand).
- `npm run demo:voice:eval` replays each turn from its recorded "before" state with the current `slots.js` / `engine.js` and the current Jev, then compares decided values and the view state. `--session <id>` limits it to one session; `--corrected-only` to flagged turns.

How to use the loop: talk to the demo, press **That's wrong** whenever it misreads you, show the right result, save. Run the evaluator; group the failures by field; fix the **schema** (descriptions, relevance, options) or add a **generic rule**, never a phrase; rerun until the corrected turns pass without breaking accepted ones.

## 4. Mapping to the product

| Demo                         | Product                                                          |
| ---------------------------- | ---------------------------------------------------------------- |
| Slot                         | Contract component kind or selection setting                     |
| `relevant` / `required`      | Dependency graph activation and required kinds                   |
| `facts`                      | Spec sheet rows with provenance (CONCEPT.md §12)                 |
| Fit status                   | Evaluator result on a `ResourceEstimate` (pass / fail / unknown) |
| Recorded turns + corrections | A regression set for the decision layer                          |

## 5. Known limits

- Domain coverage is the demo's: four Qwen models, two machines, llama.cpp recipes.
- Thresholds (`THRESHOLDS` in `engine.js`) are hand-set; the replay loop is the way to tune them.
- Partial transcripts may apply very confident answers early; the final turn records them together.
- Echo handling relies on the browser's echo cancellation plus the trigram check; headphones avoid the issue.
