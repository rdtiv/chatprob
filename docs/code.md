# Analyze

The third tab. Not a second copy of Evaluate, and not the Generate chat.

**Evaluate** judges one inquiry: a ticket, a mail, or a question, with Choice, Score, and boolean probabilities from Jev. **Analyze** looks at a saved table from the same kind of work. You ask what to count. Model call 1 writes TypeScript from a 4-row sample. Our server runs that code in a sandbox on the full saved table, then Model call 2 writes the note from the sandbox JSON alone. The chip is **Numbers ≠ narrative**.

## The four tables

Four cards, in the same order as Evaluate. Each card has a title, row count, a short blurb, and one coach line. The rows are synthetic constants in `data/code/`. No customer names. The visitor does not upload a table, and a request cannot replace the rows.

| Card | Constant | Rows | Suggested first ask |
| --- | --- | --- | --- |
| A busy support week | `supportWeeks` | 48 | Which week jumped, and which queue takes the most work time per ticket? |
| Who cancels, and when | `cancelCohorts` | 36 | Which month do people leave, and does the new plan leave faster? |
| Returns over twelve weeks | `rmaLog` | 138 | What piled up in the return log, and did remakes and repeats move with it? |
| Weather we already stored | `weatherHistory` | 90 | What was the weather lately — and what is it right now? |

Picking a card fills the box with that question, displays a 4-stage horizontal overview of the pipeline (`Saved CSV → Model call 1 → Server sandbox → Model call 2`), and adds a collapsible **Inspect the saved table (all N rows)** viewer backed by read-only `GET /api/code-table?datasetId=<id>`. Visitors can scroll through every row of the saved CSV with sticky headers and a clear visual boundary separating rows 1–4 (the schema sample sent to Model call 1) from rows 5–N (kept on our server for the sandbox). You can edit the question. **Ask** sends the table id, the question, and earlier turns on that same table. It does not send the rows.

## What one ask does

`POST /api/code` uses the same stack as Generate: the `openai` package, `OPENAI_API_KEY`, and `OPENAI_BASE_URL` when that is set. It is not the AI Gateway and not Jev. The model is `OPENAI_MODEL` or `gpt-4o-mini`.

1. **Load the saved table.** The server loads the named constant for that id. A body that includes rows, a schema, or code is a 400.
2. **Step 1 · Model call 1 writes TypeScript.** The first model call sees instructions, prior turns, column names, and only the first 4 sample rows — never the full table. It writes one TypeScript function, `analyze`, that reads only that constant. The page streams that text as NDJSON `code` events so the function grows on screen in color (keywords, strings, comments, and types). Copy stays quiet until the function finishes, and **Stop** cancels the in-flight stream without discarding earlier turns.
3. **Step 2 · Our server runs it in a sandbox.** When Call 1 finishes, the route sends `running` and executes `analyze()` inside a disposable child Node process with an empty environment (no server secrets), a 64 MB heap limit, an OS-level `SIGKILL` wall-clock timer, and a fresh `node:vm` context (`microtaskMode: 'afterEvaluate'`, code-from-strings and Wasm disabled). Comments are stripped (preserving string, template, and regex literals) before the blocked-identifier gate, and a top-level `export` on `analyze` is normalized before type-stripping. Errors are normalized inside the VM under the 1-second timeout so no inner-realm object is ever inspected by the host. The table is parsed inside the sandbox, and the only value that comes back is the JSON from `analyze`, sent in a `result` event with row count and sandbox milliseconds — and rendered on screen so the learner can inspect the exact handoff before Call 2 runs.
4. **Step 3 · Model call 2 writes the commentary.** A second model call receives only the question (plus prior questions on follow-ups) and that sandbox JSON — never the CSV rows or the TypeScript — and streams markdown commentary as `markdown` events. Every number in the settled commentary is checked against the sandbox JSON or question (allowing standard decimal rounding, positive magnitudes of negative sandbox deltas, percentage scaling of ratios, and safe-integer short ranges). Interrupted or failed drafts are discarded rather than displayed unverified. The card states whether every number matched (**Numbers checked against JSON**) or whether the server caught ungrounded numbers and replaced the draft with a table built directly from the JSON (**Draft replaced by server**, naming the caught numbers).
5. **Horizontal pipeline recap, receipt, and exact requests.** Each turn ends with a horizontal 4-stage diagram summarizing what ran and what crossed each boundary (`4 rows + ask`, `TypeScript`, `JSON only`), with measured timings, token counts, grounding status, clickable stage jumps, and an **Adjust question ↺** button. `done` also populates the receipt line (served model, stage timings, summed 2-call token usage, list-price estimate) and both exact `messages` arrays behind **View what was sent**.
6. **Step 4 · Your turn — adjust the question.** Once the first turn settles, a dedicated Step 4 card invites the visitor to change the query and watch the whole pipeline re-run (proving nothing is pre-recorded). Each dataset offers three one-click follow-up chips (a new metric, a different slice/filter, and a boundary question the table cannot answer), and every completed turn offers **Edit & re-ask** next to `You asked` to tweak wording and re-run.
7. **Teaching errors.** If the sandbox rejects the code, the page shows the TypeScript and a short **Step 2 · The sandbox stopped the code** card explaining the boundary. If the model API fails, a separate alert says so without mislabeling it as a code error.

A follow-up stays on the same table (up to 5 turns per thread). The next Call 1 sees the earlier question and the JSON the sandbox returned; stopped or API-errored turns are omitted from follow-up history. **Reset** is two clicks, same as Generate and Evaluate. It returns to the four cards and clears the thread.

The header chip says **Numbers ≠ narrative**. The two lines on the tab are “You ask. The model writes TypeScript from a 4-row sample. Our server runs it on the full saved table.” and “A second model call writes the note from that JSON alone. The write-up can still tell the wrong story — same honesty as Likely ≠ true.”

## Fixtures

`lib/codeAnalysis/` still has a fixed function per table. Tests use those to lock the planted counts in the CSVs: the billing jump in week 8, the month-3 leak, the adhesive-and-clip pile in weeks 7–9, and a stored Denver file that does not know right now. The page does not call them. The lesson on screen comes from the sandbox run.
