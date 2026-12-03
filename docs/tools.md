# Tools

Lab 3 of 6. Open it at `/?mode=tools`.

A language model cannot look anything up. It can only write. What it can write, though, is a request for a program, and our server can run that request. This arrangement is called a tool: a program our server is willing to run, described to the model in a few lines of text.

**The catch: Asking ≠ doing.** The model only writes the request. Our server decides whether to run it.

## Try it

1. Pick **Ask without the tool** and press **Ask the model**. The question is "What's the weather in Denver right now?" With no tool described, the model can only write words, so it says it cannot know.
2. Go back with **← All examples** and pick **Ask with the tool**. The question is the same. This time the run has four stages, and each one appears as it happens.

| Stage | Title on screen | What happens |
| --- | --- | --- |
| 1 | What the model was told | Our server sends the question and a description of one tool: its name, `get_weather`, what it says it does, and the one thing the model must supply, a location as text. |
| 2 | The model asks | The model replies with a tool call, not an answer: `{"location": "Denver"}`. The card says "written by the model, not yet run". Nothing has been looked up. |
| 3 | Our server runs it | Our server makes the same kind of request you sent by hand in lab 1. The card shows the address, the status code, the time and the raw data, unedited. |
| 4 | The model answers | The data goes back to the model in a second request. Now it writes three replies, colored by the odds the same way as in lab 2. |

3. Open **See the exact request**. There are two requests, not one. The second repeats the first and adds two messages: the model's tool call and what our server got back.
4. Under **Now change something**, press **Take the tool away**. The model is back to words alone. **Ask about Paris instead** shows that the model fills in the blank and our server does the rest.

The other two examples mark the edges. **Ask something that needs no tool** asks for the capital of Colorado: stages 2 and 3 read "Skipped", because having a tool is not the same as using it. **Ask for a tool it doesn't have** asks for Denver's air quality. The model cannot invent a tool. It says so, or it guesses, and the lab shows which.

The receipt line counts both requests, for example `gpt-4o-mini-2024-07-18 · 3.2 s · 152 + 231 in · 180 out · 2 model requests · ≈ 1/60 of a cent at list price`. Your numbers will differ.

## What to notice

- **The request in stage 2 has no colors.** For a tool call, the API returns no odds for the tokens, so there is nothing to color.
- **The weather in stage 3 is real.** It was read from a weather service a moment ago. The model's sentence about it in stage 4 is still writing, and it can misread the data.
- **Our server is in charge.** It chose which tool to describe, checked what the model asked for, and ran at most three tool calls. A model that asks for something is not a model that did something.

Next: [Decide](decision.md), lab 4 of 6, a model that scores options and writes nothing.

## For maintainers

- **Route.** `POST /api/chat`, the same route as Generate, with `stages: true` in the body and `tools: true` when the tool is described. The response is a stream with one line of JSON per event (NDJSON): `told`, `asked` or `direct`, `ran`, `done`, and `error` if something fails.
- **The two requests.** Request 1 carries the question and the tool description. If the model asks for the tool, our server runs it and sends request 2 with the tool call, the result as a `role: "tool"` message, and `tool_choice: "none"` so the model must answer in words. `lib/chatTurn.js` holds this logic, including `MAX_TOOL_CALLS`.
- **The tool.** The description the model reads is in `lib/weatherTool.js`. The lookup itself is `lib/weather.js`, the same code behind the weather address in lab 1. It needs `WEATHER_API_KEY`.
- **Screen.** `components/ToolsWorkbench.js` and `components/ToolCards.js`. Examples, chips and the reading of each event are in `lib/toolsLab.js`.
- **Tests.** `lib/toolsLab.test.js` and `lib/chatTurn.test.js`.
