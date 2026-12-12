// POST /api/evals — server-side multi-model eval runner for Lab 7 (Evals).
// Routes up to 10 allowlisted models through Vercel AI Gateway (`ai` SDK's
// `generateText`, using VERCEL_OIDC_TOKEN on Vercel or AI_GATEWAY_API_KEY
// locally) and streams NDJSON cell grades live as each model finishes.

import { experimental_evaluate, generateText } from 'ai';
import {
  checkEvalsGatewayAuth,
  plannedEvalCallCount,
  streamEvalsRun,
  validateEvalsBody,
} from '../../lib/evalsRun';
import { enforceRateLimit } from '../../lib/rateLimit';

export const config = {
  maxDuration: 60,
};

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  if (!enforceRateLimit(req, res, 'evals')) {
    return;
  }

  const checked = validateEvalsBody(req.body);
  if (!checked.ok) {
    return res.status(checked.status).json({ error: checked.error, code: checked.code });
  }

  const auth = checkEvalsGatewayAuth(process.env);
  if (!auth.ok) {
    return res.status(auth.status).json(auth.body);
  }

  const plannedCalls = plannedEvalCallCount(checked.scenario, checked.variant, checked.modelIds);
  if (!enforceRateLimit(req, res, 'evals-calls', { units: plannedCalls })) {
    return;
  }

  res.writeHead(200, {
    'Content-Type': 'application/x-ndjson; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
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
    await streamEvalsRun(req.body, {
      generateText,
      evaluate: experimental_evaluate,
      signal: controller.signal,
      emit,
    });
  } catch {
    if (!controller.signal.aborted && !res.writableEnded) {
      emit({ type: 'error', message: 'The eval did not finish. Try again.' });
    }
  } finally {
    if (!res.writableEnded) res.end();
  }
}
