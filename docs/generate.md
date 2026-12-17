# Generate

Lab 2 of 8. Open it at `/?mode=generate`.

A language model (LLM) writes its reply one token at a time. A token is a word-piece: a short word, or part of a longer one. For each token the model has a list of odds, and it picks from that list. This lab shows the list.

**The catch: Likely ≠ true.** Green means the wording was expected. It does not mean the claim is correct.

## Try it

1. Pick **Finish a sentence**. It sends "The best pizza topping is". The reply appears in color: each token is marked likely, mixed or unlikely, by the odds the model gave it.
2. Click any word (tap it on a phone). A card lists the other tokens the model weighed for that spot, with the odds of each.
3. Use the tabs **1**, **2** and **3** above the reply. The one request was answered three times. A ring marks the first token where the replies part ways.
4. Under **Now change something**, press **Set temperature to 0**. The same prompt is sent again with one control changed, so you can compare the new reply with the old one. Temperature sets how often the model takes a less likely token. **Set temperature to 1.5** pushes the other way.
5. Go back with **← All examples** and pick **Tell it your name, then make it forget**. It sends "My name is Ada. Remember it." Press **Ask for your name back**, then **Now make it forget**. The model has no memory of its own. It knows only what is sent again with each request, so when the earlier turn is left out, the name is gone.
6. Pick **Ask about today**. The question is "What's the weather in Denver right now?" The model cannot look anything up, so read what it says. **Give it a tool →** opens lab 4, where it gets one.

The remaining example, **One prompt, three replies**, asks for two metaphors for rain, a prompt where the three replies usually differ early.

## What to notice

- **A red word is not a mistake.** The model took a less likely path and kept going.
- **Every turn sends the whole conversation again.** From the second turn on, a card titled "What each request carried" shows what was sent this turn and the running total.
- **Nothing here checks facts.** The colors measure how expected the wording was. A confident, wrong sentence is green.

For the long version, with every control and every number explained in order, read [Inside ChatProb](inside-chatprob.md).

Next: [Prompt](prompt.md), lab 3 of 8, where you place a system prompt ahead of your message and watch the voice, odds and variation shift side by side.

## For maintainers

- **Route.** `POST /api/chat`. Each request asks for three replies and the odds behind each token.
- **Screen.** `components/ChatInterface.js` and `components/Message.js`. The four examples and their chips are in `lib/generateExamples.js`; the controls are in `components/SamplingPanel.js`.
- **Colors and odds.** `lib/completionStats.js`.
- **Tests.** `lib/generateExamples.test.js` and `lib/completionStats.test.js`.
