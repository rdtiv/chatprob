// Server-side streaming runner for Lab 7 (Evals).
// Runs one allowlisted scenario across 1 to 8 allowlisted Vercel AI Gateway
// models, grades every reply with deterministic checks (plus an allowlisted
// judge model on the rubric scenario), and emits NDJSON progress events.
//
// `generateText` is injected from pages/api/evals.js so this module can be
// tested cleanly without importing `ai` or touching the network.

import {
  EVAL_MODEL_IDS,
  defaultEvalModelIds,
  estimateModelCostUsd,
  getEvalModel,
} from './evalsCatalog.js';
import {
  buildJudgePrompt,
  getEvalScenario,
  gradeEvalCell,
  judgeModelForVariant,
  parseJudgeVerdict,
  resolveEvalVariant,
} from './evalsScenarios.js';
import {
  gatewayAuthLikely,
  isGatewayAuthError,
  isGatewayForbiddenError,
  readReportedCost,
} from './evaluateTriage.js';

export const EVALS_GATEWAY_KEY_MESSAGE =
  'Our server is missing the gateway key it needs to reach the models, so the eval did not run. This is a setup problem on our side, not something you did.';

export const EVALS_GATEWAY_FORBIDDEN_MESSAGE =
  'The AI gateway refused this eval request. This is a configuration problem on our side, not something you did.';

export const EVALS_FOREIGN_SPEC_ERROR =
  'Custom prompts, test cases, and graders are not accepted by this route. Pick one of the four built-in scenarios.';

export const EVALS_MAX_OUTPUT_TOKENS = 600;
export const EVALS_JUDGE_MAX_OUTPUT_TOKENS = 200;
export const EVALS_CALL_TIMEOUT_MS = 25_000;
export const EVALS_CONCURRENCY = 12;

const ALLOWED_BODY_KEYS = new Set(['scenarioId', 'variantId', 'modelIds']);
const FORBIDDEN_SPEC_KEYS = ['prompt', 'systemPrompt', 'system', 'cases', 'rubric', 'checks', 'judgeModel', 'messages'];

function finiteOrNull(value) {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

export function validateEvalsBody(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { ok: false, status: 400, error: 'Request body must be a JSON object.' };
  }

  for (const key of FORBIDDEN_SPEC_KEYS) {
    if (Object.prototype.hasOwnProperty.call(body, key)) {
      return { ok: false, status: 400, error: EVALS_FOREIGN_SPEC_ERROR, code: 'foreign_spec' };
    }
  }

  for (const key of Object.keys(body)) {
    if (!ALLOWED_BODY_KEYS.has(key)) {
      return { ok: false, status: 400, error: `Unknown request field: ${key}.` };
    }
  }

  const scenario = getEvalScenario(body.scenarioId);
  if (!scenario) {
    return { ok: false, status: 400, error: 'Pick one of the four built-in eval scenarios.' };
  }

  if (body.variantId !== undefined && typeof body.variantId !== 'string') {
    return { ok: false, status: 400, error: 'variantId must be a string.' };
  }
  const variant = resolveEvalVariant(scenario, body.variantId);
  if (!variant) {
    return { ok: false, status: 400, error: `Unknown prompt variant for ${scenario.id}.` };
  }

  let modelIds = defaultEvalModelIds();
  if (body.modelIds !== undefined) {
    if (!Array.isArray(body.modelIds) || body.modelIds.length === 0) {
      return { ok: false, status: 400, error: 'Pick at least one model to evaluate.' };
    }
    if (body.modelIds.length > EVAL_MODEL_IDS.length) {
      return { ok: false, status: 400, error: `At most ${EVAL_MODEL_IDS.length} models can be evaluated per run.` };
    }
    const seen = new Set();
    const validated = [];
    for (const id of body.modelIds) {
      if (typeof id !== 'string' || !getEvalModel(id)) {
        return { ok: false, status: 400, error: `Model is not on the allowlist: ${String(id)}.` };
      }
      if (!seen.has(id)) {
        seen.add(id);
        validated.push(id);
      }
    }
    modelIds = validated;
  }

  return { ok: true, scenario, variant, modelIds };
}

function readUsageAndCost(modelId, result) {
  const inputTokens = finiteOrNull(result?.usage?.inputTokens);
  const outputTokens = finiteOrNull(result?.usage?.outputTokens);
  const totalTokens = finiteOrNull(result?.usage?.totalTokens)
    ?? (inputTokens != null || outputTokens != null ? (inputTokens ?? 0) + (outputTokens ?? 0) : null);
  const reported = readReportedCost(result?.providerMetadata);
  const list = estimateModelCostUsd(modelId, inputTokens, outputTokens);
  const cost = reported != null
    ? { usd: reported, source: 'reported' }
    : list != null
      ? { usd: list, source: 'list-price' }
      : null;

  return {
    usage: { inputTokens, outputTokens, totalTokens },
    cost,
  };
}

function createTimedSignal(parentSignal, timeoutMs) {
  const controller = new AbortController();
  let timedOut = false;

  const onParentAbort = () => controller.abort();
  if (parentSignal) {
    if (parentSignal.aborted) {
      controller.abort();
    } else {
      parentSignal.addEventListener('abort', onParentAbort, { once: true });
    }
  }

  const timer = timeoutMs > 0
    ? setTimeout(() => {
        timedOut = true;
        controller.abort();
      }, timeoutMs)
    : null;

  return {
    signal: controller.signal,
    didTimeout: () => timedOut,
    cleanup() {
      if (timer) clearTimeout(timer);
      if (parentSignal) parentSignal.removeEventListener('abort', onParentAbort);
    },
  };
}

function classifyCellError(error, timedOut) {
  if (timedOut) return 'Model timed out before answering.';
  if (isGatewayAuthError(error)) return EVALS_GATEWAY_KEY_MESSAGE;
  if (isGatewayForbiddenError(error)) return EVALS_GATEWAY_FORBIDDEN_MESSAGE;
  const status = error?.statusCode ?? error?.status;
  if (status === 429) return 'Gateway rate-limited this model for a moment.';
  if (status === 404 || status === 400) return 'This model rejected or could not serve the request.';
  return 'The model call did not finish.';
}

async function runPool(items, concurrency, worker, signal) {
  let cursor = 0;
  const limit = Math.max(1, Math.min(concurrency, items.length));
  const workers = Array.from({ length: limit }, async () => {
    while (cursor < items.length) {
      if (signal?.aborted) return;
      const index = cursor;
      cursor += 1;
      await worker(items[index]);
    }
  });
  await Promise.all(workers);
}

export function buildExactEvalRequest(scenario, variant, modelIds, judgeModel) {
  return {
    gateway: 'Vercel AI Gateway (ai.generateText)',
    scenarioId: scenario.id,
    variantId: variant.id,
    models: modelIds,
    system: variant.systemPrompt,
    maxOutputTokens: EVALS_MAX_OUTPUT_TOKENS,
    providerOptions: { gateway: { zeroDataRetention: true } },
    cases: scenario.cases.map((c) => ({ id: c.id, title: c.title, prompt: c.input })),
    checks: scenario.checkDescriptions.map((c) => ({ id: c.id, label: c.label, kind: c.kind })),
    ...(judgeModel ? { judgeModel: judgeModel.id } : {}),
  };
}

export function checkEvalsGatewayAuth(env = process.env) {
  if (gatewayAuthLikely(env)) return { ok: true };
  return {
    ok: false,
    status: 401,
    body: { error: EVALS_GATEWAY_KEY_MESSAGE, code: 'missing_gateway_auth' },
  };
}

export async function streamEvalsRun(body, options = {}) {
  const {
    generateText,
    signal,
    emit,
    now = Date.now,
    callTimeoutMs = EVALS_CALL_TIMEOUT_MS,
    concurrency = EVALS_CONCURRENCY,
  } = options;

  if (typeof generateText !== 'function') {
    throw new TypeError('generateText is required');
  }
  if (typeof emit !== 'function') {
    throw new TypeError('emit is required');
  }

  const checked = validateEvalsBody(body);
  if (!checked.ok) {
    emit({ type: 'error', message: checked.error, code: checked.code || 'invalid_request' });
    return;
  }

  const { scenario, variant, modelIds } = checked;
  const judgeModel = judgeModelForVariant(variant);
  const startedAt = now();

  emit({
    type: 'start',
    scenarioId: scenario.id,
    variantId: variant.id,
    modelIds,
    judgeModel,
    cases: scenario.cases.map(({ id, shortLabel, title }) => ({ id, shortLabel, title })),
    request: buildExactEvalRequest(scenario, variant, modelIds, judgeModel),
  });

  const modelCells = new Map(modelIds.map((id) => [id, []]));
  const tasks = [];
  for (const modelId of modelIds) {
    for (const testCase of scenario.cases) {
      tasks.push({ modelId, testCase });
    }
  }

  let totalInputTokens = 0;
  let totalOutputTokens = 0;
  let totalCostUsd = 0;
  let costMeasuredCount = 0;
  let completedCells = 0;
  let failedCells = 0;
  let judgeCalls = 0;

  await runPool(
    tasks,
    concurrency,
    async ({ modelId, testCase }) => {
      if (signal?.aborted) return;

      const cellStart = now();
      const timed = createTimedSignal(signal, callTimeoutMs);
      let cellEvent;

      try {
        const result = await generateText({
          model: modelId,
          system: variant.systemPrompt,
          prompt: testCase.input,
          maxOutputTokens: EVALS_MAX_OUTPUT_TOKENS,
          maxRetries: 0,
          abortSignal: timed.signal,
          providerOptions: { gateway: { zeroDataRetention: true } },
        });
        timed.cleanup();

        const candidateMs = Math.max(0, now() - cellStart);
        const output = String(result?.text ?? '').trim();
        const candidateStats = readUsageAndCost(modelId, result);

        let judgeVerdict = null;
        let judgeStats = null;

        if (judgeModel && !signal?.aborted) {
          const judgeTimed = createTimedSignal(signal, callTimeoutMs);
          try {
            const judgePrompt = buildJudgePrompt(testCase, output, variant.wordLimit ?? 55);
            const judgeResult = await generateText({
              model: judgeModel.id,
              system: judgePrompt.system,
              prompt: judgePrompt.prompt,
              maxOutputTokens: EVALS_JUDGE_MAX_OUTPUT_TOKENS,
              maxRetries: 0,
              abortSignal: judgeTimed.signal,
              providerOptions: { gateway: { zeroDataRetention: true } },
            });
            judgeCalls += 1;
            judgeVerdict = parseJudgeVerdict(judgeResult?.text ?? '', judgeModel);
            judgeStats = readUsageAndCost(judgeModel.id, judgeResult);
          } catch (judgeErr) {
            judgeVerdict = {
              ok: false,
              pass: false,
              error: classifyCellError(judgeErr, judgeTimed.didTimeout()),
              judgeId: judgeModel.id,
              judgeLabel: judgeModel.label,
            };
          } finally {
            judgeTimed.cleanup();
          }
        }

        const graded = gradeEvalCell(scenario, variant, testCase, output, judgeVerdict);

        const inTok = (candidateStats.usage.inputTokens ?? 0) + (judgeStats?.usage?.inputTokens ?? 0);
        const outTok = (candidateStats.usage.outputTokens ?? 0) + (judgeStats?.usage?.outputTokens ?? 0);
        totalInputTokens += inTok;
        totalOutputTokens += outTok;

        const candidateCostUsd = candidateStats.cost?.usd ?? null;
        const judgeCostUsd = judgeStats?.cost?.usd ?? null;
        if (candidateCostUsd != null) {
          totalCostUsd += candidateCostUsd;
          costMeasuredCount += 1;
        }
        if (judgeCostUsd != null) {
          totalCostUsd += judgeCostUsd;
        }

        completedCells += 1;
        cellEvent = {
          type: 'cell',
          modelId,
          caseId: testCase.id,
          ok: true,
          passed: graded.passed,
          passedChecks: graded.passedChecks,
          totalChecks: graded.totalChecks,
          checks: graded.checks,
          output,
          elapsedMs: candidateMs,
          usage: candidateStats.usage,
          cost: candidateStats.cost,
          ...(judgeVerdict ? { judge: { modelId: judgeModel.id, label: judgeModel.label, pass: judgeVerdict.pass, reason: judgeVerdict.reason || judgeVerdict.error } } : {}),
        };
      } catch (error) {
        timed.cleanup();
        if (signal?.aborted && !timed.didTimeout()) return;
        failedCells += 1;
        cellEvent = {
          type: 'cell',
          modelId,
          caseId: testCase.id,
          ok: false,
          passed: false,
          passedChecks: 0,
          totalChecks: scenario.checkDescriptions.length,
          checks: [],
          output: '',
          elapsedMs: Math.max(0, now() - cellStart),
          usage: { inputTokens: null, outputTokens: null, totalTokens: null },
          cost: null,
          error: classifyCellError(error, timed.didTimeout()),
        };
      }

      if (signal?.aborted) return;
      emit(cellEvent);

      const bucket = modelCells.get(modelId);
      bucket.push(cellEvent);
      if (bucket.length === scenario.cases.length) {
        const okCells = bucket.filter((c) => c.ok);
        const passedCases = bucket.filter((c) => c.ok && c.passed).length;
        const passedChecks = bucket.reduce((sum, c) => sum + (c.passedChecks ?? 0), 0);
        const totalChecks = bucket.reduce((sum, c) => sum + (c.totalChecks ?? 0), 0);
        const avgMs = okCells.length > 0
          ? Math.round(okCells.reduce((sum, c) => sum + (c.elapsedMs ?? 0), 0) / okCells.length)
          : null;
        const totalMs = bucket.reduce((sum, c) => sum + (c.elapsedMs ?? 0), 0);
        const modelInTokens = bucket.reduce((sum, c) => sum + (c.usage?.inputTokens ?? 0), 0);
        const modelOutTokens = bucket.reduce((sum, c) => sum + (c.usage?.outputTokens ?? 0), 0);
        const costCells = bucket.filter((c) => c.cost && typeof c.cost.usd === 'number');
        const modelCostUsd = costCells.length > 0
          ? Math.round(costCells.reduce((sum, c) => sum + c.cost.usd, 0) * 1e12) / 1e12
          : null;
        const costSource = costCells.length === 0
          ? null
          : costCells.every((c) => c.cost.source === 'reported')
            ? 'reported'
            : 'list-price';

        emit({
          type: 'model_done',
          modelId,
          summary: {
            modelId,
            settled: true,
            passedCases,
            totalCases: scenario.cases.length,
            passedChecks,
            totalChecks,
            failedCells: bucket.filter((c) => !c.ok).length,
            avgMs,
            totalMs,
            inputTokens: modelInTokens,
            outputTokens: modelOutTokens,
            totalCostUsd: modelCostUsd,
            costSource,
          },
        });
      }
    },
    signal,
  );

  if (signal?.aborted) return;

  emit({
    type: 'done',
    totals: {
      elapsedMs: Math.max(0, now() - startedAt),
      modelCount: modelIds.length,
      caseCount: scenario.cases.length,
      completedCells,
      failedCells,
      judgeCalls,
      inputTokens: totalInputTokens,
      outputTokens: totalOutputTokens,
      totalCostUsd: costMeasuredCount > 0 ? Math.round(totalCostUsd * 1e12) / 1e12 : null,
    },
  });
}
