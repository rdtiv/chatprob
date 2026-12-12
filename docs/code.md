# Analyze

Lab 6 of 7. Open it at `/?mode=analyze`. Older links that say `code` open the same lab.

A language model is poor at arithmetic over many rows. It is good at writing a small program that does the arithmetic. In this lab you ask a question about a saved table, the model writes code, our server runs the code on every row, and the model then explains the result.

**The catch: Right numbers ≠ right story.** The code can be correct and the summary can still mislead.

## Try it

1. Pick **A busy support week**. The question is filled in for you: "Which week jumped, and which queue takes the most work time per ticket?" Open **Look at the saved table (all 48 rows)** to see the data. A line marks the first four rows, which are all the model will see.
2. Press **Ask the table**. The run has three stages.

| Stage | Title on screen | What happens |
| --- | --- | --- |
| 1 | Model writes code | The model gets your question, the column names, the category values and four sample rows. It writes one small function in TypeScript, a programming language. It never sees the full table. |
| 2 | Server runs it | Our server runs that function on all 48 rows in a sandbox, a locked-down process with no network and no disk. The result comes back as JSON. A label on the card reads, for example, `48 rows · 74 ms · no network or disk`. |
| 3 | Model explains | A second request gives the model only your question and that JSON. It writes a short write-up. |

3. Read the label on the stage 3 card and the note under the write-up, which begins "Our check:". "Numbers checked against JSON" means our server found every number in the write-up in the result of stage 2 or in your question. It does not mean the sentences around the numbers are right.
4. Open **See the exact request** to read both requests: the code request and the write-up request.
5. A fourth card, Stage 4 **Your turn**, offers three chips, or press **Edit and ask again** to change the wording. Each new question runs all three stages again.

## The catch, seen once

In one run of the first example, stage 2 returned `"maxWorkTime": 18.51`, and the write-up said the technical queue had "an average work time of 18.51 hours". The table measures minutes, and the code had added up a ratio across weeks, so the figure was not an average of anything. The check passed, because 18.51 is in the JSON. The story was still wrong.

Your run will produce different code. Compare the write-up with the JSON and the code each time.

When the model does write a number that is in neither the JSON nor your question, our server throws the draft away and shows a plain table built from the JSON. The label on the card then reads "Draft replaced by our server".

## The four tables

| Example | Name in the code | Rows | First question |
| --- | --- | --- | --- |
| A busy support week | `supportWeeks` | 48 | Which week jumped, and which queue takes the most work time per ticket? |
| Who cancels, and when | `cancelCohorts` | 36 | Which month do people leave, and does the new plan leave faster? |
| Returns over twelve weeks | `returnsLog` | 138 | What piled up in the return log, and did remakes and repeats move with it? |
| Weather we already stored | `weatherHistory` | 90 | What was the weather lately — and what is it right now? |

Every row is made up. The last table is saved Denver weather, so "what is it right now?" is a question the table cannot answer, and a good write-up says so.

## For maintainers

- **Routes.** `POST /api/code` runs a question. `GET /api/code-table?datasetId=support-weeks` returns every row of one table for the viewer.
- **What the page sends.** A table id, the question and the earlier questions on that table. A body that carries rows, a column list or code is refused with status `400`. A table gets at most five questions before the page asks for **Reset**.
- **Model.** The same as Generate: the `openai` package, `OPENAI_API_KEY`, and `OPENAI_MODEL` or `gpt-4o-mini`.
- **The stream.** The response is one line of JSON per event (NDJSON): `code` as the function is written, `running`, `result` with the JSON, `markdown` as the write-up is written, then `done` with the receipt and both requests.
- **The sandbox.** `lib/codeSandbox.js` starts a separate Node process with an empty environment, so no key is in reach, a 64 MB memory limit and a one-second time limit. The table is read inside that process and only the JSON comes out. If the code is refused or fails, the page shows "The sandbox stopped the code." with the reason.
- **The number check.** `lib/codeMarkdown.js` compares every number in the write-up with the JSON and the question, allowing ordinary rounding. `lib/codeRun.js` runs the three stages in order.
- **Data.** The four tables are CSV files in `data/code/`. Their titles, first questions and chips are in `lib/codeDatasets.js`.
- **Fixtures.** `lib/codeAnalysis/` has one fixed function per table. The tests use them to pin the patterns planted in the data, such as the billing jump in week 8. The page does not call them.
- **Screen.** `components/CodeWorkbench.js`.
- **Tests.** `lib/codeRun.test.js`, `lib/codeMarkdown.test.js`, `lib/codeSandbox.test.js`, `lib/codeSession.test.js` and `lib/codeAnalysis.test.js`.

Next: [Evals](evals.md), lab 7 of 7, where the same test cases run across models and code or judge checks grade every answer.
