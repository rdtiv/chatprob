# Evals

Lab 7 of 7. Open it at `/?mode=evals`. Older links that say `eval` or `evaluations` open the same lab.

One impressive reply tells you almost nothing about how a model holds up across real inputs. An eval gives a fixed set of test cases and a repeatable grader to several models at once, so you can compare accuracy, speed and cost side by side instead of guessing from a single chat turn.

**The catch: One reply ≠ a reliable model.** A model can pass two cases and break on the third, and a rubric only catches what you actually wrote down to check.

## Try it

1. Pick **Clean JSON from messy dock notes**. Read the prompt, the three short test cases, and the deterministic checks listed below them.
2. Notice the eight models selected by default across Anthropic (Opus, Sonnet, Haiku), OpenAI, xAI Grok, Google Gemini (Hydrogen and Neon), and an open-weights Qwen model. Use the presets (**All 8**, **Anthropic 3**, **Provider spread**) or click individual model pills to narrow the set.
3. Press **Run the eval**. Every model runs the same three test cases through the Vercel AI Gateway, and each cell fills in on the scorecard as it finishes.
4. Click any cell in the scorecard to inspect the raw reply alongside every check that passed or failed. Sort the table by **Score**, **Fastest**, or **Cheapest** to see the tradeoff between accuracy, latency and spend.
5. Open **See the exact request** to inspect the prompt, cases, model IDs and grader mode our server ran.
6. Try **Now change something** to compare a looser prompt, a stricter check, or a different judge model on the rubric scenario.

## Four ways to grade a model

| Example | Grader kind | What it teaches |
| --- | --- | --- |
| Clean JSON from messy dock notes | Code checks | Exact format, required keys, and field values checked by code. |
| Follow the refund policy | Rule checks | Hard boundaries: caps, refusals, and required phrases on tricky cases. |
| Stick to the provided facts | Grounding checks | Catching invented numbers and claims that never appeared in the source note. |
| Judge a customer reply | Model judge | When a rubric needs a judge model, and why changing the judge can change the score. |

Code checks are fast, free, and repeatable. A judge model is flexible enough to grade tone and clarity, but it adds latency, cost, and its own bias.

## The eight models

All eight models run through the Vercel AI Gateway on the server (`lib/evalsCatalog.js`):

- `anthropic/claude-opus-5.5` — Anthropic Opus
- `anthropic/claude-sonnet-5.5` — Anthropic Sonnet
- `anthropic/claude-haiku-5.5` — Anthropic Haiku
- `openai/gpt-6.2-sol` — OpenAI GPT
- `spacexai/grok-4.7` — xAI Grok
- `google/gemini-4-hydrogen` — Google Gemini
- `google/gemini-4-neon` — Google Gemini Neon
- `alibaba/qwen4-35b-a3b` — Qwen (open weights)

## For maintainers

- **Route.** `POST /api/evals` streams one NDJSON event per line: `meta`, `cell` (as each model/case pair finishes and is graded), and `done` (final totals and ranked summaries).
- **What the page sends.** Only IDs: `scenarioId`, `modelIds`, `variantId` and `judgeModelId`. Custom prompts, cases or rubrics are refused with status `400` so the route cannot be used as an open proxy.
- **Gateway auth.** Uses the Vercel AI SDK (`ai`) and `@ai-sdk/gateway` with `AI_GATEWAY_API_KEY`, or Vercel OIDC (`VERCEL_OIDC_TOKEN`) on Vercel. Every call passes `zeroDataRetention: true`.
- **Logic.** `lib/evalsCatalog.js` holds the verified model list, presets and pricing; `lib/evalsScenarios.js` holds the four scenarios, prompt variants, deterministic graders and judge rubric parser; `lib/evalsRun.js` orchestrates bounded-concurrency runs; `lib/evalsSession.js` holds client reducer state and NDJSON parsing.
- **Screen and styles.** `components/EvalsWorkbench.js` and `styles/evals.css`.
- **Tests.** `lib/evalsScenarios.test.js`, `lib/evalsRun.test.js` and `lib/evalsSession.test.js`.
