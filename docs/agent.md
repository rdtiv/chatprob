# Agent

Lab 5 of 7. Open it at `/?mode=agent`.

An agent is the tool call from lab 3, repeated. The model asks for a tool, our server runs it, the result goes back to the model, and the model decides what to ask for next. That goes on until the model can answer or our server stops it. Each trip around is called a step.

**The catch: Tools ≠ judgment.** Tools return facts. The loop can still miss a detail or stop early.

## Try it

1. Pick **Audit a claimed double charge**. The goal is in an editable box: check Devon Ortiz's billing, add up what is owed with tax, and say who can approve it.
2. Open **Tools (6)** to see what this agent can do. Every tool reads or calculates. None changes anything.

| Tool | What it does |
| --- | --- |
| `lookup_account` | Finds a customer account by name, email address or account id. |
| `lookup_order` | Reads one order by its id. |
| `check_rma_log` | Reads the returns log for a part. |
| `lookup_policy` | Reads one company policy. |
| `calculate` | Does arithmetic. |
| `get_weather` | Reads live weather, the same lookup as labs 1 and 3. |

3. Press **Run the agent**. Steps appear as they happen. A finished run has a headline such as "Finished in 3 steps using 3 tool calls" and a note such as "Conversation grew from 2 to 7 messages".
4. Under **The trail of steps**, open a step. It shows what the model asked for, what our server returned, how many messages were sent, and the tokens and time for that step.
5. Read **Final answer** against the trail. Every fact in the answer should be in a tool result.
6. Under **Now change something**, press **Allow only 2 steps**. Our server stops the loop at the limit and asks the model to answer with what it has. A note above the answer begins "Step limit reached".

The other examples: **Is weather still holding Beacon's order?** mixes made-up records with real weather, so its answer can change from day to day. Its goal sets the order of the work: find the account, find the order still in transit and the city it is held in, and only then check the weather there. **Replace or refund Maya's clips?** needs the first step's answer before the second step can be asked. **Ask for an action it cannot take** tells the agent to refund a card and send an email. It has no tool for either, so the most it can honestly do is say so.

## What to notice

- **The model picks the steps.** Unlike a fixed pipeline, the model chooses which tool to ask for next, and two runs of one goal can take different paths.
- **The conversation grows.** Each step sends everything gathered so far, so later steps cost more input tokens than earlier ones.
- **The step limit is enforced by our server.** It is not a polite request in the prompt. At the limit, our server sends one last request that does not allow tool calls.
- **Correct facts can still lead to a wrong answer.** A tool returns what it was asked for. The model chooses what to ask and how to read the result. The weather tool shows this: the weather service matches place names loosely, so a wrong or vague name gets real weather for somewhere else. When that happens, the step's card adds an **Asked for** row and a note naming the place that answered, and the tool result tells the model the same.

Next: [Analyze](code.md), lab 6 of 6, where no fixed tool fits and the model writes a small program on the fly.

## For maintainers

- **Route.** `POST /api/agent`, in `pages/api/agent.js`. It allows 60 seconds and answers with one line of JSON per event (NDJSON).
- **Model.** The same as Generate: the `openai` package, `OPENAI_API_KEY`, and `OPENAI_MODEL` or `gpt-4o-mini`. The weather tool needs `WEATHER_API_KEY`.
- **What the page sends.** The goal, up to 2,000 characters, and a step limit. A body that carries its own `tools` is refused with status `400`: the tool list belongs to our server.
- **Limits.** The step limit is held between 1 and 6, and the page offers 2, 4 and 6. Each step runs at most four tool calls. At the limit, the last request is sent with `tool_choice: "none"`.
- **The loop.** `lib/agentRun.js`. It also holds `AGENT_SYSTEM_PROMPT`, the standing instructions sent with every goal: check facts with tools, wait for an earlier result when a later tool needs it, and treat live weather as a reading of right now only.
- **The tools.** `lib/agentTools.js` holds the six descriptions and the code behind them. `calculate` reads arithmetic with its own small parser and never runs text as code. A `get_weather` result carries `local_time` and `last_updated` from the weather service, plus `requested_location` (what the model asked for), `observed` (a reminder that the reading is for right now), and `match_warning` when a different place answered.
- **The records.** `lib/agentData.js`. Every account, order and policy is made up. Only the weather is real.
- **Examples.** `lib/agentScenarios.js`: the four goals and the step-limit chips.
- **Screen.** `components/AgentWorkbench.js`.
- **Tests.** `lib/agentRun.test.js`, `lib/agentTools.test.js` and `lib/agentSession.test.js`.
