# Prompt

Lab 3 of 8. Open it at `/?mode=prompt`. Older links that say `system` or `system-prompt` open the same lab.

A system prompt is an instruction sent ahead of your message. It shifts the odds behind every word before the model begins, steering voice, format and boundaries without changing what you asked. This lab sends the exact same user message under two different system prompts in parallel so you can watch the color-coded tokens, opening odds and 3-reply variation pull apart side by side.

**The catch: Instructions ≠ rules.** A system prompt shifts the odds strongly, but it is still text in the same window — not code.

## Try it

1. Pick **Same pizza, different voice**. It sends "The best pizza topping is" (the starter line from lab 2) on both sides: raw baseline with no system prompt on the left, and Gordon Ramsay on the right. Press **Run both prompts**.
2. Watch both replies stream in color at the same time. Read **What shifted** underneath to compare the top candidate on word 1, the average number of plausible choices per word, and where the three replies forked.
3. Click any colored word on either side to compare the top five candidates the model weighed at that spot.
4. Under **Now change something**, try **William Shakespeare** or **Hunter S. Thompson**, or edit the system prompt box directly and press **Run both again** to test any voice you want. A comparison line shows how your latest edit moved the odds relative to the previous run.
5. Open **Squeeze out variation** to see how a loose instruction spreads the odds wide across three replies while a tight 3-line template pulls them into lockstep, and press **Raise temperature to 1.4** to watch temperature push back against the prompt.
6. Open **Hold a policy boundary** and try **Try an override message**. A strict refund policy holds up well in ordinary conversation, yet because the system prompt and the user message sit inside the same context window, instructions remain guidance rather than enforced software rules.

The fourth example, **Tune a customer reply**, compares a generic customer-service prompt against a direct operations voice on late order `ORD-7712`, with chips for formal compliance language and a 25-word cap.

## What to notice

- **Steering happens before word 1.** Putting instructions ahead of your message reshapes the probability distribution at every token position, starting with the opening word.
- **Tight prompts lower variation.** Constrained templates reduce the number of plausible choices per word and push the 3-reply fork further into the response, whereas open-ended voice prompts keep variation high.
- **Prompts are text, not enforcement.** When a business policy cannot fail, software checks or server-owned tool rules must enforce it alongside the prompt.
- **See the exact request** shows both JSON bodies sent in parallel: the `system` message is the only part that differs between them.

Next: [Tools](tools.md), lab 4 of 8, where the model writes a request and our server runs it.

## For maintainers

- **Route.** `POST /api/prompt`. Sends two parallel OpenAI Chat Completions requests (`gpt-4o-mini`, `n: 3`, `logprobs: true`, `top_logprobs: 5`) and streams both lanes as NDJSON. Stays direct on the OpenAI SDK because per-token logprobs are required for the heatmaps.
- **Screen.** `components/PromptWorkbench.js` and `styles/prompt.css`. Reuses `components/Message.js` in `bare` mode so both columns share the token heatmap, clickable top-five card and 3-reply tabs.
- **Logic.** `lib/promptLab.js` (examples, validation, lane summaries and shift comparison) and `lib/promptSession.js` (client NDJSON reducer).
- **Tests.** `lib/promptLab.test.js`, `lib/promptSession.test.js` and `lib/promptRoute.test.js`.
