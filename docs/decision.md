# Decide

Lab 4 of 6. Open it at `/?mode=decide`. Older links that say `evaluate` or `decision` open the same lab.

A decision model does not write. It reads one situation, such as a support ticket, and gives every option you listed a score. Then your own rules decide what happens next.

**The catch: A score ≠ a decision.** A high score can still point to the wrong queue. The model scores the options you wrote; where to draw the line is yours.

## Try it

1. Pick **Can't get in**. A support ticket opens: someone is locked out after a password reset and has a trip tomorrow.
2. Press **Score it**. Three question cards fill in, one for each kind of question this model answers.

| Card | Kind of question | What comes back |
| --- | --- | --- |
| Queue | Pick one | A share for each of four teams, adding up to 100%. The largest is the pick, for example "Picked account · 99.0%". |
| Severity | Rate on a scale | A share for each level from 0 to 3, and one number between them, for example "Score 2.03 of 3". |
| Refund asked | Yes or no | One number: "Chance of yes: 3.0%. Low is a clear no. High is a clear yes." |

3. Look at **Where you would draw the line**. For this ticket, four lines turn the scores into one outcome: Auto, Escalate or Reject. Drag one. The outcome can change, and nothing is sent to the model, because these are your rules applied to scores you already have.
4. Under **Now change something**, press **Add a refund request**. One sentence is added to the ticket and it is scored again. Watch "Chance of yes" rise.
5. Edit the subject or the message yourself and press **Score it again**.

The other examples are **Cancel my plan**, a ticket that is hard to read, **Parts came back**, a piece of mail with different questions, and **Should we call the tool?**, which asks the decision model the question behind lab 3: does this need a live lookup.

## What to notice

- **No sentences come back.** There is no reply to read, only scores, so there is nothing to color.
- **It is fast.** The receipt reads, for example, `typesafe-ai/jev · 677 ms · 538 in · 78 out · ≈ 1/443 of a cent at list price`. Under it: "677 ms — a chat reply usually takes seconds because it writes tokens."
- **A threshold is a rule, not a fact.** The default lines are 0.40 to reject a queue, 0.75 to route one without a person, level 2 to escalate on severity, and 0.80 to call a refund request a clear yes. Whether those are the right numbers is something you would learn from many tickets with known answers, not from this one.
- **The questions are fixed.** Open **See the exact request**: it holds the model name, the situation (`state`) and the list of questions with their options. You can change the situation. The questions come from our server.

The Queue and Severity cards have a small **details** link that shows a second number, confidence. It measures how much one option stands out from the rest, and the lines ignore it.

Next: [Agent](agent.md), lab 5 of 6, the tool call from lab 3 repeated in a loop until the task is done.

## For maintainers

- **Route.** `POST /api/evaluate`, in `pages/api/evaluate.js`. The route kept its old name when the lab became Decide. It allows 30 seconds.
- **Model.** `typesafe-ai/jev`, reached through the `experimental_evaluate` function of the `ai` package and the Vercel AI Gateway. It needs `AI_GATEWAY_API_KEY`; on Vercel, the project's gateway sign-in (OIDC) works instead. This is not a chat model, so do not point the route at a chat address.
- **What the page sends.** An example id and the text on screen as `state`. Our server picks the questions from the id. A body that carries its own `questions` is refused with status `400`, and so is a `state` in the wrong shape, so the route cannot be used to send someone else's questions.
- **Cost.** The gateway's own figure when the response has one. Otherwise the list price for the model, which is set in `lib/triageFixture.js`, and the receipt says "at list price".
- **Examples and questions.** `lib/decisionScenarios.js`: the four examples, their questions, the default lines and the chips.
- **The lines.** `lib/decisionPlayground.js` turns scores and lines into Auto, Escalate or Reject. It runs in the browser.
- **Server logic.** `lib/evaluateTriage.js` checks the body, builds the request and reads the response.
- **Screen.** `components/DecisionWorkbench.js`.
- **Tests.** `lib/decisionScenarios.test.js`, `lib/decisionPlayground.test.js` and `lib/evaluateTriage.test.js`.
