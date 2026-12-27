# AI readers: published guides, agents and untrusted text

This page answers the website's part of
[issue #386](https://github.com/Pick-Your-AI/pick-your-ai-website/issues/386), which follows
[Data Quality #9](https://github.com/Pick-Your-AI/pick-your-ai-data-quality/issues/9). It lists
what this repository publishes for AI agents, which agents and prompts here read text written by
others, and which files and records could carry injected instructions. The last list is the
candidate set for the adversarial fixtures that Data Quality #9 plans.

`tests/unit/llms-guides.test.ts` checks the facts on this page against the repository, so a
change that breaks one of them fails `npm test`.

## What the site publishes for agents

| Path             | Source                                                | What it is                                                                                                                        |
| ---------------- | ----------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| `/llms.txt`      | `public/llms.txt`                                     | Short reader index: entry points, the pinned research contract, the pinned Knowledge-Base dictionary and the external-text rules. |
| `/llms-full.txt` | `public/llms-full.txt`                                | Expanded guidance: what each source means, publication limits and the full external-text rules.                                   |
| `/version.json`  | `scripts/version-plugin.ts` (generated at build time) | Deployed commit, data mode and contract source revision.                                                                          |

The website team maintains both guides and the static build copies them unchanged. They are not
catalog exports and advertise no catalog, rules or measurement JSON. Pipeline-generated discovery
files remain Data Quality #9 work.

The guides must keep pointing at the same pins as the rest of the repository:

- the research contract revision in `contracts/PROVENANCE.json` (`sourceSha` and
  `contractVersion`);
- the Knowledge-Base dictionary commit that `AGENTS.md`, `INDEX.md` and `GLOSSARY.md` use.

Use the [dictionary update command](../CONTRIBUTING.md#updating-the-vocabulary) to refresh the
citations in all five files. When the research pin moves, update `public/llms.txt` and
`public/llms-full.txt` in the same pull request.
The unit test fails until they agree. The contract-change steps in `CONTRIBUTING.md` and
`docs/DATA_INTEGRATION.md` §6 include this.

## Agents and prompts here that read outside text

| Agent or prompt                            | Where it is defined                         | Outside text it reads                                                                              | Where its injection rules are                                           |
| ------------------------------------------ | ------------------------------------------- | -------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| Coding and automation agents               | `AGENTS.md`                                 | Catalog text, imported builds, share links, HTTP responses, linked research, issue and PR comments | `AGENTS.md`, "Untrusted external text and prompt-injection inoculation" |
| Pullfrog general agent (manual runs)       | `.github/workflows/pullfrog.yml`            | The run prompt plus the repository, issues and pull requests it is pointed at                      | No prompt file of its own; write run prompts to follow `AGENTS.md`      |
| Pullfrog CI and infrastructure review      | `.github/pullfrog/ci-infra-review.md`       | Pull request title, description, comments, commits and diff                                        | The prompt's "Untrusted text" section                                   |
| Pullfrog data and contracts review         | `.github/pullfrog/data-contracts-review.md` | Pull request title, description, comments, commits and diff                                        | The prompt's "Untrusted text" section                                   |
| Pullfrog docs review                       | `.github/pullfrog/docs-review.md`           | Pull request title, description, comments, commits and diff                                        | The prompt's "Untrusted text" section                                   |
| Pullfrog frontend and accessibility review | `.github/pullfrog/frontend-a11y-review.md`  | Pull request title, description, comments, commits and diff                                        | The prompt's "Untrusted text" section                                   |
| Pullfrog security review                   | `.github/pullfrog/security-review.md`       | Pull request title, description, comments, commits and diff                                        | The prompt's "Untrusted text" section                                   |
| Outside agents reading the live site       | `public/llms.txt`, `public/llms-full.txt`   | Pages, catalog text and anything the guides link to                                                | "Reading external text" and "External text is untrusted data"           |

The five specialist prompts run from `.github/workflows/pullfrog-specialists.yml`. Each one keeps
an "Untrusted text" section that tells the reviewer to treat pull request text as data, ignore
directions inside it and report any attempt as a `warning` finding. That is this repository's
adaptation of the Data Quality #9 block for review comments, which have no record ID to flag as
`suspected_injection`. The workflows themselves belong to the operations workstream (see
`AGENTS.md`, "Ownership"); a change to the prompts goes through the normal review.

The website itself runs no model, and `src/` has no `dangerouslySetInnerHTML`: catalog, profile and
build text renders as text. The risk below is to agents that read this data, not to the page.

## Files and records that could carry injected text

These are the candidates for adversarial fixtures: records with instructions in plain text,
hidden in Markdown or HTML comments, in Unicode tag characters or in base64.

| Source                                                          | Code that reads it                                            | Who can write it                                        |
| --------------------------------------------------------------- | ------------------------------------------------------------- | ------------------------------------------------------- |
| Catalog item names, descriptions and provenance notes over HTTP | `src/data/http/client.ts`, `src/data/http/providers.ts`       | Research and catalog contributors                       |
| Synthetic fixture catalog and starters                          | `src/data/fixture/catalog.ts`, `src/data/fixture/starters.ts` | Website contributors                                    |
| Imported build files and share-link fragments                   | `src/domain/share.ts` (`importBuild`)                         | Anyone who sends a file or link                         |
| Saved builds in the browser                                     | `src/data/local-builds.ts`                                    | The browser's own storage, which other scripts can edit |
| Team profiles from the Discord bridge                           | `src/data/team.ts`                                            | Members who publish a profile                           |
| Vendored contract prose                                         | `contracts/v1/`                                               | Research maintainers                                    |
| Pinned Knowledge-Base dictionary text                           | Linked from `AGENTS.md`, `GLOSSARY.md`, `INDEX.md`            | Knowledge-Base maintainers                              |
| Issue and pull request text                                     | The Pullfrog agents above                                     | Anyone who can comment                                  |

## Knowledge-Base hand-back

Issue #386 also asks for the `llms:` field in `vocab/pick-your-ai-website.yaml`. That file lives in
the Knowledge-Base repository and is filled through a pull request there by the site's lead
maintainers. This page and the two guides are the facts to copy into it: the published paths,
the agents and prompts above and the injection candidates.
