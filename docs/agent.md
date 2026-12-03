# Agent Tab — Multi-Step Tool Loop

The Agent tab is ChatProb's fourth interactive lab alongside **Generate**, **Evaluate**, and **Analyze**. It teaches what makes an AI agent different from a single chat completion: a **while loop** owned by the server.

## What it teaches

1. **The model never runs tools itself.** Each round sends the growing `messages` array plus 6 server-owned tool schemas (`tools`) to the model. The model can only respond with structured `tool_calls` or a plain-text final answer.
2. **The server executes the tools and feeds results back in.** Every tool result is appended to `messages` as `role: "tool"`, and the server loops back to the model until the model stops requesting tools or hits the structural step cap.
3. **Context grows on every round.** Just like multi-turn chat in Generate, each loop step re-sends everything gathered so far (`2 → 4 → 6 → ...` messages). Visitors can inspect the exact final request payload at the bottom of any completed run.
4. **Hard caps are structural, not polite instructions.** Visitors can lower the step cap to `2` to watch the server cut tool calling off early and force one final wrap-up call with `tool_choice: "none"`.
5. **Boundaries are defined by the tool list.** All 6 tools are read-only or deterministic compute (`lookup_account`, `lookup_order`, `check_rma_log`, `lookup_policy`, `calculate`, `get_weather`). There are no write tools (`issue_refund`, `send_email`, `cancel_subscription`), so asking the agent to move money or email a customer demonstrates where tool capability stops.

## Server architecture & isolation

- **Route**: `POST /api/agent` (`pages/api/agent.js`), streaming newline-delimited JSON (`application/x-ndjson`) with `maxDuration = 60`.
- **Provider**: Direct OpenAI Chat Completions using the same `OPENAI_API_KEY` (and optional `OPENAI_BASE_URL` / `OPENAI_MODEL`, defaulting to `gpt-4o-mini`) as Generate and Analyze. No new API keys are required beyond ChatProb's existing setup (`get_weather` reuses the existing `WEATHER_API_KEY` shared with Generate).
- **Security**: Client-supplied `tools` payloads are rejected with HTTP `400`. `calculate` uses a safe recursive-descent arithmetic parser with zero `eval` or `Function` calls. Synthetic records in `lib/agentData.js` contain no real customer data.
- **Caps**: `maxSteps` is clamped to `1..6` (default `6`), and each step executes at most `4` tool calls.

## Interaction design & progressive disclosure

- **Explicit start**: Selecting a starter mission opens the goal editor and step-cap controls without making a network call. The loop starts only when the visitor clicks **Run the Agent**.
- **Readable default trace**: During and after a run, the live step bar and compact trace list summarize each step in plain English (`Look up account "Maya Chen"`, `Inspect order ORD-7712`, etc.) with loop-back connectors showing context growth.
- **Inspect on click**: Clicking any step pill in the bar or any row in the trace opens a formatted breakdown of context sent, model arguments, and structured server results, with an optional per-tool **Raw JSON** toggle and a full final-request inspector at the bottom.

## Honesty rule

**Tools ≠ judgment.** Our server executes tools deterministically, while the model still chooses which tools to call and how to interpret the returned facts.
