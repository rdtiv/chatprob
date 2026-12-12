// Pure client-side session reducer and NDJSON stream parser for Lab 7 (Evals).

import { EVAL_MODEL_IDS, defaultEvalModelIds } from './evalsCatalog.js';
import { getEvalScenario, resolveEvalVariant } from './evalsScenarios.js';

export function cellKey(modelId, caseId) {
  return `${modelId}::${caseId}`;
}

export function initialEvalsSession() {
  return {
    scenarioId: null,
    variantId: null,
    selectedModelIds: defaultEvalModelIds(),
    status: 'idle', // idle | running | done | stopped | error
    stopReason: null, // null | 'user' | 'timeout' | 'truncated'
    runModels: [],
    cells: {},
    summaries: {},
    totals: null,
    request: null,
    judgeModel: null,
    selectedCell: null, // { modelId, caseId }
    sortBy: 'order', // order | score | speed | cost
    error: null,
  };
}

export function isEvalsSessionDirty(session) {
  return Boolean(session?.scenarioId);
}

export function selectEvalScenario(session, scenarioId) {
  const scenario = getEvalScenario(scenarioId);
  if (!scenario) return session;
  return {
    ...initialEvalsSession(),
    scenarioId: scenario.id,
    variantId: scenario.defaultVariantId,
    selectedModelIds: session?.selectedModelIds?.length ? [...session.selectedModelIds] : defaultEvalModelIds(),
  };
}

export function resetEvalsToPicker(session) {
  return {
    ...initialEvalsSession(),
    selectedModelIds: session?.selectedModelIds?.length ? [...session.selectedModelIds] : defaultEvalModelIds(),
  };
}

export function toggleEvalModel(session, modelId) {
  if (!EVAL_MODEL_IDS.includes(modelId)) return session;
  const current = session.selectedModelIds || [];
  const exists = current.includes(modelId);
  if (exists && current.length <= 1) return session; // keep at least one model selected
  const nextSet = new Set(exists ? current.filter((id) => id !== modelId) : [...current, modelId]);
  const ordered = EVAL_MODEL_IDS.filter((id) => nextSet.has(id));
  return { ...session, selectedModelIds: ordered };
}

export function applyEvalModelPreset(session, modelIds) {
  const allowed = new Set(EVAL_MODEL_IDS);
  const picked = EVAL_MODEL_IDS.filter((id) => modelIds.includes(id) && allowed.has(id));
  if (picked.length === 0) return session;
  return { ...session, selectedModelIds: picked };
}

export function setEvalVariant(session, variantId) {
  const scenario = getEvalScenario(session.scenarioId);
  const variant = resolveEvalVariant(scenario, variantId);
  if (!variant) return session;
  return { ...session, variantId: variant.id };
}

export function setEvalSort(session, sortBy) {
  if (!['order', 'score', 'speed', 'cost'].includes(sortBy)) return session;
  return { ...session, sortBy };
}

export function selectEvalCell(session, modelId, caseId) {
  if (!modelId || !caseId) return { ...session, selectedCell: null };
  return { ...session, selectedCell: { modelId, caseId } };
}

export function beginEvalRun(session, overrides = {}) {
  const scenario = getEvalScenario(overrides.scenarioId ?? session.scenarioId);
  if (!scenario) return session;
  const variant = resolveEvalVariant(scenario, overrides.variantId ?? session.variantId);
  const rawModels = overrides.modelIds ?? session.selectedModelIds;
  const modelIds = EVAL_MODEL_IDS.filter((id) => rawModels.includes(id));
  const activeModels = modelIds.length > 0 ? modelIds : defaultEvalModelIds();

  return {
    ...session,
    scenarioId: scenario.id,
    variantId: variant.id,
    selectedModelIds: activeModels,
    status: 'running',
    stopReason: null,
    runModels: activeModels,
    cells: {},
    summaries: {},
    totals: null,
    request: null,
    judgeModel: null,
    selectedCell: null,
    error: null,
  };
}

function pickAutoInspectCell(runModels, cases, cells) {
  // Prefer the first failing or errored cell so the learner immediately sees
  // why a check failed; otherwise fall back to the first completed cell.
  let firstDone = null;
  for (const modelId of runModels) {
    for (const c of cases) {
      const cell = cells[cellKey(modelId, c.id)];
      if (!cell) continue;
      if (!firstDone) firstDone = { modelId, caseId: c.id };
      if (!cell.ok || cell.passed !== true) {
        return { modelId, caseId: c.id };
      }
    }
  }
  return firstDone;
}

export function applyEvalEvent(session, event) {
  if (!event || typeof event !== 'object') return session;

  if (event.type === 'start') {
    return {
      ...session,
      status: 'running',
      stopReason: null,
      runModels: Array.isArray(event.modelIds) && event.modelIds.length ? event.modelIds : session.runModels,
      request: event.request ?? session.request,
      judgeModel: event.judgeModel ?? null,
    };
  }

  if (event.type === 'cell') {
    const key = cellKey(event.modelId, event.caseId);
    const nextCells = {
      ...session.cells,
      [key]: event,
    };
    return {
      ...session,
      cells: nextCells,
    };
  }

  if (event.type === 'model_done') {
    return {
      ...session,
      summaries: {
        ...session.summaries,
        [event.modelId]: event.summary,
      },
    };
  }

  if (event.type === 'done') {
    const scenario = getEvalScenario(session.scenarioId);
    const autoCell = session.selectedCell
      ?? (scenario ? pickAutoInspectCell(session.runModels, scenario.cases, session.cells) : null);
    const timedOut = Boolean(event.timedOut || event.totals?.timedOut);
    return {
      ...session,
      status: 'done',
      stopReason: timedOut ? 'timeout' : null,
      totals: event.totals ?? null,
      selectedCell: autoCell,
    };
  }

  if (event.type === 'error') {
    return {
      ...session,
      status: 'error',
      stopReason: null,
      error: event.message || 'The eval did not finish. Try again.',
    };
  }

  return session;
}

export function stopEvalRun(session, reason = 'user') {
  if (session.status !== 'running') return session;
  const scenario = getEvalScenario(session.scenarioId);
  const autoCell = session.selectedCell
    ?? (scenario ? pickAutoInspectCell(session.runModels, scenario.cases, session.cells) : null);
  return {
    ...session,
    status: 'stopped',
    stopReason: reason,
    selectedCell: autoCell,
  };
}

export function failEvalRun(session, message) {
  return {
    ...session,
    status: 'error',
    stopReason: null,
    error: message || 'The eval did not finish. Try again.',
  };
}

export async function readEvalsStream(stream, onEvent, { signal } = {}) {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  const flushLine = (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    let parsed;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      // ignore malformed trailing fragments
      return;
    }
    // Call outside the JSON-parse try so callback or reducer errors are never swallowed.
    onEvent(parsed);
  };

  try {
    while (true) {
      if (signal?.aborted) break;
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';
      for (const line of lines) {
        flushLine(line);
      }
    }
    buffer += decoder.decode();
    if (buffer.trim()) flushLine(buffer);
  } finally {
    try {
      reader.releaseLock();
    } catch {
      // ignore release errors
    }
  }
}
