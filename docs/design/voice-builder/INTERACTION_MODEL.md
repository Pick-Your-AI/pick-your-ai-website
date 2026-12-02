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

| Field                            | Meaning                                                                                                                                                                                 |
| -------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `relevant(c)`                    | Part of the build right now (RAM only for a desktop; ways out only when the model does not fit)                                                                                         |
| `required(c)`                    | An open question while relevant and unset                                                                                                                                               |
| `static`                         | Options do not depend on other answers, so it can be answered in any order and waits until relevant ("I'll call it from my code" before a model is chosen)                              |
| `options(c)`                     | Choices with a screen label, a spoken form and a description for Jev; may be `disabled` (with the reason said aloud), `transient` with an `effect` ("a different model" sets the model) |
| `aliases`, `unsupported`         | Extra ways to answer ("the newest one") and out-of-scope answers with an honest reply                                                                                                   |
| `render`, `pill`, `facts`, `say` | How the slot appears on the right, on the left, in "tell me more" and comparisons, and aloud                                                                                            |

Adding a model or machine is a `catalog.json` edit; adding a decision is a `schema.json` entry plus phrases; changing wording is a `phrasebook.json` edit. The engine does not change.

### Slots (`schema.json`)

- **Open questions** = relevant, required, unset slots, in schema order.
- **Screen planner**: shows the view state first (inspect / compare / revisit), then as many open questions as fit; heights come from `metrics.js`. Nothing about the order of screens is hard-coded.
- **Invalidation**: after every change, values that stopped being valid are dropped (switching to a Mac drops nothing it does not have to; RAM waits in case you switch back).
- **Jev questions** are generated each turn: one per slot (from its options' descriptions) plus navigation intents (speech act, undo, reset, "that's wrong", repeat, more/less detail, revisit, remove, tell me more, compare first/last) and the literacy score. About 20–30 questions per call; measured round trip 100–200 ms.
- **Narration** is built from what changed, the consequence (fits / does not fit / spills to RAM) and the next open question, using the slots' spoken forms. Every word comes from data or templates; nothing is generated.

### Templates (`phrasebook.json`, `template.js`)

- `{path}` inserts a value; `{path|format}` formats it (`gb`, `month`, `list`, `list:or`, `where:field`, `map:phrase`, `phrase:prefix`); `{@key}` inserts another phrase, so phrases combine.
- `{fit|phrase:status.fit}` picks the phrase `status.fit.<value>`, which is how data values choose words without code.
- A phrase may have several variants, optionally per detail level. Variants are picked with a seeded random generator (seed = conversation id + turn): the wording varies, a replay with the same seed says the same words, and the same variant is not used twice in a row. Decisions are never random.

## 2. Hearing (before Jev)

Jev sees only the latest utterance, plus what is on screen and already decided. Giving it earlier turns made it re-apply old answers.

## 4. Conversation

- **Say everything at once.** Every static slot is asked every turn, so "I've got a 5090 desktop with 64 GB, I want the Qwen coder in full precision with 128K context, for coding" fills six steps in one turn. Preferences (`precision`, `purpose`) are slots too; the version is derived from the precision preference once the model and machine are known. After two or more facts the reply says what is still open ("Still open: the context length and how you'll use it").
- **Small talk** (`schema.json` `conversation.social`): greetings, thanks, "what can you do?" get a templated reply, then the open question.
- **Explanations**: "what is quantization?" picks a glossary entry from `dictionary.json`; plain or technical by the detail level.
- **Leeway**: off-topic remarks aimed at the assistant get a friendly reply without steering; from the second one in a row (`conversation.leeway`), the reply steers back with the open question.
- **Notes**: a requirement no slot covers ("it has to work offline on a plane") is kept and shown as "Noted, not used in the build yet", instead of being dropped.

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
- `npm run demo:voice:eval` replays each turn from its recorded "before" state. Answers to slots that did not exist when an accepted turn was recorded are reported as `new`, not as failures. `--session <id>`, `--corrected-only`, `--replies` (print the new spoken reply).

How to use the loop: talk to the demo, press **That's wrong** whenever it misreads you, show the right result, save. Run the evaluator; fix the **data** (descriptions, conditions, phrases, dictionary) or add a **generic rule**, never a phrase; rerun until corrected turns pass without breaking accepted ones.

## 7. Mapping to the product

| Demo                         | Product                                                          |
| ---------------------------- | ---------------------------------------------------------------- |
| Slot                         | Contract component kind or selection setting                     |
| `relevant` / `required`      | Dependency graph activation and required kinds (same expression format) |
| `facts`                      | Spec sheet rows with provenance (CONCEPT.md §12)                 |
| Fit status                   | Evaluator result on a `ResourceEstimate` (pass / fail / unknown) |
| Recorded turns + corrections | A regression set for the decision layer                          |

## 8. Known limits

- Domain coverage is the demo's: four Qwen models, two machines, llama.cpp recipes.
- Replies are templates, not generated text: off-topic chat gets a polite deflection, not a conversation.
- Thresholds (`THRESHOLDS` in `engine.js`, `conversation.confidentlyAddressed`) are hand-set; the replay loop is the way to tune them.
- "Compare the versions" with another step on screen can still pick the wrong kind of option.
- Echo removal depends on the browser's echo cancellation and timing; headphones or push-to-talk avoid it.
