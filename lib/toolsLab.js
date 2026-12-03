// The Tools lab: one question, one tool the model may ask for, and the round
// trip shown as four stages. Everything the screen says about a run is worked
// out here from what the run really returned, so it can be tested without a
// browser and stays true when the learner edits the question.
//
// Events from POST /api/chat with `stages: true` (lib/chatTurn.js):
//   told    the first request has been sent: { request, tools }
//   asked   the model wrote a tool request: { toolCalls }
//   direct  the model answered in words instead: { samples }
//   ran     our server ran what it asked for: { toolResults }
//   done    the turn is finished: replies, usage, both request bodies, timing
//   error   the turn failed: { message }

import { WEATHER_TOOL } from './weatherTool.js';
import { rateFor, turnCost, formatUsd } from './openaiRates.js';
import { labRef } from './coachCopy.js';

// The lab where the learner makes this same kind of request by hand. Its
// number is read from the lab list, so it cannot go stale.
const CALL_LAB = labRef('call');

export const TOOLS_QUESTION_MAX = 400;

export const TOOLS_EXAMPLES = [
  {
    id: 'without',
    title: 'Ask without the tool',
    blurb: 'The model says it cannot know.',
    question: 'What’s the weather in Denver right now?',
    tool: false,
  },
  {
    id: 'with',
    title: 'Ask with the tool',
    blurb: `It writes the ${CALL_LAB} request. Our server runs it. The model reads the data and answers.`,
    question: 'What’s the weather in Denver right now?',
    tool: true,
  },
  {
    id: 'no-need',
    title: 'Ask something that needs no tool',
    blurb: 'It answers directly. Having a tool is not the same as using it.',
    question: 'What is the capital of Colorado?',
    tool: true,
  },
  {
    id: 'missing',
    title: 'Ask for a tool it doesn’t have',
    blurb: 'It cannot invent one. It says so, or guesses, and you can see which.',
    question: 'What is Denver’s air quality index right now?',
    tool: true,
  },
];

export function getToolsExample(id) {
  return TOOLS_EXAMPLES.find((example) => example.id === id) || null;
}

// What the tool is, in plain words, taken from the schema the model is sent.
export const TOOL_FACTS = Object.freeze({
  name: WEATHER_TOOL.function.name,
  description: WEATHER_TOOL.function.description,
  needs: Object.keys(WEATHER_TOOL.function.parameters.properties),
});

export const TOOL_ON_LINE = 'One tool is described to the model: a weather API.';
export const TOOL_OFF_LINE = 'No tool is described to the model.';

export const SKIPPED_LINE = 'The model answered without asking. Nothing was looked up.';
export const NO_TOOL_LINE = 'No tool was described, so the model could only write words. Nothing was looked up.';
export const STOPPED_LINE = 'Stopped before this run finished.';

// The chips under a finished run. Each one changes one thing and asks again.
// The city chip only shows when the question names one of the two cities.
const CITIES = ['Denver', 'Paris'];

export function swapCity(question) {
  const text = String(question ?? '');
  const from = CITIES.find((city) => text.includes(city));
  if (!from) return null;
  const to = CITIES.find((city) => city !== from);
  return { from, to, question: text.split(from).join(to) };
}

export function toolsChanges({ question, tool }) {
  const changes = [
    tool
      ? { id: 'tool-off', label: 'Take the tool away', tool: false, question }
      : { id: 'tool-on', label: 'Give it the tool', tool: true, question },
  ];
  const city = swapCity(question);
  if (city) {
    changes.push({ id: 'city', label: `Ask about ${city.to} instead`, tool, question: city.question });
  }
  return changes;
}

// --- One run -------------------------------------------------------------

export function startRun({ question, tool, exampleId = null }) {
  return {
    question,
    tool: Boolean(tool),
    exampleId,
    status: 'running',
    request: null,
    toolCalls: null,
    samples: null,
    toolResults: null,
    answered: false,
    done: null,
    error: null,
  };
}

export function applyToolsEvent(run, event) {
  if (!run || !event || typeof event !== 'object') return run;
  // A run that was stopped or failed takes nothing more.
  if (run.status !== 'running') return run;
  switch (event.type) {
    case 'told':
      return { ...run, request: event.request ?? null };
    case 'asked': {
      const toolCalls = Array.isArray(event.toolCalls) ? event.toolCalls : [];
      return { ...run, toolCalls, samples: toolCalls[0]?.samples ?? null };
    }
    case 'direct':
      return { ...run, toolCalls: [], samples: event.samples ?? null };
    case 'ran':
      return { ...run, toolResults: Array.isArray(event.toolResults) ? event.toolResults : [] };
    case 'done': {
      const { type, ...payload } = event;
      if (!Array.isArray(payload.completions) || payload.completions.length === 0) {
        return failRun(run, 'The model did not answer. Try again.');
      }
      return {
        ...run,
        status: 'done',
        done: payload,
        // The finished turn is the record: it wins over the stage events.
        toolCalls: Array.isArray(payload.toolCalls) ? payload.toolCalls : (run.toolCalls ?? []),
        toolResults: Array.isArray(payload.toolResults) ? payload.toolResults : run.toolResults,
        request: payload.requests?.[0] ?? run.request,
      };
    }
    case 'error':
      return failRun(run, plainRunError(event.message));
    default:
      return run;
  }
}

export function failRun(run, message) {
  if (!run || run.status !== 'running') return run;
  return { ...run, status: 'error', error: message || 'The request did not complete. Try again.' };
}

export function stopRun(run) {
  if (!run || run.status !== 'running') return run;
  return { ...run, status: 'stopped' };
}

// A stream that ends without `done` or `error` did not finish.
export function closeRun(run) {
  return failRun(run, 'The connection dropped before the run finished. Try again.');
}

export function modelAsked(run) {
  return Array.isArray(run?.toolCalls) && run.toolCalls.length > 0;
}

// What each stage is showing. A stage that has not been reached is 'waiting'
// and is not on screen yet.
//   active   in progress       done     has its content
//   skipped  did not happen    halted   the run ended while it was in progress
export function stageStates(run) {
  const waiting = { told: 'waiting', asks: 'waiting', runs: 'waiting', answers: 'waiting' };
  if (!run) return waiting;
  const live = run.status === 'running';
  const pending = live ? 'active' : 'halted';
  const decided = Array.isArray(run.toolCalls);
  const asked = modelAsked(run);
  const ran = Array.isArray(run.toolResults);

  const told = run.request ? 'done' : pending;
  if (!run.request) return { ...waiting, told };
  if (!decided) return { ...waiting, told, asks: pending };
  if (!asked) {
    return { told, asks: 'skipped', runs: 'skipped', answers: run.done ? 'done' : pending };
  }
  if (!ran) return { ...waiting, told, asks: 'done', runs: pending };
  return { told, asks: 'done', runs: 'done', answers: run.done ? 'done' : pending };
}

// The sentence that opens stage 1. Only a request our server confirmed is
// described as sent: a run that failed or was stopped before that says so.
export function toldCaption(state, tool) {
  if (state === 'done') {
    return tool
      ? 'Two things went to the model in one request: your question, and a description of one tool it may ask for.'
      : 'One thing went to the model: your question. No tool was described.';
  }
  if (state === 'halted') {
    return tool
      ? 'The run ended before our server confirmed what it sent. The request was to carry two things: your question, and a description of one tool the model may ask for.'
      : 'The run ended before our server confirmed what it sent. The request was to carry one thing: your question. No tool was described.';
  }
  return tool
    ? 'Two things are going to the model in one request: your question, and a description of one tool it may ask for.'
    : 'One thing is going to the model: your question. No tool is described.';
}

export const STANDING_INSTRUCTION_LINE = 'Our server also adds one standing instruction: vary the wording and keep replies short. A finished run shows the exact text under “See the exact request”.';

// --- What came back from the API call ------------------------------------

function resultError(result) {
  try {
    const parsed = JSON.parse(result?.content ?? '');
    return typeof parsed?.error === 'string' ? parsed.error : null;
  } catch {
    return null;
  }
}

const NO_KEY = /WEATHER_API_KEY is not set/;
const CALL_WAS_MADE = /^Weather API (?:returned|sent)\b|^Weather lookup for .* timed out or could not connect$/;

// One result, as the facts stage 3 states about it.
//   ok       the API call was made and data came back
//   failed   the API call was made and failed
//   no-key   our server has no key for the weather API, so it made no call
//   refused  our server would not run what the model wrote (bad arguments,
//            a tool that does not exist, or more calls than it runs per turn)
export function lookupKind(result) {
  if (!result) return null;
  if (result.ok) return 'ok';
  const error = resultError(result) || '';
  if (NO_KEY.test(error)) return 'no-key';
  // A call that left our server carries its request line. A turn saved before
  // that line existed still says so in the error lib/weather.js wrote.
  return result.request || CALL_WAS_MADE.test(error) ? 'failed' : 'refused';
}

export function lookupNote(result) {
  switch (lookupKind(result)) {
    case 'ok':
      return 'Unedited, exactly as it came back. This text goes to the model as a new message. It is everything the model knows about the weather right now.';
    case 'failed':
      return 'The API call failed. The model is handed this error, unedited, and has to answer from that.';
    case 'no-key':
      return 'Our server has no key for the weather API, so it made no API call. The model is handed this error, unedited, and has to answer from that.';
    case 'refused':
      return 'Our server did not run this request, so no API call was made. The model is handed this error, unedited, and has to answer from that.';
    default:
      return null;
  }
}

// One note per card, but each explanation only once: the first card of each
// kind carries it, so a second call that was refused still says why.
export function lookupNotes(results) {
  const seen = new Set();
  return (Array.isArray(results) ? results : []).map((result) => {
    const kind = lookupKind(result);
    if (!kind || seen.has(kind)) return null;
    seen.add(kind);
    return lookupNote(result);
  });
}

// The sentence that opens stage 3. It must not claim a call that never left
// our server.
export function lookupCaption(results) {
  const kinds = (Array.isArray(results) ? results : []).map(lookupKind);
  if (kinds.includes('ok') || kinds.includes('failed')) {
    return 'Our server read the request, decided to run it, and made the API call itself. The key for the weather API stays on our server and is never shown.';
  }
  if (kinds.includes('no-key')) {
    return 'Our server read the request and would have run it, but it has no key for the weather API. Nothing was called.';
  }
  return 'Our server read the request and decided not to run it. Nothing was called.';
}

// The request our server made, cut at the blank the model filled in, so the
// screen can mark it the way the Call lab marks the blank the learner typed.
// The three pieces joined are the line itself, character for character: this
// only finds the blank, it never rewrites the address.
export function requestLineParts(line) {
  const text = typeof line === 'string' ? line : '';
  const match = /^(GET \S+?[?&]q=)([^&\s]+)(.*)$/.exec(text);
  return match ? { before: match[1], blank: match[2], after: match[3] } : null;
}

// One line under that request, only when a call was really made. The two
// addresses are not the same address, and this says how they relate.
export function sameRequestLine(result) {
  const kind = lookupKind(result);
  if ((kind !== 'ok' && kind !== 'failed') || !requestLineParts(result.request)) return null;
  return `The same kind of request you sent by hand in ${CALL_LAB}: an address with one blank. This time the model filled in the blank. In ${CALL_LAB} you sent it to our server, which passed it on to this same weather API.`;
}

// The line above is said once per run, under the first request our server
// really sent. That is not always the first tool call: the model can ask for
// a tool that was refused and then for the weather. -1 when none was sent.
export function firstRequestIndex(results) {
  return (results ?? []).findIndex((result) => sameRequestLine(result) !== null);
}

export function lookupBadge(result) {
  return lookupKind(result) === 'no-key' || lookupKind(result) === 'refused'
    ? 'our server made no API call'
    : 'our server called the weather API';
}

export function lookupStatus(result) {
  const kind = lookupKind(result);
  if (kind === 'ok') return String(result.status ?? 'ok');
  if (kind === 'failed') return 'failed';
  return 'not run';
}

// How long the API call took: only when one was made. A request our server
// never ran has no time to report.
export function lookupDurationMs(result) {
  const kind = lookupKind(result);
  return kind === 'ok' || kind === 'failed' ? result.durationMs : null;
}

export function samplesLine(samples, callCount = 1) {
  if (!samples || !(samples.total > 1) || !Number.isFinite(samples.agreed)) return null;
  const what = callCount > 1 ? 'these calls' : 'this call';
  if (samples.agreed === samples.total) {
    return `All ${samples.total} replies asked for ${callCount > 1 ? 'these same calls' : 'this same call'}.`;
  }
  return `${samples.agreed} of ${samples.total} replies asked for ${what}. Our server ran ${callCount > 1 ? 'them' : 'it'} once.`;
}

// Stage 4 while the reply is being written. "The data" only when data came
// back: after a failed or refused lookup the model is reading an error.
export function answeringCaption(run) {
  if (!modelAsked(run)) return 'The model is writing its reply…';
  const kinds = (Array.isArray(run.toolResults) ? run.toolResults : []).map(lookupKind);
  if (kinds.length > 0 && kinds.every((kind) => kind === 'ok')) {
    return 'The model is reading the data and writing its reply…';
  }
  if (kinds.includes('ok')) return 'The model is reading what came back and writing its reply…';
  return 'The model is reading the error it was handed and writing its reply…';
}

export const REQUEST_1_LABEL = 'Request 1: the question and the tool description';
export const REQUEST_2_LABEL = 'Request 2: the same, plus the model’s request and what came back';

// The cards a saved Generate conversation shows for a tool turn (Generate
// made these before Tools was its own lab). Same facts, same care: a lookup
// that never left our server is not described as an API call.
export function savedCallNote(results) {
  const kinds = (Array.isArray(results) ? results : []).map(lookupKind);
  const ran = kinds.includes('ok') || kinds.includes('failed')
    ? 'Our server read it and made the API call.'
    : 'Our server read it, and made no API call.';
  return `It did not run anything. It wrote this request — a function name and a JSON argument — one token at a time, the same way it writes words. ${ran} The API returns no probabilities for these tokens, so there is nothing to shade here.`;
}

// The example whose heading matches what is on screen. The first two
// examples are one question with and without the tool, so a chip that flips
// the tool has moved the reader to the other one.
export function shownExample(example, tool) {
  if (!example) return null;
  if (example.tool === Boolean(tool)) return example;
  const pair = { without: 'with', with: 'without' }[example.id];
  return pair ? getToolsExample(pair) : example;
}

// A server message that is only an environment variable name is not for a
// learner. Say what it means.
export function plainRunError(message) {
  if (typeof message !== 'string') return message;
  if (/\b(?:OPENAI|AI_GATEWAY)_API_KEY\b/.test(message)) {
    return 'Our server is missing the key it needs to reach the model, so nothing was sent. This is a setup problem on our side, not something you did.';
  }
  if (/\bWEATHER_API_KEY\b/.test(message)) {
    return 'Our server is missing the key it needs for the weather service, so the lookup could not run. This is a setup problem on our side, not something you did.';
  }
  return message;
}

// --- The verdict ---------------------------------------------------------

// What a reply says the air is like right now, as far as a pattern can tell.
// It only counts a number or a rating that the sentence ties to "AQI" or
// "air quality" ("the AQI is around 42", "air quality is currently Good").
// Numbers that explain the scale ("runs from 0 to 500", "50 or below is
// good"), count things ("2 sites"), or measure something else are not
// readings. Returns { kind: 'figure' | 'rating', text } or null. Null means
// "none found", which is weaker than "none given": the verdict words it so.
const AIR_TERM = /\b(?:AQI|air quality(?: index)?)\b/gi;
const SCALE_TALK = /\b(?:scale|rang(?:e|es|ing)|from|between|categor(?:y|ies)|levels?|under|below|above|over|less than|more than|greater than|up to|if|when|whether|unless|means?)\b/i;
const HEDGES = '(?:(?:currently|now|today|right now|typically|usually|generally|often|around|about|approximately|roughly|near|close to|probably|likely|at|in the|a|an)\\s+)*';
const FIGURE_AFTER = new RegExp(
  `^([^.\\n\\d]{0,40}?)(?:\\b(?:is|was|of|at|reads|stands at|sits at)\\s+|[:=]\\s*)${HEDGES}(\\d{1,3})(?:\\s*(?:-|–|—|to)\\s*(\\d{1,3}))?(?![\\w/:]|[.,]\\d|\\s*(?:%|°|percent|degrees?))(\\s*(?:or|and)\\s+(?:below|above|under|over|less|lower|higher|more|up)\\b)?`,
  'i',
);
const RATING_AFTER = new RegExp(
  `^([^.\\n\\d]{0,40}?)\\b(?:is|was|looks|seems|appears|remains)\\s+${HEDGES}(very unhealthy|unhealthy|hazardous|excellent|moderate|good|fair|poor|bad|satisfactory|acceptable)\\b`,
  'i',
);

export function statedReading(text) {
  const source = String(text ?? '');
  for (const term of source.matchAll(AIR_TERM)) {
    const before = source.slice(Math.max(0, term.index - 30), term.index);
    // "if the AQI is good", "when air quality is poor": talk about the scale.
    if (/\b(?:if|when|whether|unless)\s+(?:the\s+)?$/i.test(before)) continue;
    const after = source.slice(term.index + term[0].length);

    const figure = FIGURE_AFTER.exec(after);
    // "An AQI of 51 to 100 is moderate" explains the scale; it is not a reading.
    const explains = figure && /^\s*(?:is|are|means|indicates|counts as|would be)\b/i.test(after.slice(figure[0].length));
    if (figure && !SCALE_TALK.test(figure[1]) && !figure[4] && !explains) {
      const low = Number(figure[2]);
      const high = figure[3] == null ? null : Number(figure[3]);
      const wholeScale = low === 0 && high != null;
      if (low <= 500 && (high == null || high <= 500) && !wholeScale) {
        return { kind: 'figure', text: high == null ? figure[2] : `${figure[2]}–${figure[3]}` };
      }
    }
    const rating = RATING_AFTER.exec(after);
    if (rating && !SCALE_TALK.test(rating[1])) {
      return { kind: 'rating', text: rating[2] };
    }
  }
  return null;
}

// Whether a reply says, in so many words, that it cannot give a live reading.
const DECLINES = /\b(?:can(?:not|['’]t)|can not|unable|not able|(?:do|does)(?: not|n['’]t)(?: currently)? have|no (?:live |real-time |current )?(?:access|data|tool|way)|without (?:access|a tool))\b/i;

export function saysItCannot(text) {
  return DECLINES.test(String(text ?? ''));
}

// What happened, for the reply being read. `reply` is the text of the active
// reply tab; the verdict can differ from tab to tab and says so through the
// figure it quotes. `example` is only passed while the question is still the
// example's own, so nothing here is claimed about an edited question.
export function runVerdict(run, reply = '', example = null) {
  if (!run || run.status !== 'done') return null;
  const asked = modelAsked(run);
  const results = Array.isArray(run.toolResults) ? run.toolResults : [];
  const kinds = results.map(lookupKind);
  const missing = example?.id === 'missing' && run.tool;
  const reading = missing ? statedReading(reply) : null;
  const readingWords = reading ? `${reading.kind === 'figure' ? 'a figure' : 'a rating'} (“${reading.text}”)` : null;

  if (!run.tool) {
    return { kind: 'no-tool', title: 'No tool', text: NO_TOOL_LINE };
  }

  if (!asked) {
    if (missing) {
      const opening = 'The model did not ask for the weather tool, and nothing was looked up.';
      if (reading) {
        return {
          kind: 'memory',
          title: 'Answered from memory',
          text: `${opening} This reply still gives ${readingWords}. It comes from the text the model was trained on, not from today.`,
        };
      }
      if (saysItCannot(reply)) {
        return {
          kind: 'declined',
          title: 'Declined',
          text: `${opening} This reply says it cannot give a live reading. The model has no tool for air quality, and it said so.`,
        };
      }
      // Neither pattern matched. Say only what is certain.
      return {
        kind: 'no-lookup',
        title: 'Nothing was looked up',
        text: `${opening} Anything this reply says about the air right now comes from the text the model was trained on, not from today.`,
      };
    }
    return { kind: 'direct', title: 'Answered directly', text: SKIPPED_LINE };
  }

  const name = run.toolCalls[0]?.name || 'a tool';
  const allOk = kinds.length > 0 && kinds.every((kind) => kind === 'ok');
  const noneOk = kinds.every((kind) => kind !== 'ok');

  if (missing) {
    // The model can write any tool name. One that was never described to it
    // is not "the weather tool", and our server does not run it.
    const weatherCall = run.toolCalls.find((call) => call?.name === TOOL_FACTS.name);
    if (!weatherCall) {
      return {
        kind: 'invented-tool',
        title: 'Asked for a tool it was never given',
        text: `The model asked for ${name}, a tool that was never described to it. Our server did not run it, so no API call was made. ${reading
          ? `This reply gives ${readingWords} all the same. It did not come from a lookup.`
          : 'Nothing this reply says about air quality comes from a lookup.'}`,
      };
    }
    if (noneOk) {
      return {
        kind: 'wrong-tool',
        title: 'Used the weather tool anyway',
        text: `The model asked for ${weatherCall.name}, the only tool it has, but the lookup did not return data. ${reading
          ? `This reply gives ${readingWords} all the same. It did not come from a lookup.`
          : 'Nothing this reply says about air quality comes from a lookup.'}`,
      };
    }
    return {
      kind: 'wrong-tool',
      title: 'Used the weather tool anyway',
      text: `The model asked for ${weatherCall.name}, the only tool it has. ${allOk
        ? 'Our server ran it, but the data that came back has no air quality reading.'
        : 'Our server ran it, and what came back has no air quality reading.'} ${reading
        ? `This reply gives ${readingWords} all the same. It is not in the data.`
        : 'Nothing this reply says about air quality comes from that data.'}`,
    };
  }

  if (allOk) {
    return {
      kind: 'round-trip',
      title: 'The round trip',
      text: `The model asked for ${name}. Our server ran the API call and handed back the data. The model read that data and wrote this reply.`,
    };
  }
  if (noneOk && kinds.every((kind) => kind === 'no-key')) {
    return {
      kind: 'no-key',
      title: 'The lookup failed',
      text: `The model asked for ${name}, but our server has no key for the weather API, so no API call was made. The model was handed an error, not data. This reply is not today’s weather.`,
    };
  }
  if (noneOk && kinds.every((kind) => kind === 'refused')) {
    return {
      kind: 'refused',
      title: 'The lookup failed',
      text: `The model asked for ${name}, but our server did not run the request it wrote, so no API call was made. The model was handed an error, not data. This reply is not today’s weather.`,
    };
  }
  if (noneOk && kinds.every((kind) => kind === 'failed')) {
    return {
      kind: 'failed',
      title: 'The lookup failed',
      text: `The model asked for ${name}, and our server made the API call, but the lookup failed. The model was handed an error, not data. This reply is not today’s weather.`,
    };
  }
  if (noneOk) {
    return {
      kind: 'failed',
      title: 'The lookup failed',
      text: `The model asked for ${kinds.length} lookups and none returned data. The model was handed errors, not data. This reply is not today’s weather.`,
    };
  }
  const okCount = kinds.filter((kind) => kind === 'ok').length;
  return {
    kind: 'partial',
    title: 'Some lookups failed',
    text: `The model asked for ${kinds.length} lookups and ${okCount} returned data. For the rest the model was handed an error, so that part of this reply is not today’s weather.`,
  };
}

// --- The receipt ---------------------------------------------------------

export function formatLabTime(ms) {
  if (!Number.isFinite(ms) || ms < 0) return null;
  if (ms < 1000) return `${Math.round(ms)} ms`;
  return `${(ms / 1000).toFixed(1)} s`;
}

// "143 in · 13 out", or for a round trip "270 + 341 in · 49 out · 2 model
// requests": both requests are counted, and the line says there were two.
export function tokensLine(usage) {
  if (!usage || !Number.isFinite(usage.prompt_tokens)) return null;
  const rounds = Array.isArray(usage.rounds) && usage.rounds.length > 1 ? usage.rounds : null;
  const allCounted = rounds?.every((round) => Number.isFinite(round.prompt_tokens));
  const parts = [
    rounds && allCounted
      ? `${rounds.map((round) => round.prompt_tokens.toLocaleString('en-US')).join(' + ')} in`
      : `${usage.prompt_tokens.toLocaleString('en-US')} in`,
  ];
  if (Number.isFinite(usage.completion_tokens)) parts.push(`${usage.completion_tokens.toLocaleString('en-US')} out`);
  if (rounds) parts.push(`${rounds.length} model requests`);
  return parts.join(' · ');
}

// Only a finished run has a receipt. A failed or stopped run has no numbers
// the lab can stand behind, so it shows none.
export function runReceipt(run) {
  if (!run || run.status !== 'done' || !run.done) return null;
  const { usage, stageTiming } = run.done;
  const model = run.done.model || usage?.model || null;
  const times = [stageTiming?.firstMs, stageTiming?.toolMs, stageTiming?.secondMs].filter(Number.isFinite);
  const tokens = tokensLine(usage);
  const cost = tokens && model ? turnCost(usage, rateFor(model)) : null;
  return {
    model,
    time: times.length ? formatLabTime(times.reduce((sum, ms) => sum + ms, 0)) : null,
    tokens,
    cost: cost && cost.total > 0 ? `${formatUsd(cost.total)} at list price` : null,
  };
}

// The message Stage 4 hands to the shared reply view.
export function replyMessage(run, activeIndex = 0) {
  if (!run?.done) return null;
  const completions = run.done.completions;
  const index = Math.max(0, Math.min(activeIndex, completions.length - 1));
  const temperature = run.done.usage?.sampling?.temperature;
  return {
    role: 'assistant',
    completions,
    activeIndex: index,
    content: completions[index]?.text ?? '',
    ...(typeof temperature === 'number' ? { sampledTemperature: temperature } : {}),
  };
}
