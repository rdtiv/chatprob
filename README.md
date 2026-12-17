# ChatProb

ChatProb is a free teaching site with eight short labs on how AI works, live at [chatprob.com](https://chatprob.com). Every lab sends a real request and shows exactly what comes back, so you can see for yourself what a language model does and what it leaves to ordinary software.

![The front door: numbered lab cards in two groups](public/readme/front-door.png)

Inspired by [Scott Hanselman's "AI without the BS, for humans" keynote at NDC London 2025](https://www.youtube.com/watch?v=kYUicaho5k8).

## The eight labs

Each lab adds one idea to the lab before it, so they are numbered. Start at 1 if this is new to you.

| # | Lab | What it is | What comes back | The catch |
| --- | --- | --- | --- | --- |
| 1 | Call | An API call | Data | Exact ≠ flexible |
| 2 | Generate | A language model (LLM) | Words | Likely ≠ true |
| 3 | Prompt | A language model + a system prompt | Two replies | Instructions ≠ rules |
| 4 | Tools | A language model + an API | A request | Asking ≠ doing |
| 5 | Decide | A decision model | Scores | A score ≠ a decision |
| 6 | Agent | A language model + tools, in a loop | A finished task | Tools ≠ judgment |
| 7 | Analyze | A language model + a code runner | Code | Right numbers ≠ right story |
| 8 | Evals | One test, many models | A scorecard | One reply ≠ a reliable model |

"The catch" is the one thing each lab wants you to leave knowing. In Generate, for example, a green word means the wording was expected. It does not mean the claim is correct.

Every lab has the same parts: a one-sentence lesson, four examples to pick from, one main button, a receipt line (which model answered, how long it took, how many tokens, what it cost), **See the exact request**, and **Now change something**.

### Read more

- [Call](docs/call.md): one request to a program, no model involved.
- [Generate](docs/generate.md): a language model writes a reply one word-piece at a time.
- [Inside ChatProb](docs/inside-chatprob.md): the long version of Generate, a guided walk in one sitting from word-pieces to cost.
- [Prompt](docs/prompt.md): the same user message sent under two system prompts, side by side with token odds and variation.
- [Tools](docs/tools.md): the model writes a request and our server runs it.
- [Decide](docs/decision.md): a model that scores options and writes nothing.
- [Agent](docs/agent.md): the tool call from Tools, repeated until the task is done.
- [Analyze](docs/code.md): the model writes a small program and our server runs it on a saved table.
- [Evals](docs/evals.md): one prompt and three test cases run across ten models and graded side by side.
- [Glossary](docs/glossary.md): every term in plain words.

### What it looks like

Lab 1, Call. You fill in one blank in an address. A program answers with labeled data.

![Call: the request on the left, the data that came back on the right](public/readme/call.png)

Lab 2, Generate. Each word-piece (token) is colored by how likely the model thought it was. Click one to see what else it considered.

![Generate: a reply in colored tokens with the card for one word open](public/readme/generate.png)

Lab 4, Tools. The model writes a request. Our server decides to run it and shows the address it called.

![Tools: stage 2, the model asks, and stage 3, our server runs it](public/readme/tools.png)

## Run it locally

You need [Node.js](https://nodejs.org) 24 (`package.json` asks for `24.x`).

```bash
npm install
npm run dev
```

Then open <http://localhost:3000>. The front door and the lab pages load with no keys at all. A lab needs its key only when you press its button.

Put the keys in a file named `.env.local` in the project folder, one `NAME=value` per line. That file is ignored by git. Never commit it and never paste a key into a doc or an issue.

| Name | Needed for | Without it |
| --- | --- | --- |
| `OPENAI_API_KEY` | Generate, Prompt, Tools, Agent, Analyze | Those five answer with an error that names the missing key. |
| `AI_GATEWAY_API_KEY` | Decide, Evals | **Score it** and **Run the eval** show a setup message. On Vercel, automatic short-lived gateway sign-in (OpenID Connect, or OIDC) works instead when enabled. |
| `WEATHER_API_KEY` | Live weather in Call, Tools and Agent. It is a key for [WeatherAPI.com](https://www.weatherapi.com). | The weather lookup answers with status 503 and says the key is missing. The order lookup in Call still works. |
| `OPENAI_MODEL` | Optional. The model for Generate, Tools, Agent and Analyze. | `gpt-4o-mini` is used. |
| `OPENAI_BASE_URL` | Optional. A different address for the OpenAI API. | The OpenAI default is used. |

Generate needs a model that returns the odds for each token and several replies to one request. `gpt-4o-mini` does both, which is why it is the default.

## Routes

There is one page. The address chooses what it shows.

| Address | Shows |
| --- | --- |
| `/` | The front door |
| `/?mode=call` | Lab 1, Call |
| `/?mode=generate` | Lab 2, Generate |
| `/?mode=prompt` | Lab 3, Prompt |
| `/?mode=tools` | Lab 4, Tools |
| `/?mode=decide` | Lab 5, Decide |
| `/?mode=agent` | Lab 6, Agent |
| `/?mode=analyze` | Lab 7, Analyze |
| `/?mode=evals` | Lab 8, Evals |

Older names still open the right lab and are rewritten in the address bar: `api`, `llm`, `system`, `system-prompt`, `tool`, `evaluate`, `decision`, `code`, `eval`, `evaluations`. A name the page does not know shows the front door.

The page talks to nine routes on our server. They live in `pages/api/`.

| Route | Lab | What it does |
| --- | --- | --- |
| `GET /api/call/weather?city=Denver` | Call | Looks up the weather for one city. No model. |
| `GET /api/call/order?id=ORD-7712` | Call | Returns one made-up order. No model. |
| `POST /api/chat` | Generate, Tools | Sends a conversation to the language model. Asks for three replies and the odds behind each token. For Tools it can also describe the weather tool and run it. |
| `POST /api/prompt` | Prompt | Sends the same user message under two different system prompts in parallel with three replies and per-token odds on each side, streaming both lanes as NDJSON. |
| `POST /api/evaluate` | Decide | Sends one situation and a fixed list of questions to the decision model, `typesafe-ai/jev`. |
| `POST /api/code` | Analyze | Asks the model for code, runs it in a sandbox (a locked-down process) on a saved table, then asks the model for a write-up. |
| `GET /api/code-table?datasetId=support-weeks` | Analyze | Returns every row of one saved table, for **Look at the saved table**. |
| `POST /api/agent` | Agent | Runs the loop: the model asks for tools, our server runs them, until the model answers or the step limit is reached. |
| `POST /api/evals` | Evals | Runs one server-owned prompt and three test cases across up to ten models through the Vercel AI Gateway, grades each cell, and streams the scorecard. |

The three `GET` routes can be opened as a plain link: the two under `/api/call`, and `/api/code-table`. Every route in `pages/api/` is rate limited per address across a 1-minute burst window and a 10-minute sustained window (defined in `lib/rateLimit.js`), returning HTTP `429` with `Retry-After` when a caller exceeds the pace. `POST /api/chat` also caps conversation length and message size and keeps the system prompt on the server.

## Tests, lint and build

```bash
npm test          # unit tests: node --test lib/*.test.js
npm run lint      # ESLint
npm run build     # production build
npm start         # serve the production build on port 3000
```

The tests need no keys and make no network calls. Every pull request runs the first three commands (`.github/workflows/ci.yml`).

Three scripts in `scripts/` make real model calls and are run by hand, never in CI: `stream-spike.mjs`, `tool-spike.mjs` and `temp-gate-check.mjs`. Each one reads `OPENAI_API_KEY` from a file named `.env` in the project folder, which git also ignores.

## Where the copy lives

Most of the words on screen are in one file, `lib/coachCopy.js`.

- **The lab list.** `LAB_DEFINITIONS` (exported as `MODE_CARDS`) holds, for each lab, its name, its place in the order, the lesson sentence, "You send", "Comes back", the catch, the front-door card text and the line that leads to the next lab. The header tabs, the front door, the page titles, the link-preview description and the table above all read this list. To rename or reorder a lab, change it here and nowhere else.
- **Shared labels.** The same file holds the button labels (`RUN_LABELS`), **See the exact request**, **Now change something**, **← All examples** and the color legend (likely, mixed, unlikely).
- **Examples.** The four example cards of each lab are next to that lab's logic: `lib/callLab.js`, `lib/generateExamples.js`, `lib/promptLab.js`, `lib/toolsLab.js`, `lib/decisionScenarios.js`, `lib/codeDatasets.js`, `lib/agentScenarios.js` and `lib/evalsScenarios.js`.

Tests keep the copy honest. `lib/coachCopy.test.js` checks that every lab has every field and that no name is typed twice. `lib/docs.test.js` checks that the lab table in this README matches the lab list, and that the glossary still defines its core terms.

## How a lab is built

Every lab is put together from the same small parts in `components/lab/`, so the eight read as one course.

| Part | What it is |
| --- | --- |
| `LabIntro.js`, `LabStrip.js`, `Catch.js` | The opening: "Lab N of 8", the lesson, and the strip with You send, Comes back and The catch. |
| `ExampleCards.js` | The four example cards. The whole card is the button. |
| `LabCrumb.js`, `ExampleHead.js` | Above an open example: **← All examples**, "Example 2 of 4", the title and one line. |
| `RunButton.js` | The one main button. Its three labels (before, during, after a run) come from `RUN_LABELS`. |
| `Receipt.js` | The receipt line: model, time, tokens, cost. A part the lab does not know is left out. |
| `ExactRequest.js` | **See the exact request**: what our server really sent. Keys and headers are never shown. |
| `ChangeSomething.js` | **Now change something**: two or three chips that run the example again with one thing changed. |
| `NextLab.js` | The footer that leads to the next lab. |
| `LabStepper.js` | On a phone, the one button that replaces the row of tabs. |

Around those parts, each lab has a workbench that holds its own screen:

| Lab | Workbench | Logic |
| --- | --- | --- |
| Call | `components/CallWorkbench.js` | `lib/callLab.js`, `lib/callApi.js` |
| Generate | `components/ChatInterface.js`, `components/Message.js` | `lib/generateExamples.js`, `lib/contextWindow.js`, `lib/usage.js` |
| Prompt | `components/PromptWorkbench.js` | `lib/promptLab.js`, `lib/promptSession.js` |
| Tools | `components/ToolsWorkbench.js` | `lib/toolsLab.js`, `lib/chatTurn.js` |
| Decide | `components/DecisionWorkbench.js` | `lib/decisionScenarios.js`, `lib/decisionPlayground.js` |
| Agent | `components/AgentWorkbench.js` | `lib/agentScenarios.js`, `lib/agentRun.js`, `lib/agentTools.js` |
| Analyze | `components/CodeWorkbench.js` | `lib/codeDatasets.js`, `lib/codeRun.js`, `lib/codeSandbox.js` |
| Evals | `components/EvalsWorkbench.js` | `lib/evalsCatalog.js`, `lib/evalsScenarios.js`, `lib/evalsRun.js`, `lib/evalsSession.js` |

`components/ChatInterface.js` is also the shell: it draws the header, reads `?mode=` and shows one workbench at a time. `components/LandingOverview.js` is the front door.

To add a lab: add it to the lab list, write its workbench from the shared parts, add its route under `pages/api/` if it needs one, and show it from the shell.

## Design notes

- **Tokens.** Every color, font, size, corner radius and timing is a named value (a design token) in `styles/tokens.css`. No other stylesheet writes a color by hand. Dark mode is the same tokens with other values, chosen by the reader's system setting.
- **Type scale.** Six sizes: 13, 15, 16, 20, 28 and 40 pixels (`--fs-xs` to `--fs-2xl`), plus one display size for the front-door headline that grows with the window from 40 to 52 pixels. **No readable text is set below 13 pixels.**
- **Fonts.** Newsreader for headings, Geist Sans for text, Geist Mono for requests, data and code. They are loaded in `pages/_app.js`.
- **Palette.** Editorial paper (`#F6F6F2`), deep navy ink (`#161C29`), cobalt (`#2454A6`) for actions and selection, and warm amber (`#C4731B`) for catches and callouts. Green, yellow and red are kept for the token colors in Generate, Prompt and Tools.
- **Stylesheets.** `styles/globals.css` imports the rest in a fixed order: tokens, base, shell, then one file per area (`lab.css`, `call.css`, `prompt.css`, `tools.css`, `decision.css`, `code.css`, `agent.css`, `evals.css`, `home.css` and the Generate files).

## Link preview and icons

When someone shares a ChatProb link, the card they see comes from tags in the page head. `lib/siteMeta.js` builds them and `pages/index.js` renders them. Every link, including a lab link such as `/?mode=decide`, shares one title, one description and one image. That keeps the page a static file that is built once.

- `public/og-image.png` is the 1200 by 630 card. Its source is `scripts/share-card.html`.
- `public/favicon.ico`, `favicon.svg`, `favicon-32.png`, `apple-touch-icon.png`, `icon-192.png`, `icon-512.png` and `site.webmanifest` are the icons and the manifest that names them.

To draw the card and the icons again after a change:

```bash
npm install --no-save playwright
npx playwright install chromium
node scripts/render-share-assets.mjs
```

The script needs a network connection for the heading font. `lib/siteMeta.test.js` then checks the sizes and that the image address is a full `https://chatprob.com` address.

## Project layout

| Path | What is there |
| --- | --- |
| `pages/index.js`, `pages/_app.js`, `pages/_document.js` | The one page, the fonts, and the icon links |
| `pages/api/` | The nine routes |
| `components/` | The shell, the eight workbenches and the Generate pieces |
| `components/lab/` | The parts every lab shares |
| `lib/` | Logic with no screen: copy, examples, request building, cost, the sandbox. Tests sit beside the code as `*.test.js`. |
| `data/code/` | The four saved tables for Analyze, as CSV files |
| `styles/` | Tokens first, then one stylesheet per area |
| `scripts/` | The share-card renderer, Vercel firewall rule sync (`scripts/sync-vercel-firewall.mjs`), and three hand-run model checks |
| `public/` | The share card, the icons and the README pictures |
| `docs/` | One page per lab, the Generate walkthrough and the glossary |

## Deploy

The site runs on [Vercel](https://vercel.com). Set the same names from the table above in the project's environment settings. `OPENAI_API_KEY` and `WEATHER_API_KEY` are needed as written; Decide and Evals can use the project's gateway sign-in in place of `AI_GATEWAY_API_KEY`.

Generate and Prompt have to run on plain Node functions and call OpenAI directly. Other paths, such as an Edge function or the AI Gateway, do not pass along the per-token odds, and without them there is nothing to color.

### Rate limiting

Limits live as code constants in `lib/rateLimit.js` so guests (and small groups on shared Wi-Fi) can work through all eight labs without interruption while automated scripts are stopped early. Two layers enforce the policy:

1. **Vercel Firewall (edge).** Custom WAF rate-limiting rules count requests per IP before functions run, shared across instances within each edge region (on Vercel Pro, rate limiting is billed at $0.50 per 1M allowed requests after the included monthly allowance). Run `node scripts/sync-vercel-firewall.mjs` for a dry run, `--apply --log-only` to observe real traffic without blocking, or `--apply` to enforce HTTP `429` responses.
2. **Server route guards (in-process backstop).** Each handler in `pages/api/` enforces burst and 10-minute sustained windows plus a per-instance global safety cap. On Vercel (`VERCEL` set), `x-vercel-forwarded-for` is trusted ahead of `x-forwarded-for`; outside Vercel, forwarded headers are only trustworthy behind a reverse proxy. For Call, `/api/call/weather` and `/api/call/order` share the edge `/api/call/` rule while keeping separate in-process counters in `lib/callApi.js`.
