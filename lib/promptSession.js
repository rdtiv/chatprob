// Pure state reducer for a live Prompt lab run.
//
// Both `left` (baseline) and `right` (your system prompt) stream concurrently
// over a single NDJSON response from POST /api/prompt, each with n=3 samples
// and per-token logprobs so `components/Message.js` renders live heatmaps on
// both sides.

import { PROMPT_MODEL, PROMPT_SAMPLES, combineUsage } from './promptLab.js';

function emptyLane(label, systemPrompt) {
  return {
    label,
    systemPrompt,
    status: 'running', // 'running' | 'done' | 'stopped' | 'error'
    completions: Array.from({ length: PROMPT_SAMPLES }, () => ({
      content: '',
      tokenProbabilities: [],
    })),
    durationMs: null,
    usage: null,
    error: null,
  };
}

export function startPromptRun({
  userPrompt,
  leftLabel,
  leftSystem,
  rightLabel,
  rightSystem,
  temperature,
}) {
  return {
    status: 'running', // 'running' | 'done' | 'stopped' | 'error'
    model: PROMPT_MODEL,
    temperature,
    userPrompt,
    requests: null,
    durationMs: null,
    totalUsage: null,
    error: null,
    left: emptyLane(leftLabel, leftSystem),
    right: emptyLane(rightLabel, rightSystem),
  };
}

export function applyPromptEvent(run, event) {
  if (!run || !event || typeof event !== 'object') return run;
  if (run.status !== 'running') return run;

  if (event.type === 'meta') {
    return {
      ...run,
      model: event.model ?? run.model,
      temperature: event.temperature ?? run.temperature,
      requests: event.requests ?? run.requests,
    };
  }

  if (event.type === 'delta') {
    const laneKey = event.lane === 'left' || event.lane === 'right' ? event.lane : null;
    if (!laneKey) return run;
    const lane = run[laneKey];
    const idx = Number.isInteger(event.index) ? event.index : 0;
    const nextCompletions = lane.completions.slice();
    while (nextCompletions.length <= idx) {
      nextCompletions.push({ content: '', tokenProbabilities: [] });
    }
    const prev = nextCompletions[idx];
    const textChunk = typeof event.text === 'string' ? event.text : '';
    const tokenItems = Array.isArray(event.tokens) ? event.tokens : [];
    nextCompletions[idx] = {
      content: prev.content + textChunk,
      tokenProbabilities: tokenItems.length
        ? prev.tokenProbabilities.concat(tokenItems)
        : prev.tokenProbabilities,
    };
    return {
      ...run,
      [laneKey]: {
        ...lane,
        completions: nextCompletions,
      },
    };
  }

  if (event.type === 'lane_done') {
    const laneKey = event.lane === 'left' || event.lane === 'right' ? event.lane : null;
    if (!laneKey) return run;
    const lane = run[laneKey];
    return {
      ...run,
      [laneKey]: {
        ...lane,
        status: event.error ? 'error' : 'done',
        durationMs: event.durationMs ?? lane.durationMs,
        usage: event.usage ?? lane.usage,
        error: event.error ?? null,
      },
    };
  }

  if (event.type === 'done') {
    const left = run.left.status === 'running' ? { ...run.left, status: 'done' } : run.left;
    const right = run.right.status === 'running' ? { ...run.right, status: 'done' } : run.right;
    const bothFailed = left.status === 'error' && right.status === 'error';
    return {
      ...run,
      status: bothFailed ? 'error' : 'done',
      error: bothFailed ? (left.error || right.error || 'Both requests failed.') : run.error,
      durationMs: event.durationMs ?? run.durationMs,
      totalUsage: event.totalUsage ?? combineUsage(left.usage, right.usage),
      left,
      right,
    };
  }

  if (event.type === 'error') {
    return failPromptRun(run, event.error || 'The request failed.');
  }

  return run;
}

export function stopPromptRun(run) {
  if (!run || run.status !== 'running') return run;
  return {
    ...run,
    status: 'stopped',
    left: run.left.status === 'running' ? { ...run.left, status: 'stopped' } : run.left,
    right: run.right.status === 'running' ? { ...run.right, status: 'stopped' } : run.right,
  };
}

export function failPromptRun(run, message) {
  if (!run) return run;
  const text = typeof message === 'string' && message.trim()
    ? message.trim()
    : 'Something went wrong while running the prompts.';
  return {
    ...run,
    status: 'error',
    error: text,
    left: run.left.status === 'running' ? { ...run.left, status: 'error' } : run.left,
    right: run.right.status === 'running' ? { ...run.right, status: 'error' } : run.right,
  };
}

export function closePromptRun(run) {
  if (!run || run.status !== 'running') return run;
  const cutOffMessage = 'The connection closed before this reply finished. Try again.';
  const left =
    run.left.status === 'running'
      ? { ...run.left, status: 'error', error: run.left.error || cutOffMessage }
      : run.left;
  const right =
    run.right.status === 'running'
      ? { ...run.right, status: 'error', error: run.right.error || cutOffMessage }
      : run.right;
  const bothFailed = left.status === 'error' && right.status === 'error';
  return {
    ...run,
    status: bothFailed ? 'error' : 'done',
    error: bothFailed
      ? (left.error || right.error || 'The connection closed before either reply finished.')
      : run.error,
    totalUsage: run.totalUsage ?? combineUsage(left.usage, right.usage),
    left,
    right,
  };
}

// Convert one lane into the message shape `components/Message.js` renders.
export function laneMessage(lane, activeIndex = 0, run = null) {
  if (!lane) return null;
  const hasContent = lane.completions.some((c) => c.content.length > 0);
  if (!hasContent && lane.status !== 'running') return null;
  const temperature = run?.temperature ?? 1;
  return {
    role: 'assistant',
    content: lane.completions[activeIndex]?.content ?? '',
    completions: lane.completions,
    activeIndex,
    isStreaming: lane.status === 'running',
    model: run?.model ?? PROMPT_MODEL,
    sampledTemperature: temperature,
    sampling: { temperature, top_p: 1 },
  };
}
