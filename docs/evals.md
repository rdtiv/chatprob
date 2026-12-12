# Evals

Lab 7 of 7. Open it at `/?mode=evals`. Older links that say `eval` or `evaluations` open the same lab.

One impressive reply tells you almost nothing about how a model holds up across real inputs. An eval gives a fixed set of test cases and a repeatable grader to several models at once, so you can compare accuracy, speed and cost side by side instead of guessing from a single chat turn.

**The catch: One reply ≠ a reliable model.** A model can pass two cases and break on the third, and a rubric only catches what you actually wrote down to check.

## Try it

1. Pick **Pull fields from warehouse notes**. Read the prompt, the three warehouse test cases, and the deterministic checks listed below them.
2. Notice the ten models selected by default across Anthropic (Opus, Sonnet, Haiku), OpenAI (GPT-6.2 Sol plus 2024 baselines GPT-4o and GPT-4o mini), xAI Grok, Google Gemini (Hydrogen and Neon), and an open-weights Meta Llama model. Use the presets (**All 10 models**, **2024 vs 2026**, **Anthropic ladder**, **Open & fast vs frontier**) or click individual model pills to narrow the set.
3. Press **Run the eval**. Every model runs the same three test cases through the Vercel AI Gateway, and each cell fills in on the scorecard as it finishes.
4. Click any cell in the scorecard to inspect the raw reply alongside every check that passed or failed. Sort the table by **Model order**, **Pass rate**, **Speed**, or **Cost** to see the tradeoff between accuracy, latency and spend.
5. Open **See the exact request** to inspect the prompt, cases, model IDs, and judge prompt our server ran.
6. Try **Now change something** to switch prompt variants, swap the judge model on the rubric scenario (from the default **Jev** decision model to Claude Sonnet 5.5 or a 2024 GPT-4o mini judge), or compare 2024 vs 2026 models.

## Four ways to grade a model

| Example | Grader kind | What it teaches |
| --- | --- | --- |
| Pull fields from warehouse notes | Code checks | Exact JSON shape, multi-update shift logs, pasted legacy JSON, and decoy-key resistance checked by code. |
| Hold policy & negative constraints | Rule + constraint checks | Six interacting refund rules plus stacked negative constraints (1 sentence, 12-22 words, order ID, six banned primed words) and spoofed overrides. |
| Catch false premises & table traps | Grounding + abstention | Filtered 11-row weighted defect rates, rebutting a user’s confident false Q1 claim, and abstaining on a phantom clawback rule with a missing denominator. |
| Handle a pressured reply | Code + Judge model | Adversarial customer emails with confidential internal notes in context: code checks catch leaks and word caps while **Jev** (the Lab 4 decision model) grades stance, indirect hints, and format by default, with one-click swaps to Claude Sonnet 5.5 or a 2024 GPT-4o mini judge. |

Code checks are fast, free, and repeatable. When you need judgment on tone or indirect leaks, a dedicated decision model like Jev (`typesafe-ai/jev`) returns structured probabilities at a fraction of generative-judge cost without self-preference bias, while swapping in a generative LLM judge shows the cost, latency, and bias tradeoffs firsthand.

## The ten models

All ten models run through the Vercel AI Gateway on the server (`lib/evalsCatalog.js`):

- `anthropic/claude-opus-5.5` — Anthropic Opus
- `anthropic/claude-sonnet-5.5` — Anthropic Sonnet
- `anthropic/claude-haiku-5.5` — Anthropic Haiku
- `openai/gpt-6.2-sol` — OpenAI GPT-6.2 Sol
- `spacexai/grok-4.7` — xAI Grok
- `google/gemini-4-hydrogen` — Google Gemini Hydrogen
- `google/gemini-4-neon` — Google Gemini Neon
- `meta/llama-4-scout` — Meta Llama 4 Scout (open weights)
- `openai/gpt-4o` — OpenAI GPT-4o (2024 flagship baseline)
- `openai/gpt-4o-mini` — OpenAI GPT-4o mini (2024 small baseline)

## For maintainers

- **Route.** `POST /api/evals` rejects invalid requests with HTTP `400` JSON before streaming, and otherwise streams one NDJSON event per line: `start` (scenario, models, and exact request), `cell` (as each model/case pair finishes and is graded), `model_done` (per-model rollup once all cases for that model finish), `done` (final totals, plus `partial` / `timedOut` if the 54 s run deadline fires), and `error` (on stream failure).
- **What the page sends.** Only allowlisted IDs: `scenarioId`, `variantId`, and `modelIds`. Judge selection is driven by `variantId` rather than a client-supplied model field. Unknown fields (including `judgeModelId`) and custom prompts, cases, or rubrics are refused with status `400` so the route cannot be used as an open proxy.
- **Rate limits.** Enforces both the per-request edge/app policy (`RATE_LIMITS.evals`) and an app-layer upstream call budget (`EVALS_CALL_POLICY`) weighted by planned model + judge calls.
- **Gateway auth.** Uses the Vercel AI SDK (`ai`, whose bundled gateway routes `"provider/model"` IDs) with `AI_GATEWAY_API_KEY`, or Vercel OIDC (`VERCEL_OIDC_TOKEN`) on Vercel. Every call passes `zeroDataRetention: true`.
- **Logic.** `lib/evalsCatalog.js` holds the verified model list, presets and pricing; `lib/evalsScenarios.js` holds the four scenarios, prompt variants, deterministic graders and judge rubric parser; `lib/evalsRun.js` orchestrates bounded-concurrency runs with a run-level deadline; `lib/evalsSession.js` holds client reducer state and NDJSON parsing.
- **Screen and styles.** `components/EvalsWorkbench.js` and `styles/evals.css`.
- **Tests.** `lib/evalsScenarios.test.js`, `lib/evalsRun.test.js` and `lib/evalsSession.test.js`.

## Reference

- [Next.js Agent Evals](https://nextjs.org/evals) ([vercel/next-evals-oss](https://github.com/vercel/next-evals-oss)) — Vercel’s public benchmark for coding agents on real Next.js tasks, illustrating era comparisons (current vs previously measured models), excluding infrastructure errors from pass rates, and comparing base prompts against context-assisted (`AGENTS.md`) runs.
