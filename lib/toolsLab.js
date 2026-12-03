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
    blurb: 'It writes the request. Our server runs it. The model reads the data and answers.',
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
      return failRun(run, event.message);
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

// One result, as the facts stage 3 states about it.
//   ok       the API call was made and data came back
//   failed   the API call was made and failed
//   no-key   our server has no key for the weather API, so it made no call
//   refused  our server would not run what the model wrote (bad arguments,
//            a tool that does not exist, or more calls than it runs per turn)
export function lookupKind(result) {
  if (!result) return null;
  if (result.ok) return 'ok';
  if (NO_KEY.test(resultError(result) || '')) return 'no-key';
  return result.request ? 'failed' : 'refused';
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
  return `${samples.agreed} of ${samples.total} replies asked for ${what}. Our server ran it once.`;
}

// --- The verdict ---------------------------------------------------------

// A reading stated in a reply: a whole number from 0 to 500 that is not part
// of a range ("0 to 50"), a particle size (PM2.5, PM10), a date, a time, a
// list marker, or a measure with a unit. Returns the number as written, or
// null. It only has to tell "gives a figure" from "gives none".
export function statedFigure(text) {
  const source = String(text ?? '');
  const number = /(?<![\w.,/:$#-])(\d{1,3})(?![\w/:]|[.,]\d|\s*(?:%|°|percent|degrees?|hours?|hrs?|minutes?|mins?|days?|years?|a\.?m\b|p\.?m\b|mph|km|miles?|µg|ug|mg|ppm|ppb)|\s*(?:-|–|—|to)\s*\d|\s*(?:and|or)\s+\d{1,3}\b)/gi;
  for (const match of source.matchAll(number)) {
    const value = Number(match[1]);
    if (value > 500) continue;
    const before = source.slice(Math.max(0, match.index - 24), match.index);
    // The second half of a range, a particle size, or a numbered list item.
    if (/(?:\d\s*(?:-|–|—|to|and|or)\s*|PM\s?|between\s+)$/i.test(before)) continue;
    if (/(?:^|\n)\s*$/.test(before) && /^\s*[.)]/.test(source.slice(match.index + match[0].length))) continue;
    if (/(?:January|February|March|April|May|June|July|August|September|October|November|December|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)\.?\s+$/i.test(before)) continue;
    return match[1];
  }
  return null;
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
  const figure = missing ? statedFigure(reply) : null;

  if (!run.tool) {
    return { kind: 'no-tool', title: 'No tool', text: NO_TOOL_LINE };
  }

  if (!asked) {
    if (missing) {
      return figure
        ? {
          kind: 'memory',
          title: 'Answered from memory',
          text: `The model did not ask for the weather tool, and nothing was looked up. This reply still gives a figure (“${figure}”). It comes from the text the model was trained on, not from today.`,
        }
        : {
          kind: 'declined',
          title: 'Declined',
          text: 'The model did not ask for the weather tool, and this reply gives no air quality figure. It has no tool for this, and it did not make one up.',
        };
    }
    return { kind: 'direct', title: 'Answered directly', text: SKIPPED_LINE };
  }

  const name = run.toolCalls[0]?.name || 'a tool';
  const allOk = kinds.length > 0 && kinds.every((kind) => kind === 'ok');
  const noneOk = kinds.every((kind) => kind !== 'ok');

  if (missing) {
    const tail = figure
      ? `This reply gives a figure (“${figure}”) all the same. It is not in the data.`
      : 'This reply gives no air quality figure.';
    return {
      kind: 'wrong-tool',
      title: 'Used the weather tool anyway',
      text: allOk
        ? `The model asked for ${name}, the only tool it has. Our server ran it, but the data that came back has no air quality reading. ${tail}`
        : `The model asked for ${name}, the only tool it has, and the lookup did not return data. ${tail}`,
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
  if (noneOk) {
    return {
      kind: 'failed',
      title: 'The lookup failed',
      text: `The model asked for ${name}, and our server made the API call, but the lookup failed. The model was handed an error, not data. This reply is not today’s weather.`,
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
