// One turn of pages/api/chat.js when it is not streaming tokens: one model
// request, or, when the weather tool is described and the model asks for it,
// the round trip (model asks, our server runs the API call, model answers).
// The model call and the weather call are passed in, so tests cover every
// branch without the network.
//
// `emit` receives the stages as they happen (the Tools lab draws them):
//   told    what request 1 carries: the exact body
//   asked   the model wrote a tool request; nothing has run yet
//   direct  the model answered without asking for a tool
//   ran     our server ran the request(s): the API call and what came back
// The caller sends the finished payload itself.

import { WEATHER_TOOLS, WEATHER_TOOL_NAME, parseWeatherArguments } from './weatherTool.js';
import { buildUsage } from './usage.js';

// A multi-city prompt ("weather in Denver and Boston") makes the model emit
// two tool_calls in one response: parallel calls in a single request. Beyond
// this many we stop running them; the cap is structural, not a convention.
export const MAX_TOOL_CALLS = 3;

export const CHAT_MAX_MESSAGES = 40;
export const CHAT_MAX_MESSAGE_CHARS = 2000;
export const CHAT_MAX_ASSISTANT_CHARS = 4000;
export const CHAT_MAX_TOTAL_CHARS = 20000;

export const NO_COMPLETIONS_ERROR = 'Model returned no completions';

function assistantText(msg) {
  if (msg.completions?.length) {
    const active = msg.completions[msg.activeIndex || 0];
    if (active && typeof active.text === 'string') return active.text;
  }
  if (typeof msg.content === 'string') return msg.content;
  if (msg.content && typeof msg.content.text === 'string') return msg.content.text;
  return '';
}

// What the browser posts is its whole transcript, saved fields and all. Only
// user and assistant words go on to the model: an assistant turn sends the
// reply that is showing, a tool round trip from an earlier turn is never
// replayed, and client-supplied system messages are ignored because the server
// owns the system prompt.
export function toApiMessages(messages) {
  if (!Array.isArray(messages)) return [];

  return messages
    // A body can carry anything; only user and assistant message objects go on.
    .filter((msg) => msg && typeof msg === 'object' && !Array.isArray(msg) && msg.role !== 'system')
    .map((msg) => {
      const role = msg.role === 'assistant' ? 'assistant' : 'user';
      const content = role === 'assistant' ? assistantText(msg) : String(msg.content ?? '');
      return { role, content };
    })
    .filter((msg) => msg.content.trim().length > 0);
}

// Bounds on POST /api/chat so a guest can have a full multi-turn conversation
// without letting a script send giant prompts through our OpenAI key.
// Only user messages are rejected for exceeding CHAT_MAX_MESSAGE_CHARS; long
// assistant replies are trimmed on replay so the model's own output never
// breaks the guest's next turn.
export function validateChatMessages(messages) {
  const apiMessages = toApiMessages(messages);
  if (apiMessages.length === 0) {
    return { ok: false, status: 400, error: 'messages are required' };
  }
  if (apiMessages.length > CHAT_MAX_MESSAGES) {
    return {
      ok: false,
      status: 400,
      error: 'That conversation is too long. Reset and start a fresh one.',
    };
  }
  const normalized = [];
  let totalChars = 0;
  for (const msg of apiMessages) {
    if (msg.role === 'user' && msg.content.length > CHAT_MAX_MESSAGE_CHARS) {
      return {
        ok: false,
        status: 400,
        error: `Keep each message under ${CHAT_MAX_MESSAGE_CHARS.toLocaleString('en-US')} characters.`,
      };
    }
    const content = msg.role === 'assistant' && msg.content.length > CHAT_MAX_ASSISTANT_CHARS
      ? msg.content.slice(0, CHAT_MAX_ASSISTANT_CHARS)
      : msg.content;
    totalChars += content.length;
    normalized.push({ role: msg.role, content });
  }
  if (totalChars > CHAT_MAX_TOTAL_CHARS) {
    return {
      ok: false,
      status: 400,
      error: 'That conversation is too long. Reset and start a fresh one.',
    };
  }
  return { ok: true, messages: normalized };
}

function toTokenProbability(token) {
  const topLogprobs = Object.fromEntries(
    (token.top_logprobs || []).map((alt) => [alt.token, alt.logprob])
  );
  if (typeof token.logprob === 'number' && token.token != null) {
    topLogprobs[token.token] = token.logprob;
  }
  return { token: token.token, logprob: token.logprob, top_logprobs: topLogprobs };
}

export function toUiCompletion(choice) {
  const text = (choice.message?.content || '').trim();
  return {
    text,
    tokenProbabilities: (choice.logprobs?.content || []).map(toTokenProbability),
  };
}

// Order-insensitive: two samples that ask for the same calls in a different
// order (Denver-then-Boston vs Boston-then-Denver) still agree.
function sortedCallPairsKey(toolCalls) {
  return JSON.stringify(
    (toolCalls || [])
      .map((tc) => [tc.function?.name ?? null, tc.function?.arguments ?? ''])
      .sort((a, b) => (a[0] ?? '').localeCompare(b[0] ?? '') || a[1].localeCompare(b[1]))
  );
}

function isAbort(error, signal) {
  return Boolean(signal?.aborted) || error?.name === 'AbortError' || error?.name === 'APIUserAbortError';
}

// `options` is the request body without tools. Returns one of:
//   { ok: true, payload }           the JSON the route answers with
//   { ok: false, status, error }    the model sent nothing usable
//   { aborted: true }               the caller went away; nothing more was sent
export async function runChatTurn({
  options,
  tools = false,
  complete,
  getWeather,
  describeCall = () => null,
  emit = () => {},
  signal,
  now = Date.now,
}) {
  const sampling = {
    temperature: options.temperature,
    top_p: options.top_p,
    presence_penalty: options.presence_penalty,
    seed: options.seed ?? null,
  };
  const request1 = tools ? { ...options, tools: WEATHER_TOOLS } : options;
  const modelFor = (response) => response?.model || options.model;

  emit({ type: 'told', request: request1, tools: tools ? WEATHER_TOOLS : null });

  const startedAt = now();
  let response;
  try {
    response = await complete(request1, signal);
  } catch (error) {
    if (isAbort(error, signal)) return { aborted: true };
    throw error;
  }
  if (signal?.aborted) return { aborted: true };
  const firstMs = now() - startedAt;
  const choices = response.choices || [];

  // Some choices call the tool, some may answer in text (sampling is noisy);
  // pick the first choice that actually asked for a tool, not just choice 0.
  const chosen = tools ? choices.find((c) => c.message?.tool_calls?.length) : null;

  if (!chosen) {
    const completions = choices.map(toUiCompletion);
    if (completions.length === 0) {
      return { ok: false, status: 502, error: NO_COMPLETIONS_ERROR };
    }
    emit({ type: 'direct', samples: { total: choices.length } });
    return {
      ok: true,
      payload: {
        model: response.model,
        completions,
        echoedMessages: options.messages,
        echoedTools: tools ? WEATHER_TOOLS : null,
        echoedToolChoice: null,
        usage: buildUsage([response.usage], modelFor(response), sampling, tools || undefined),
        requests: [request1],
        stageTiming: { firstMs },
      },
    };
  }

  const chosenCallPairs = sortedCallPairsKey(chosen.message.tool_calls);
  const samples = {
    total: choices.length,
    agreed: choices.filter((c) => sortedCallPairsKey(c.message?.tool_calls) === chosenCallPairs).length,
  };

  const calls = chosen.message.tool_calls.map((call) => ({
    id: call.id,
    name: call.function?.name ?? null,
    arguments: call.function?.arguments ?? '',
  }));
  calls[0].samples = samples;
  emit({ type: 'asked', toolCalls: calls });

  // Every call the model asked for gets a tool message back (the model must
  // see its own full request), but only the first MAX_TOOL_CALLS are
  // actually executed: the rest are answered with a skipped-error result
  // and no fetch. Run in parallel; each call's own try/catch stays inside
  // its mapper so one failure never rejects the batch.
  const toolStartedAt = now();
  const results = await Promise.all(calls.map(async (call, index) => {
    const callStartedAt = now();
    const fail = (message, request = null) => ({
      ok: false,
      content: JSON.stringify({ error: message }),
      durationMs: now() - callStartedAt,
      ...(request ? { request } : {}),
    });
    if (index >= MAX_TOOL_CALLS) {
      return fail(`Skipped — this app runs at most ${MAX_TOOL_CALLS} tool calls per turn`);
    }
    if (call.name !== WEATHER_TOOL_NAME) {
      return fail(`Unknown tool "${call.name ?? '(unnamed)'}"`);
    }
    const parsed = parseWeatherArguments(call.arguments);
    if (!parsed.ok) {
      return fail(parsed.error);
    }
    // The address our server calls, without the key. Null when no call is
    // made at all (no key on the server, or a location we refuse to send).
    const request = describeCall(parsed.location);
    try {
      // The signal lets a visitor who left stop the API call, not just the
      // model request after it.
      const weather = await getWeather(parsed.location, { signal });
      return {
        ok: true,
        content: JSON.stringify(weather),
        durationMs: now() - callStartedAt,
        status: 200,
        ...(request ? { request } : {}),
      };
    } catch (error) {
      console.error('Weather tool failed:', error.message);
      return fail(error.message, request);
    }
  }));
  const toolMs = now() - toolStartedAt;

  // The caller left while the API call was out: do not pay for a second
  // model request nobody will read.
  if (signal?.aborted) return { aborted: true };
  emit({ type: 'ran', toolResults: results });

  const round2Messages = [
    ...options.messages,
    {
      role: 'assistant',
      content: null,
      tool_calls: calls.map((c) => ({ id: c.id, type: 'function', function: { name: c.name ?? '', arguments: c.arguments } })),
    },
    ...calls.map((c, i) => ({ role: 'tool', tool_call_id: c.id, content: results[i].content })),
  ];
  // The schema stays in the prompt so the two requests differ by exactly
  // the tool call and its result (the staircase story), while tool_choice
  // 'none' forbids a second call: the one-round cap is structural.
  const request2 = {
    ...options,
    messages: round2Messages,
    tools: WEATHER_TOOLS,
    tool_choice: 'none',
  };
  const secondStartedAt = now();
  let round2;
  try {
    round2 = await complete(request2, signal);
  } catch (error) {
    if (isAbort(error, signal)) return { aborted: true };
    throw error;
  }
  if (signal?.aborted) return { aborted: true };
  const secondMs = now() - secondStartedAt;

  const completions = (round2.choices || []).map(toUiCompletion);
  if (completions.length === 0) {
    return { ok: false, status: 502, error: NO_COMPLETIONS_ERROR };
  }

  return {
    ok: true,
    payload: {
      model: round2.model,
      completions,
      echoedMessages: round2Messages,
      echoedTools: WEATHER_TOOLS,
      echoedToolChoice: 'none',
      usage: buildUsage([response.usage, round2.usage], modelFor(round2), sampling, true),
      toolCalls: calls,
      toolResults: results,
      toolCall: calls[0],
      toolResult: results[0],
      requests: [request1, request2],
      stageTiming: { firstMs, toolMs, secondMs },
    },
  };
}
