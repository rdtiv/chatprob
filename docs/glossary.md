# Glossary

Every term the eight labs and [Inside ChatProb](inside-chatprob.md) use, in alphabetical order. Each entry starts with a plain definition and ends with the lab page or the walkthrough chapter that first needs it. The walkthrough also uses bold for the labels you will see on screen and for the rules of its one sitting; only the terms below are glossary terms.

## agent

A language model that is given a goal and a set of tools and is run in a loop, asking for one tool after another until it can answer or our server stops it. See [Agent](agent.md).

## API

A way for one program to ask another for something, with fixed rules for how to ask and for the shape of what comes back; the letters stand for application programming interface. See [Call](call.md).

## API call

One use of an API: one request sent and one response received. See [Call](call.md).

## calibration

How well a model's confidence tracks its correctness. A well-calibrated model is right about as often as its probabilities say it should be. `gpt-4o-mini` is well calibrated on the myths and riddles that older "watch it be confidently wrong" demos relied on, which is why this app has no such chip. See [chapter 5](inside-chatprob.md#5-three-replies-from-one-prompt).

## context window

Everything the model can see when it writes a reply: the array of messages sent in the current request, system prompt included. There is no other memory. What feels like a conversation is the app re-sending the whole transcript every turn. See [chapter 6](inside-chatprob.md#6-the-model-remembers-nothing).

## decision model

A model that reads a situation and returns a score for each option you listed, and writes no sentences. See [Decide](decision.md).

## distribution

The model's output at one position: a probability for every token in the vocabulary, all summing to 100%. Next-token prediction produces the distribution; sampling picks one token from it. See [chapter 3](inside-chatprob.md#3-reshaping-the-odds).

## eval

A repeatable test that runs the same prompt and fixed test cases across one or more models and grades every reply with explicit checks. See [Evals](evals.md).

## fork point

The first token at which the three replies to one prompt differ. Everything before it was identical: the same prompt and the same weights led to the same picks, until one pick differed. The app rings it. See [chapter 5](inside-chatprob.md#5-three-replies-from-one-prompt).

## frozen candidate set

The rows of a word's card, fixed when the card opens from the logprobs the API returned: the top-5 candidates above half a percent plus the landed token. Moving the temperature slider never adds or removes a row, only rescales the what-if odds among them. Moving top-p is the same rule: rows stay, and the ones that fall outside the nucleus dim. See [chapter 4](inside-chatprob.md#4-what-else-it-weighed).

## grader

A rule, program, or rubric that scores a model's reply as pass or fail on each test case of an eval. See [Evals](evals.md).

## hidden state

The vector the model's last layer produces at the newest position: its compressed account of everything in the context window so far, in a space no human labelled (the "latent space"). The logits are read off it. See [chapter 3](inside-chatprob.md#3-reshaping-the-odds).

## input tokens

The tokens in a request: system prompt, every replayed message, the message framing around each, and the new message. The API calls them prompt tokens and reports them in `usage`. Billed at the input rate, or the cached-input rate for the part served from the prompt cache. See [chapter 7](inside-chatprob.md#7-what-a-conversation-costs).

## JSON

A plain-text format for labeled data, written as names and values inside braces, such as `{"city": "Denver"}`. See [Call](call.md).

## judge model

A second model — either a dedicated decision model such as `typesafe-ai/jev` or a language model — used to grade open-ended replies against a written rubric when code checks alone cannot measure quality. See [Evals](evals.md).

## language model (LLM)

A program that writes text one token at a time by rating how likely every possible next token is; LLM is short for large language model. See [chapter 2](inside-chatprob.md#2-every-piece-was-a-choice-and-you-can-watch-it-being-made).

## list price

The published per-million-token rate for a model, in three figures: input, output, and cached input. The app's rate card quotes the current numbers from `lib/openaiRates.js`; an unknown model gets the mini-model rates, labelled as an estimate. See [chapter 7](inside-chatprob.md#7-what-a-conversation-costs).

## live odds

The things on a pinned word's card that move with the sampling sliders: the **What-if: only these** percentages when temperature changes, and which of those frozen rows stay in the nucleus when top-p changes. Settled words never recolor; the next reply is drawn at the new settings but does not exist yet. See [chapter 4](inside-chatprob.md#4-what-else-it-weighed).

## logits

The raw scores the model produces at each position, one per vocabulary entry — roughly two hundred thousand of them — by measuring the hidden state against every token. Softmax turns them into the distribution; the API reports the log of that as logprobs. See [chapter 3](inside-chatprob.md#3-reshaping-the-odds).

## logprob

The natural logarithm of a probability. The API reports one for every sampled token and for its top-5 alternatives. `0` is certain, about `-0.69` is 50%, about `-2.3` is 10%. The heatmap color comes straight from the sampled token's logprob. See [chapter 2](inside-chatprob.md#2-every-piece-was-a-choice-and-you-can-watch-it-being-made).

## matrix multiplication

The operation most of a model's layers are made of: vectors multiplied by the weights and mixed with each other, so every position can draw on the positions before it. It is what the weights *do*. See [chapter 3](inside-chatprob.md#3-reshaping-the-odds).

## messages

The array a chat request is made of: one entry per turn, each with a role and content. The app sends the whole conversation as this array every time. See [chapter 6](inside-chatprob.md#6-the-model-remembers-nothing).

## n (samples)

The Chat Completions parameter for how many independent replies to draw for one prompt in one request. This app always sends `n: 3`; the three tabs on every reply are the result. See [chapter 5](inside-chatprob.md#5-three-replies-from-one-prompt).

## next-token prediction

The only thing a language model does: given everything so far, produce a probability for every token that could come next. A reply is a chain of these predictions, each one conditioned on the token that was picked before. See [chapter 2](inside-chatprob.md#2-every-piece-was-a-choice-and-you-can-watch-it-being-made).

## odds

How likely the model rated a token, shown as a percentage on a word's card and as the word's color; the same number this glossary also calls probability. See [chapter 2](inside-chatprob.md#2-every-piece-was-a-choice-and-you-can-watch-it-being-made).

## one-round loop

The shape of the Tools lab: the model may ask for a tool once, our server runs it, and the second request carries `tool_choice: "none"` so the model cannot ask again. The cap is structural, not a choice the model makes. The Agent lab lifts the cap and sets a step limit in its place. See [Tools](tools.md) and [chapter 9](inside-chatprob.md#9-a-way-past-the-cutoff-tool-calls).

## output tokens

The tokens the model wrote in a request. The API calls them completion tokens. Because every request here draws three replies, the count covers all three, not only the tab you are reading. See [chapter 7](inside-chatprob.md#7-what-a-conversation-costs).

## parallel tool calls

More than one tool call in a single reply, as when a question names two cities. In the Tools lab our server runs each and returns each result as its own `tool` message; at most three run, and any beyond that get a "skipped" error result so the model still sees one message per call. See [chapter 9](inside-chatprob.md#9-a-way-past-the-cutoff-tool-calls).

## perplexity

`exp(−mean logprob)` over a reply's tokens: roughly how many tokens the model was choosing among on an average position. The app prints it as *picking from ~N plausible words* and colors each tab's dot from the same number. See [chapter 5](inside-chatprob.md#5-three-replies-from-one-prompt).

## persistence

The app saving the Generate conversation in the browser's `localStorage` and restoring it on reload. Nothing is stored on the server, and the other labs save nothing. Only the newest twenty replies keep their alternatives; the exact request is kept for the newest turn only; the controls are not saved at all. See [chapter 10](inside-chatprob.md#10-what-the-page-keeps).

## presence penalty

A flat amount subtracted from the raw score (the logit) of any token that has already appeared in the reply, however many times. Sent as `presence_penalty`. This app's default is `0.45`, a slight lean against repetition. See [chapter 3](inside-chatprob.md#3-reshaping-the-odds).

## probability

How likely the model thinks a token is to come next, from 0 to 100%. The word's color is the probability of the token that landed; the card shows the probabilities of the tokens that did not. See [chapter 2](inside-chatprob.md#2-every-piece-was-a-choice-and-you-can-watch-it-being-made).

## prompt cache

A provider-side discount on input tokens that form a long enough unchanged prefix of a conversation the API has seen recently. The tokens are still sent and the model is still shown them; you pay less for the repeat. A discount on resending, not memory. See [chapter 7](inside-chatprob.md#7-what-a-conversation-costs).

## replay

Sending the earlier turns of a conversation again as part of a new request, because the model keeps nothing between requests. The pale blocks in the exact-request view and the pale segment of each staircase bar are the replayed part. See [chapter 6](inside-chatprob.md#6-the-model-remembers-nothing).

## request

What a program sends to an API: in lab 1 an address with one blank filled in, in the model labs a list of messages and settings. See [Call](call.md).

## response

What an API sends back for one request: a status code and, usually, data; this site calls the text a model writes a reply instead. See [Call](call.md).

## roles

The label on each message saying who it is from: `system` (instructions from the app), `user` (you), `assistant` (the model), and — in the Tools and Agent labs — `tool` (a result our server is handing back). See [chapter 6](inside-chatprob.md#6-the-model-remembers-nothing).

## sampled token

The token that was actually picked at a position and landed in the reply, as opposed to the alternatives the model also rated. Its logprob is what the heatmap colors. See [chapter 2](inside-chatprob.md#2-every-piece-was-a-choice-and-you-can-watch-it-being-made).

## sampling

Drawing one token at random from the distribution, weighted by probability, so a 70% token lands about seven times in ten. The reason the same prompt gives different replies, and the moment the Sampling controls reshape. See [chapter 3](inside-chatprob.md#3-reshaping-the-odds).

## score

A number a decision model returns for one option or one scale, saying how strongly the situation points to it; it measures, and a rule of yours decides. See [Decide](decision.md).

## seed

A number handed to the API's random draw so that two requests with the same seed make the same picks. **Make it repeatable** sends `seed: 7` with temperature `0`. OpenAI documents the seed as best-effort, so the promise is *nearly* identical. See [chapter 3](inside-chatprob.md#3-reshaping-the-odds).

## softmax

The operation that turns raw scores into a distribution summing to 100%. The card's what-if view applies it to the frozen rows alone, after dividing each logprob by the temperature — which is why at temperature `1.0` the what-if is simply the raw rows renormalized. See [chapter 4](inside-chatprob.md#4-what-else-it-weighed).

## stage

One fixed part of a run in the Tools and Analyze labs, such as "The model asks" or "Server runs it"; our server sets the order, not the model. See [Tools](tools.md) and [Analyze](code.md).

## status code

The three-digit number on every response that says how the request went, such as `200` for found and `404` for not found. See [Call](call.md).

## step

One trip around the Agent loop: one request to the model, and the tool calls our server then runs for it. See [Agent](agent.md).

## step limit

The largest number of steps our server lets an agent take before it stops the tool calls and asks the model for its answer. See [Agent](agent.md).

## streaming

Forwarding each token to the browser as it is produced, rather than holding the whole reply and sending it once. The model does the same work either way; streaming only changes whether you watch, and how soon you see the first token. See [chapter 2](inside-chatprob.md#2-every-piece-was-a-choice-and-you-can-watch-it-being-made).

## system prompt

A message with the role `system`, placed before the conversation, that shifts token odds from word 1 to steer voice, format and boundaries while remaining text rather than enforced code — lab 2 sends a quiet one for reply variety, and lab 3 lets you edit it directly. See [Prompt](prompt.md) and [chapter 5](inside-chatprob.md#5-three-replies-from-one-prompt).

## temperature

A number the logprobs are divided by before sampling. Below `1` the favorite gets more likely; above `1` the draw wanders further; at `0` the top token is taken every time. Three different things on this screen involve it, and only the pinned card's what-if view moves with the slider. See [chapter 3](inside-chatprob.md#3-reshaping-the-odds) and [chapter 4](inside-chatprob.md#4-what-else-it-weighed).

## threshold

A line you draw on a score, with a rule for what happens on each side of it, such as "escalate when severity reaches 2". See [Decide](decision.md).

## time to first token

The gap between sending and seeing the first token of the reply — the part of waiting people feel. Streaming shortens it; the timing line under a streamed reply reports it. See [chapter 2](inside-chatprob.md#2-every-piece-was-a-choice-and-you-can-watch-it-being-made).

## token

A word-piece: the small chunk of text a language model reads and writes, so that *strawberry* is three tokens, not one word and not ten letters. See [chapter 1](inside-chatprob.md#1-your-words-become-pieces).

## tokenizer

The program that cuts text into tokens by finding, left to right, the longest chunk in the vocabulary that matches. It has no opinion about meaning. This model's is `o200k_base`. See [chapter 1](inside-chatprob.md#1-your-words-become-pieces).

## tool

A program our server is willing to run when a model asks for it, described to the model by a name, a sentence about what it does, and the values it needs. See [Tools](tools.md) and [chapter 9](inside-chatprob.md#9-a-way-past-the-cutoff-tool-calls).

## tool call

A model's written request to run a tool — the tool's name and the values to pass, as JSON — which does nothing until our server runs it. See [Tools](tools.md) and [chapter 9](inside-chatprob.md#9-a-way-past-the-cutoff-tool-calls).

## tool result

What a tool returned, handed back to the model as a message with the role `tool`. It is context like any other message: everything the model knows about the weather is that text. See [Tools](tools.md) and [chapter 9](inside-chatprob.md#9-a-way-past-the-cutoff-tool-calls).

## tool schema

The description of a tool sent beside the messages: its name, an English description of what it does and when to use it, and its parameters. It is the only documentation the model gets. Stage 1 of the Tools lab shows it in plain words, and **See the exact request** shows it as sent. See [Tools](tools.md) and [chapter 9](inside-chatprob.md#9-a-way-past-the-cutoff-tool-calls).

## tool_choice

The request parameter that says whether the model may ask for a tool. The second request of a Tools run sets it to `"none"`, so the schema stays in the prompt but a second call is forbidden; the Agent lab does the same when the step limit is reached. See [chapter 9](inside-chatprob.md#9-a-way-past-the-cutoff-tool-calls).

## top-5 candidates

The five highest-probability alternatives the API reports beside every sampled token, via `top_logprobs: 5`. They are the rows of a word's card. See [chapter 4](inside-chatprob.md#4-what-else-it-weighed).

## top-p (nucleus sampling)

Keep only the smallest set of top candidates whose probabilities add up past `p`, then sample from that set. Sent as `top_p`; `1` cuts nothing, and the server floor is `0.01`. On a pinned card it dims the tail of the frozen rows — temperature reshapes the odds; top-p cuts that tail. Only the shown candidates are used, so a kept row might still sit outside the real full-vocabulary nucleus; a dimmed row is definitely out. See [chapter 3](inside-chatprob.md#3-reshaping-the-odds) and [chapter 4](inside-chatprob.md#4-what-else-it-weighed).

## training cutoff

The date a model's training data stops. Nothing after it is in the weights, however confidently the model answers. For `gpt-4o-mini`, around October 2023. A fact problem, not a memory problem. See [chapter 8](inside-chatprob.md#8-what-it-cannot-know).

## truncation

Cutting the front of the message array before sending, which is what **Forget older turns** does. The transcript keeps everything; only the request shrinks, and the cut always lands on a user message so the request never opens with an orphaned reply. See [chapter 6](inside-chatprob.md#6-the-model-remembers-nothing).

## usage

The token accounting the API returns with every response: input tokens, output tokens, and how many input tokens came from the prompt cache. A Tools run sums two requests and keeps the split under `rounds`. See [chapter 7](inside-chatprob.md#7-what-a-conversation-costs).

## vector

A list of numbers standing for a token inside the model, learned in training so that tokens used in similar ways sit near each other. Every token in the context window becomes one on the way in. See [chapter 3](inside-chatprob.md#3-reshaping-the-odds).

## vocabulary

The fixed list of tokens a model can read and write — for `o200k_base`, roughly two hundred thousand entries. The tokenizer only ever picks from it. See [chapter 1](inside-chatprob.md#1-your-words-become-pieces).

## weights

The billions of numbers that training adjusted and that have not changed since. Everything the model knows is in them; anything after the training cutoff is not. See [chapter 8](inside-chatprob.md#8-what-it-cannot-know).
