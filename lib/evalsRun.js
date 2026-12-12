// Server-side streaming runner for Lab 7 (Evals).
// Runs one allowlisted scenario across 1 to 10 allowlisted Vercel AI Gateway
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
  buildJevJudgeQuestions,
  buildJevJudgeRequest,
  buildJudgePrompt,
  buildJudgeSystemPrompt,
  getEvalScenario,
  gradeEvalCell,
  judgeModelForVariant,
  parseJevJudgeVerdict,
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

export const EVALS_MAX_OUTPUT_TOKENS = 4500;
export const EVALS_JUDGE_MAX_OUTPUT_TOKENS = 1000;
export const EVALS_CALL_TIMEOUT_MS = 38_000;
export const EVALS_JUDGE_TIMEOUT_MS = 14_000;
export const EVALS_RUN_DEADLINE_MS = 54_000;
export const EVALS_CONCURRENCY = 30;
export const EVALS_RETRY_MIN_REMAINING_MS = 4_000;
export const EVALS_RETRY_BASE_MS = 250;

function providerOptionsForModel(modelId) {
  const base = { gateway: { zeroDataRetention: true } };
  if (typeof modelId === 'string' && modelId.startsWith('google/')) {
    return {
      ...base,
      google: { thinkingConfig: { thinkingLevel: 'low' } },
    };
  }
  return base;
}

const ALLOWED_BODY_KEYS = new Set(['scenarioId', 'variantId', 'modelIds']);
const FORBIDDEN_SPEC_KEYS = ['prompt', 'systemPrompt', 'system', 'cases', 'rubric', 'checks', 'judgeModel', 'messages'];

function finiteOrNull(value) {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function roundUsd(value) {
  return Math.round(value * 1e12) / 1e12;
}

function truncateEcho(value, max = 64) {
  const s = String(value ?? '');
  return s.length > max ? `${s.slice(0, max)}…` : s;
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
      return { ok: false, status: 400, error: `Unknown request field: ${truncateEcho(key)}.` };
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
        return { ok: false, status: 400, error: `Model is not on the allowlist: ${truncateEcho(id)}.` };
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

export function plannedEvalCallCount(scenario, variant, modelIds) {
  if (!scenario || !Array.isArray(modelIds)) return 1;
  const cells = modelIds.length * scenario.cases.length;
  const judgeMultiplier = judgeModelForVariant(variant) ? 2 : 1;
  return Math.max(1, cells * judgeMultiplier);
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

function isRetryableGatewayError(error) {
  const status = error?.statusCode ?? error?.status;
  return status === 429 || (typeof status === 'number' && status >= 500 && status < 600);
}

function waitWithSignal(ms, signal) {
  if (ms <= 0 || signal?.aborted) return Promise.resolve();
  return new Promise((resolve) => {
    const onAbort = () => {
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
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
  const providerOptionsByModel = {};
  for (const modelId of modelIds) {
    const opts = providerOptionsForModel(modelId);
    if (Object.keys(opts).length > 1) {
      providerOptionsByModel[modelId] = opts;
    }
  }

  const judgeDetails = !judgeModel
    ? {}
    : judgeModel.kind === 'decision'
      ? {
          judgeMethod: 'Vercel AI Gateway (ai.experimental_evaluate)',
          judgeModel: judgeModel.id,
          judgeQuestions: buildJevJudgeQuestions(variant.wordLimit ?? 65),
        }
      : {
          judgeMethod: 'Vercel AI Gateway (ai.generateText)',
          judgeModel: judgeModel.id,
          judgeSystem: buildJudgeSystemPrompt(variant.wordLimit ?? 65),
          judgeMaxOutputTokens: EVALS_JUDGE_MAX_OUTPUT_TOKENS,
        };

  return {
    gateway: 'Vercel AI Gateway (ai.generateText)',
    scenarioId: scenario.id,
    variantId: variant.id,
    models: modelIds,
    system: variant.systemPrompt,
    maxOutputTokens: EVALS_MAX_OUTPUT_TOKENS,
    providerOptions: { gateway: { zeroDataRetention: true } },
    ...(Object.keys(providerOptionsByModel).length > 0 ? { providerOptionsByModel } : {}),
    cases: scenario.cases.map((c) => ({
      id: c.id,
      title: c.title,
      prompt: c.input,
      ...(judgeModel && c.expected?.judgeRubric ? { judgeGradingNotes: c.expected.judgeRubric } : {}),
    })),
    checks: scenario.checkDescriptions.map((c) => ({ id: c.id, label: c.label, kind: c.kind })),
    ...judgeDetails,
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
    evaluate,
    signal,
    emit,
    now = Date.now,
    callTimeoutMs = EVALS_CALL_TIMEOUT_MS,
    judgeTimeoutMs = EVALS_JUDGE_TIMEOUT_MS,
    runDeadlineMs = EVALS_RUN_DEADLINE_MS,
    concurrency = EVALS_CONCURRENCY,
    retryDelayMs = EVALS_RETRY_BASE_MS,
    retryMinRemainingMs = EVALS_RETRY_MIN_REMAINING_MS,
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
  if (judgeModel?.kind === 'decision' && typeof evaluate !== 'function') {
    throw new TypeError('evaluate is required for decision judge variants');
  }
  const startedAt = now();
  const deadlineAt = runDeadlineMs > 0 ? startedAt + runDeadlineMs : Number.POSITIVE_INFINITY;

  // Run-level AbortController tied to both client abort and the server deadline
  // so long runs always flush a clean partial `done` before Vercel's 60s cutoff.
  const runController = new AbortController();
  let runTimedOut = false;
  const onClientAbort = () => runController.abort();
  if (signal) {
    if (signal.aborted) {
      runController.abort();
    } else {
      signal.addEventListener('abort', onClientAbort, { once: true });
    }
  }
  const deadlineTimer = runDeadlineMs > 0 && Number.isFinite(runDeadlineMs)
    ? setTimeout(() => {
        runTimedOut = true;
        runController.abort();
      }, runDeadlineMs)
    : null;

  const remainingMs = () => (Number.isFinite(deadlineAt) ? Math.max(0, deadlineAt - now()) : Number.POSITIVE_INFINITY);
  // On judged scenarios, cap candidate call timeout so candidate + judge can
  // both complete inside the overall run deadline.
  const effectiveCandidateTimeoutMs = judgeModel
    && Number.isFinite(runDeadlineMs)
    && runDeadlineMs > judgeTimeoutMs + 2_000
    ? Math.min(callTimeoutMs, runDeadlineMs - judgeTimeoutMs - 2_000)
    : callTimeoutMs;

  async function invokeWithOneRetry(callArgs, perCallTimeoutMs, invoker = generateText, onAttempt = null) {
    let attempt = 0;
    while (true) {
      const left = remainingMs();
      if (left <= 0 || runController.signal.aborted) {
        const abortErr = new Error('Run deadline reached');
        abortErr.name = 'AbortError';
        throw abortErr;
      }
      // `runController.signal` enforces the run-level deadline cleanly (`runTimedOut = true`),
      // while `perCallTimeoutMs` enforces the per-call budget (`didTimeout() = true`) without
      // racing ahead of `deadlineTimer`.
      const timed = createTimedSignal(runController.signal, perCallTimeoutMs);
      try {
        if (onAttempt) onAttempt();
        const res = await invoker({
          ...callArgs,
          maxRetries: 0,
          abortSignal: timed.signal,
          providerOptions: providerOptionsForModel(callArgs.model),
        });
        timed.cleanup();
        return res;
      } catch (err) {
        const didTimeout = timed.didTimeout();
        timed.cleanup();
        if (
          attempt === 0
          && !didTimeout
          && !runController.signal.aborted
          && !signal?.aborted
          && isRetryableGatewayError(err)
          && remainingMs() >= retryMinRemainingMs
        ) {
          attempt += 1;
          const jitter = retryDelayMs > 0 ? Math.round(retryDelayMs * (0.75 + Math.random() * 0.5)) : 0;
          await waitWithSignal(jitter, runController.signal);
          if (runController.signal.aborted || signal?.aborted) throw err;
          continue;
        }
        err._evalTimedOut = didTimeout;
        throw err;
      }
    }
  }

  try {
    if (signal?.aborted) return;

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
    const emittedKeys = new Set();
    const settledModels = new Set();
    // Interleave across models so every model makes progress even under tighter concurrency.
    const tasks = [];
    for (const testCase of scenario.cases) {
      for (const modelId of modelIds) {
        tasks.push({ modelId, testCase });
      }
    }

    let totalInputTokens = 0;
    let totalOutputTokens = 0;
    let totalCandidateCostUsd = 0;
    let totalJudgeCostUsd = 0;
    let candidateCostMeasuredCount = 0;
    let judgeCostMeasuredCount = 0;
    let completedCells = 0;
    let failedCells = 0;
    let ungradedJudgeCells = 0;
    let judgeCalls = 0;
    let candidateAttempts = 0;
    let judgeAttempts = 0;

    function buildModelDoneSummary(modelId, bucket) {
      const okCells = bucket.filter((c) => c.ok);
      const gradedCells = bucket.filter((c) => c.ok && typeof c.passed === 'boolean');
      const passedCases = gradedCells.filter((c) => c.passed === true).length;
      const errorCases = scenario.cases.length - gradedCells.length;
      const passedChecks = bucket.reduce((sum, c) => sum + (c.passedChecks ?? 0), 0);
      const totalChecks = bucket.reduce((sum, c) => sum + (c.totalChecks ?? 0), 0);
      const avgMs = okCells.length > 0
        ? Math.round(okCells.reduce((sum, c) => sum + (c.elapsedMs ?? 0), 0) / okCells.length)
        : null;
      const totalMs = bucket.reduce((sum, c) => sum + (c.elapsedMs ?? 0), 0);
      const modelInTokens = bucket.reduce((sum, c) => sum + (c.usage?.inputTokens ?? 0), 0);
      const modelOutTokens = bucket.reduce((sum, c) => sum + (c.usage?.outputTokens ?? 0), 0);
      const judgeInTokens = bucket.reduce((sum, c) => sum + (c.judge?.usage?.inputTokens ?? 0), 0);
      const judgeOutTokens = bucket.reduce((sum, c) => sum + (c.judge?.usage?.outputTokens ?? 0), 0);
      const costCells = bucket.filter((c) => c.cost && typeof c.cost.usd === 'number');
      const modelCostUsd = costCells.length > 0
        ? roundUsd(costCells.reduce((sum, c) => sum + c.cost.usd, 0))
        : null;
      const judgeCostCells = bucket.filter((c) => c.judge?.cost && typeof c.judge.cost.usd === 'number');
      const modelJudgeCostUsd = judgeCostCells.length > 0
        ? roundUsd(judgeCostCells.reduce((sum, c) => sum + c.judge.cost.usd, 0))
        : null;
      const costComplete = costCells.length === scenario.cases.length;
      const costSource = costCells.length === 0
        ? null
        : costCells.every((c) => c.cost.source === 'reported')
          ? 'reported'
          : 'list-price';

      return {
        modelId,
        settled: true,
        passedCases,
        gradedCases: gradedCells.length,
        errorCases,
        totalCases: scenario.cases.length,
        passedChecks,
        totalChecks,
        failedCells: bucket.filter((c) => !c.ok).length,
        avgMs,
        totalMs,
        inputTokens: modelInTokens,
        outputTokens: modelOutTokens,
        judgeTokens: judgeInTokens + judgeOutTokens,
        totalCostUsd: modelCostUsd,
        costComplete,
        judgeCostUsd: modelJudgeCostUsd,
        costSource,
      };
    }

    await runPool(
      tasks,
      concurrency,
      async ({ modelId, testCase }) => {
        if (runController.signal.aborted || signal?.aborted) return;

        const cellStart = now();
        let cellEvent;

        try {
          const result = await invokeWithOneRetry(
            {
              model: modelId,
              system: variant.systemPrompt,
              prompt: testCase.input,
              maxOutputTokens: EVALS_MAX_OUTPUT_TOKENS,
            },
            effectiveCandidateTimeoutMs,
            generateText,
            () => { candidateAttempts += 1; },
          );

          const candidateMs = Math.max(0, now() - cellStart);
          const output = String(result?.text ?? '').trim();
          const candidateStats = readUsageAndCost(modelId, result);

          let judgeVerdict = null;
          let judgeStats = null;

          if (judgeModel && !runController.signal.aborted && !signal?.aborted) {
            judgeCalls += 1;
            try {
              const wordLimit = variant.wordLimit ?? 65;
              if (judgeModel.kind === 'decision') {
                const jevRequest = buildJevJudgeRequest(testCase, output, wordLimit);
                const judgeResult = await invokeWithOneRetry(
                  jevRequest,
                  judgeTimeoutMs,
                  evaluate,
                  () => { judgeAttempts += 1; },
                );
                judgeVerdict = parseJevJudgeVerdict(judgeResult, judgeModel);
                judgeStats = readUsageAndCost(judgeModel.id, judgeResult);
              } else {
                const judgePrompt = buildJudgePrompt(testCase, output, wordLimit);
                const judgeResult = await invokeWithOneRetry(
                  {
                    model: judgeModel.id,
                    system: judgePrompt.system,
                    prompt: judgePrompt.prompt,
                    maxOutputTokens: EVALS_JUDGE_MAX_OUTPUT_TOKENS,
                  },
                  judgeTimeoutMs,
                  generateText,
                  () => { judgeAttempts += 1; },
                );
                judgeVerdict = parseJudgeVerdict(judgeResult?.text ?? '', judgeModel);
                judgeStats = readUsageAndCost(judgeModel.id, judgeResult);
              }
            } catch (judgeErr) {
              if (signal?.aborted) return;
              judgeVerdict = {
                ok: false,
                pass: null,
                error: runTimedOut
                  ? 'Judge skipped because the run hit its time limit (excluded from score).'
                  : `${classifyCellError(judgeErr, Boolean(judgeErr?._evalTimedOut))} (excluded from score).`,
                judgeId: judgeModel.id,
                judgeLabel: judgeModel.label,
              };
            }
          }

          if (signal?.aborted) return;

          const graded = gradeEvalCell(scenario, variant, testCase, output, judgeVerdict);
          if (graded.ungradedChecks > 0) ungradedJudgeCells += 1;

          const inTok = (candidateStats.usage.inputTokens ?? 0) + (judgeStats?.usage?.inputTokens ?? 0);
          const outTok = (candidateStats.usage.outputTokens ?? 0) + (judgeStats?.usage?.outputTokens ?? 0);
          totalInputTokens += inTok;
          totalOutputTokens += outTok;

          const candidateCostUsd = candidateStats.cost?.usd ?? null;
          const judgeCostUsd = judgeStats?.cost?.usd ?? null;
          if (candidateCostUsd != null) {
            totalCandidateCostUsd += candidateCostUsd;
            candidateCostMeasuredCount += 1;
          }
          if (judgeCostUsd != null) {
            totalJudgeCostUsd += judgeCostUsd;
            judgeCostMeasuredCount += 1;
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
            ungradedChecks: graded.ungradedChecks,
            checks: graded.checks,
            output,
            elapsedMs: candidateMs,
            usage: candidateStats.usage,
            cost: candidateStats.cost,
            ...(judgeVerdict
              ? {
                  judge: {
                    modelId: judgeModel.id,
                    label: judgeModel.label,
                    kind: judgeModel.kind ?? 'llm',
                    ok: judgeVerdict.ok,
                    pass: judgeVerdict.pass,
                    reason: judgeVerdict.reason || judgeVerdict.error,
                    ...(judgeVerdict.scores ? { scores: judgeVerdict.scores } : {}),
                    usage: judgeStats?.usage ?? null,
                    cost: judgeStats?.cost ?? null,
                  },
                }
              : {}),
          };
        } catch (error) {
          if (signal?.aborted) return;
          if (runTimedOut && !error?._evalTimedOut) return;
          failedCells += 1;
          cellEvent = {
            type: 'cell',
            modelId,
            caseId: testCase.id,
            ok: false,
            timedOut: Boolean(error?._evalTimedOut),
            passed: null,
            passedChecks: 0,
            totalChecks: 0,
            ungradedChecks: scenario.checkDescriptions.length,
            checks: [],
            output: '',
            elapsedMs: Math.max(0, now() - cellStart),
            usage: { inputTokens: null, outputTokens: null, totalTokens: null },
            cost: null,
            error: classifyCellError(error, Boolean(error?._evalTimedOut)),
          };
        }

        if (signal?.aborted) return;
        emittedKeys.add(`${modelId}::${testCase.id}`);
        emit(cellEvent);

        const bucket = modelCells.get(modelId);
        bucket.push(cellEvent);
        if (bucket.length === scenario.cases.length && !settledModels.has(modelId)) {
          settledModels.add(modelId);
          emit({
            type: 'model_done',
            modelId,
            summary: buildModelDoneSummary(modelId, bucket),
          });
        }
      },
      runController.signal,
    );

    if (signal?.aborted) return;

    // Emit explicit timed-out cell records and model summaries for any tasks
    // dropped or never started when the run hit its deadline, so partial rows
    // never display inflated scores like "2/2" as perfect.
    for (const { modelId, testCase } of tasks) {
      const key = `${modelId}::${testCase.id}`;
      if (emittedKeys.has(key)) continue;
      emittedKeys.add(key);
      failedCells += 1;
      const droppedCell = {
        type: 'cell',
        modelId,
        caseId: testCase.id,
        ok: false,
        timedOut: true,
        passed: null,
        passedChecks: 0,
        totalChecks: 0,
        ungradedChecks: scenario.checkDescriptions.length,
        checks: [],
        output: '',
        elapsedMs: Math.max(0, now() - startedAt),
        usage: { inputTokens: null, outputTokens: null, totalTokens: null },
        cost: null,
        error: 'Run hit the time limit before this cell finished.',
      };
      emit(droppedCell);
      modelCells.get(modelId).push(droppedCell);
    }

    for (const modelId of modelIds) {
      if (settledModels.has(modelId)) continue;
      settledModels.add(modelId);
      emit({
        type: 'model_done',
        modelId,
        summary: buildModelDoneSummary(modelId, modelCells.get(modelId)),
      });
    }

    const totalExpectedCells = tasks.length;
    const settledCells = completedCells + failedCells;
    const partial = runTimedOut || settledCells < totalExpectedCells;
    const costMeasuredCount = candidateCostMeasuredCount + judgeCostMeasuredCount;
    const totalCostUsd = costMeasuredCount > 0 ? roundUsd(totalCandidateCostUsd + totalJudgeCostUsd) : null;
    const totalCostComplete = costMeasuredCount > 0
      && completedCells === totalExpectedCells
      && candidateCostMeasuredCount === completedCells
      && (!judgeModel || judgeCostMeasuredCount === judgeCalls);

    emit({
      type: 'done',
      partial,
      timedOut: runTimedOut,
      totals: {
        elapsedMs: Math.max(0, now() - startedAt),
        modelCount: modelIds.length,
        caseCount: scenario.cases.length,
        expectedCells: totalExpectedCells,
        completedCells,
        failedCells,
        ungradedJudgeCells,
        judgeCalls,
        candidateAttempts,
        judgeAttempts,
        inputTokens: totalInputTokens,
        outputTokens: totalOutputTokens,
        candidateCostUsd: candidateCostMeasuredCount > 0 ? roundUsd(totalCandidateCostUsd) : null,
        judgeCostUsd: judgeCostMeasuredCount > 0 ? roundUsd(totalJudgeCostUsd) : null,
        totalCostUsd,
        totalCostComplete,
        partial,
        timedOut: runTimedOut,
      },
    });
  } finally {
    if (deadlineTimer) clearTimeout(deadlineTimer);
    if (signal) signal.removeEventListener('abort', onClientAbort);
  }
}
