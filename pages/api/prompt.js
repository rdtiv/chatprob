// POST /api/prompt — stream two parallel OpenAI Chat Completions (baseline vs.
// edited system prompt) with per-token logprobs and n=3 replies per side.
//
// Stays direct on the OpenAI SDK (same reason as /api/chat: Vercel AI Gateway
// does not return top_logprobs for token heatmaps).

import OpenAI from 'openai';
import {
  buildLaneRequest,
  combineUsage,
  validatePromptBody,
} from '../../lib/promptLab';
import { enforceRateLimit } from '../../lib/rateLimit';

const openai = new OpenAI({
  apiKey: process.env.OPENAI_API_KEY,
});

export const config = {
  maxDuration: 60,
};

function formatLogprobTokens(contentItems) {
  if (!Array.isArray(contentItems) || contentItems.length === 0) return [];
  return contentItems.map((item) => ({
    token: item.token,
    logprob: item.logprob,
    top_logprobs: (item.top_logprobs || []).reduce((acc, top) => {
      acc[top.token] = top.logprob;
      return acc;
    }, {}),
  }));
}

async function streamLane({ lane, requestBody, signal, emit }) {
  const startedAt = Date.now();
  let usage = null;
  try {
    const stream = await openai.chat.completions.create(
      {
        ...requestBody,
        stream: true,
        stream_options: { include_usage: true },
      },
      { signal },
    );

    for await (const chunk of stream) {
      if (signal.aborted) break;
      if (chunk.usage) usage = chunk.usage;
      for (const choice of chunk.choices || []) {
        const idx = choice.index ?? 0;
        const text = choice.delta?.content ?? '';
        const tokens = formatLogprobTokens(choice.logprobs?.content);
        if (text || tokens.length) {
          emit({ type: 'delta', lane, index: idx, text, tokens });
        }
      }
    }

    const durationMs = Date.now() - startedAt;
    emit({ type: 'lane_done', lane, durationMs, usage });
    return { lane, usage, durationMs, error: null };
  } catch (err) {
    if (signal.aborted || err?.name === 'AbortError') {
      return { lane, usage, durationMs: Date.now() - startedAt, error: null };
    }
    const message = err?.error?.message || err?.message || 'Request failed.';
    const durationMs = Date.now() - startedAt;
    emit({ type: 'lane_done', lane, durationMs, usage, error: message });
    return { lane, usage, durationMs, error: message };
  }
}

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  if (!enforceRateLimit(req, res, 'prompt')) return;

  if (!process.env.OPENAI_API_KEY) {
    return res.status(503).json({
      error: 'OPENAI_API_KEY is not configured on this server.',
    });
  }

  const parsed = validatePromptBody(req.body);
  if (!parsed.ok) {
    return res.status(400).json({ error: parsed.error });
  }

  const { userPrompt, leftSystem, rightSystem, temperature } = parsed.value;
  const leftRequest = buildLaneRequest(leftSystem, userPrompt, temperature);
  const rightRequest = buildLaneRequest(rightSystem, userPrompt, temperature);

  res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('X-Accel-Buffering', 'no');
  if (typeof res.flushHeaders === 'function') res.flushHeaders();

  const abortController = new AbortController();
  const handleClose = () => {
    if (!res.writableEnded) abortController.abort();
  };
  res.on('close', handleClose);

  const emit = (payload) => {
    if (res.writableEnded || abortController.signal.aborted) return;
    try {
      res.write(`${JSON.stringify(payload)}\n`);
    } catch {
      abortController.abort();
    }
  };

  const startedAt = Date.now();
  emit({
    type: 'meta',
    model: leftRequest.model,
    temperature,
    requests: { left: leftRequest, right: rightRequest },
  });

  try {
    const [leftResult, rightResult] = await Promise.all([
      streamLane({
        lane: 'left',
        requestBody: leftRequest,
        signal: abortController.signal,
        emit,
      }),
      streamLane({
        lane: 'right',
        requestBody: rightRequest,
        signal: abortController.signal,
        emit,
      }),
    ]);

    if (!abortController.signal.aborted) {
      emit({
        type: 'done',
        durationMs: Date.now() - startedAt,
        totalUsage: combineUsage(leftResult.usage, rightResult.usage),
      });
    }
  } catch (err) {
    if (!abortController.signal.aborted) {
      emit({
        type: 'error',
        error: err?.message || 'Unable to run both prompts.',
      });
    }
  } finally {
    res.off('close', handleClose);
    if (!res.writableEnded) res.end();
  }
}
