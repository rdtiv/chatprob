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
} from '../../lib/promptLab.js';
import { enforceRateLimit } from '../../lib/rateLimit.js';

export const config = {
  maxDuration: 60,
};

const UPSTREAM_TIMEOUT_MS = 50_000;
const UPSTREAM_MAX_RETRIES = 1;

export function formatLogprobTokens(contentItems) {
  if (!Array.isArray(contentItems) || contentItems.length === 0) return [];
  return contentItems.map((item) => {
    const topLogprobs = (item.top_logprobs || []).reduce((acc, top) => {
      acc[top.token] = top.logprob;
      return acc;
    }, {});
    if (typeof item.logprob === 'number' && item.token != null) {
      topLogprobs[item.token] = item.logprob;
    }
    return {
      token: item.token,
      logprob: item.logprob,
      top_logprobs: topLogprobs,
    };
  });
}

// Never forward raw upstream error text (which can include partial API keys,
// organization IDs, or billing details) to anonymous visitors.
export function sanitizeOpenAIError(err) {
  const status = err?.status ?? err?.statusCode;
  if (status === 429) {
    return 'OpenAI is rate-limiting requests right now. Wait a moment and try again.';
  }
  if (status === 400) {
    return 'The model rejected that request. Shorten or simplify the prompt and try again.';
  }
  if (status === 401 || status === 403) {
    return 'The server API key was rejected by OpenAI.';
  }
  if (err?.name === 'APIConnectionTimeoutError' || err?.code === 'ETIMEDOUT') {
    return 'The request timed out before finishing. Try again.';
  }
  return 'Error communicating with OpenAI. Try again in a moment.';
}

async function streamLane({ client, lane, requestBody, signal, emit, logger = console }) {
  const startedAt = Date.now();
  let usage = null;
  try {
    const stream = await client.chat.completions.create(requestBody, { signal });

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
    if (signal.aborted || err?.name === 'AbortError' || err?.name === 'APIUserAbortError') {
      return { lane, usage, durationMs: Date.now() - startedAt, error: null };
    }
    logger.error?.(`POST /api/prompt lane=${lane} failed`, {
      status: err?.status ?? err?.statusCode ?? null,
      name: err?.name ?? null,
      code: err?.code ?? null,
    });
    const message = sanitizeOpenAIError(err);
    const durationMs = Date.now() - startedAt;
    emit({ type: 'lane_done', lane, durationMs, usage, error: message });
    return { lane, usage, durationMs, error: message };
  }
}

function defaultCreateClient({ apiKey, baseURL }) {
  return new OpenAI({
    apiKey,
    baseURL: baseURL || undefined,
    timeout: UPSTREAM_TIMEOUT_MS,
    maxRetries: UPSTREAM_MAX_RETRIES,
  });
}

export function createPromptHandler({
  createClient = defaultCreateClient,
  rateLimit = null,
  env = process.env,
  logger = console,
} = {}) {
  return async function handler(req, res) {
    if (req.method !== 'POST') {
      res.setHeader?.('Allow', 'POST');
      return res.status(405).json({ error: 'Method not allowed' });
    }

    const allowed = rateLimit ? rateLimit(req, res, 'prompt') : enforceRateLimit(req, res, 'prompt');
    if (!allowed) return;

    if (!env.OPENAI_API_KEY) {
      return res.status(503).json({
        error: 'OPENAI_API_KEY is not configured on this server.',
      });
    }

    const parsed = validatePromptBody(req.body);
    if (!parsed.ok) {
      return res.status(400).json({ error: parsed.error });
    }

    const client = createClient({
      apiKey: env.OPENAI_API_KEY,
      baseURL: env.OPENAI_BASE_URL || undefined,
    });

    const { userPrompt, leftSystem, rightSystem, temperature } = parsed.value;
    const leftRequest = buildLaneRequest(leftSystem, userPrompt, temperature);
    const rightRequest = buildLaneRequest(rightSystem, userPrompt, temperature);

    res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('X-Accel-Buffering', 'no');
    if (typeof res.flushHeaders === 'function') res.flushHeaders();
    res.on?.('error', () => {});

    const abortController = new AbortController();
    const handleClose = () => {
      if (!res.writableEnded) abortController.abort();
    };
    res.on?.('close', handleClose);

    const emit = (payload) => {
      if (res.writableEnded || res.destroyed || abortController.signal.aborted) return;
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
          client,
          lane: 'left',
          requestBody: leftRequest,
          signal: abortController.signal,
          emit,
          logger,
        }),
        streamLane({
          client,
          lane: 'right',
          requestBody: rightRequest,
          signal: abortController.signal,
          emit,
          logger,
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
        logger.error?.('POST /api/prompt stream failed', {
          status: err?.status ?? err?.statusCode ?? null,
          name: err?.name ?? null,
        });
        emit({
          type: 'error',
          error: sanitizeOpenAIError(err),
        });
      }
    } finally {
      res.off?.('close', handleClose);
      if (!res.writableEnded) res.end();
    }
  };
}

export default createPromptHandler();
