// POST /api/agent — server-side multi-step tool loop for the Agent tab.
// Direct OpenAI Chat Completions with tools (same OPENAI_API_KEY as Generate
// and Analyze). Streams NDJSON events so the client renders every step live.

import { OpenAI } from 'openai';
import { streamAgentRun, validateAgentBody } from '../../lib/agentRun';
import { enforceRateLimit } from '../../lib/rateLimit';

export const config = {
  maxDuration: 60,
};

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  if (!enforceRateLimit(req, res, 'agent')) {
    return;
  }

  const checked = validateAgentBody(req.body);
  if (!checked.ok) {
    return res.status(checked.status).json({ error: checked.error });
  }

  if (!process.env.OPENAI_API_KEY) {
    return res.status(500).json({ error: 'OPENAI_API_KEY is not set' });
  }

  const openai = new OpenAI({
    apiKey: process.env.OPENAI_API_KEY,
    baseURL: process.env.OPENAI_BASE_URL || undefined,
  });

  const model = process.env.OPENAI_MODEL || 'gpt-4o-mini';

  res.writeHead(200, {
    'Content-Type': 'application/x-ndjson; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  res.flushHeaders?.();

  const controller = new AbortController();
  res.on('close', () => {
    if (!res.writableEnded) controller.abort();
  });

  const emit = (event) => {
    if (res.writableEnded || controller.signal.aborted) return;
    res.write(`${JSON.stringify(event)}\n`);
  };

  try {
    await streamAgentRun(req.body, {
      model,
      signal: controller.signal,
      emit,
      createCompletion: (options, { signal } = {}) =>
        openai.chat.completions.create(options, { signal }),
    });
  } catch (error) {
    if (!controller.signal.aborted && !res.writableEnded) {
      emit({ type: 'error', message: 'The agent loop did not finish. Try again.' });
    }
  } finally {
    if (!res.writableEnded) res.end();
  }
}
