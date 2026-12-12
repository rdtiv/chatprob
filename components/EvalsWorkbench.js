import { forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import { FollowProvider, FollowTail, useStreamFollow } from './useStreamFollow';
import LabIntro from './lab/LabIntro';
import ExampleCards from './lab/ExampleCards';
import LabCrumb from './lab/LabCrumb';
import ExampleHead from './lab/ExampleHead';
import RunButton from './lab/RunButton';
import Receipt from './lab/Receipt';
import ExactRequest from './lab/ExactRequest';
import ChangeSomething from './lab/ChangeSomething';
import NextLab from './lab/NextLab';
import { createStartGuard } from '../lib/startGuard';
import { RUN_LABELS } from '../lib/coachCopy';
import { readApiError } from '../lib/rateLimit';
import { formatTokenSummary } from '../lib/usage';
import {
  EVAL_MODELS,
  EVAL_MODEL_PRESETS,
  formatEvalCost,
  formatEvalMs,
  formatEvalPriceTag,
  getEvalModel,
} from '../lib/evalsCatalog';
import {
  EVAL_EXAMPLE_CARDS,
  EVAL_SCENARIOS,
  evalChangeChips,
  getEvalScenario,
  judgeModelForVariant,
  rankModelSummaries,
  resolveEvalVariant,
  summarizeEvalRun,
} from '../lib/evalsScenarios';
import {
  applyEvalEvent,
  applyEvalModelPreset,
  beginEvalRun,
  cellKey,
  failEvalRun,
  initialEvalsSession,
  isEvalsSessionDirty,
  readEvalsStream,
  resetEvalsToPicker,
  selectEvalCell,
  selectEvalScenario,
  setEvalSort,
  stopEvalRun,
  toggleEvalModel,
} from '../lib/evalsSession';

const SORT_OPTIONS = [
  { id: 'order', label: 'Model order' },
  { id: 'score', label: 'Pass rate' },
  { id: 'speed', label: 'Speed' },
  { id: 'cost', label: 'Cost' },
];

function formatJsonPretty(value) {
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value ?? '');
  }
}

function liveModelSummary(modelId, cases, cells, settledSummary, runFinished = false) {
  if (settledSummary) return settledSummary;
  const bucket = cases
    .map((c) => cells[cellKey(modelId, c.id)])
    .filter(Boolean);
  const okCells = bucket.filter((c) => c.ok);
  const gradedCells = bucket.filter((c) => c.ok && typeof c.passed === 'boolean');
  const passedCases = gradedCells.filter((c) => c.passed === true).length;
  const errorCases = runFinished
    ? cases.length - gradedCells.length
    : bucket.length - gradedCells.length;
  const passedChecks = bucket.reduce((sum, c) => sum + (c.passedChecks ?? 0), 0);
  const totalChecks = bucket.reduce((sum, c) => sum + (c.totalChecks ?? 0), 0);
  const avgMs = okCells.length > 0
    ? Math.round(okCells.reduce((sum, c) => sum + (c.elapsedMs ?? 0), 0) / okCells.length)
    : null;
  const costCells = bucket.filter((c) => c.cost && typeof c.cost.usd === 'number');
  const totalCostUsd = costCells.length > 0
    ? Math.round(costCells.reduce((sum, c) => sum + c.cost.usd, 0) * 1e12) / 1e12
    : null;
  const judgeCostCells = bucket.filter((c) => c.judge?.cost && typeof c.judge.cost.usd === 'number');
  const judgeCostUsd = judgeCostCells.length > 0
    ? Math.round(judgeCostCells.reduce((sum, c) => sum + c.judge.cost.usd, 0) * 1e12) / 1e12
    : null;

  return {
    modelId,
    settled: false,
    completedCases: bucket.length,
    gradedCases: gradedCells.length,
    errorCases,
    passedCases,
    totalCases: cases.length,
    passedChecks,
    totalChecks,
    failedCells: bucket.filter((c) => !c.ok).length,
    avgMs,
    totalCostUsd,
    costComplete: costCells.length === cases.length,
    judgeCostUsd,
  };
}

function cellBadge(cell, isRunning) {
  if (!cell) {
    if (isRunning) return { kind: 'pending', text: '…', aria: 'Waiting for model reply' };
    return { kind: 'skipped', text: '—', aria: 'Not run' };
  }
  if (!cell.ok) return { kind: 'error', text: 'Error', aria: 'Model call failed, not graded' };
  if (cell.passed === null) {
    return {
      kind: 'ungraded',
      text: `${cell.passedChecks}/${cell.totalChecks}*`,
      aria: `Passed ${cell.passedChecks} of ${cell.totalChecks} code checks; judge grade unavailable`,
    };
  }
  if (cell.passed) {
    return {
      kind: 'pass',
      text: `✓ ${cell.passedChecks}/${cell.totalChecks}`,
      aria: `Passed ${cell.passedChecks} of ${cell.totalChecks} checks`,
    };
  }
  const kind = cell.passedChecks > 0 ? 'partial' : 'fail';
  return {
    kind,
    text: `${cell.passedChecks}/${cell.totalChecks}`,
    aria: `Passed ${cell.passedChecks} of ${cell.totalChecks} checks`,
  };
}

const EvalsWorkbench = forwardRef(function EvalsWorkbench(
  { hidden = false, onDirtyChange, onOpenLab, onHome },
  ref,
) {
  const [session, setSession] = useState(() => initialEvalsSession());
  const scrollerRef = useRef(null);
  const runRowRef = useRef(null);
  const inspectorRef = useRef(null);
  const inspectorHeadingRef = useRef(null);
  const abortRef = useRef(null);
  const runIdRef = useRef(0);
  const [allowStart] = useState(() => createStartGuard());

  const scenario = session.scenarioId ? getEvalScenario(session.scenarioId) : null;
  const variant = scenario ? resolveEvalVariant(scenario, session.variantId) : null;
  const exampleIndex = scenario ? EVAL_SCENARIOS.findIndex((item) => item.id === scenario.id) : null;
  const loading = session.status === 'running';
  const hasRun = session.runModels.length > 0;
  const judgeModel = session.judgeModel ?? judgeModelForVariant(variant);

  const follow = useStreamFollow(scrollerRef, { live: loading });

  useEffect(() => () => {
    abortRef.current?.abort();
    runIdRef.current += 1;
  }, []);

  const reset = useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    runIdRef.current += 1;
    setSession((prev) => resetEvalsToPicker(prev));
  }, []);

  useImperativeHandle(ref, () => ({ reset }), [reset]);

  useEffect(() => {
    onDirtyChange?.(isEvalsSessionDirty(session));
  }, [session, onDirtyChange]);

  const pick = useCallback((id) => {
    if (loading) return;
    setSession((prev) => selectEvalScenario(prev, id));
  }, [loading]);

  const handleSelectCell = useCallback((modelId, caseId) => {
    setSession((prev) => selectEvalCell(prev, modelId, caseId));
    requestAnimationFrame(() => {
      const el = inspectorRef.current;
      const scroller = scrollerRef.current;
      if (!el || !scroller) return;
      const sBox = scroller.getBoundingClientRect();
      const eBox = el.getBoundingClientRect();
      const bottomClear = scroller.hasAttribute('data-new-below') ? 68 : 16;
      const fullyClear = eBox.top >= sBox.top + 12 && eBox.bottom <= sBox.bottom - bottomClear;
      if (!fullyClear) {
        follow.reveal(el, scroller.hasAttribute('data-new-below') ? 'start' : 'nearest');
      }
      inspectorHeadingRef.current?.focus({ preventScroll: true });
    });
  }, [follow]);

  const stopRun = useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    runIdRef.current += 1;
    setSession((prev) => stopEvalRun(prev, 'user'));
    // Stop button unmounts as soon as loading flips false; return keyboard focus to Run.
    requestAnimationFrame(() => {
      runRowRef.current?.querySelector('.lab-run-button')?.focus();
    });
  }, []);

  const startRun = useCallback(async (overrides = {}) => {
    if (!scenario && !overrides.scenarioId) return;
    if (!allowStart()) return;

    const targetScenarioId = overrides.scenarioId ?? session.scenarioId;
    const targetScenario = getEvalScenario(targetScenarioId);
    if (!targetScenario) return;
    const targetVariant = resolveEvalVariant(targetScenario, overrides.variantId ?? session.variantId);
    const targetModelIds = overrides.modelIds ?? session.selectedModelIds;

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const runId = runIdRef.current + 1;
    runIdRef.current = runId;

    setSession((prev) => beginEvalRun(prev, {
      scenarioId: targetScenario.id,
      variantId: targetVariant.id,
      modelIds: targetModelIds,
    }));

    try {
      const response = await fetch('/api/evals', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          scenarioId: targetScenario.id,
          variantId: targetVariant.id,
          modelIds: targetModelIds,
        }),
        signal: controller.signal,
      });

      if (runIdRef.current !== runId) return;

      if (!response.ok || !response.body) {
        const message = await readApiError(response, 'The eval could not start. Try again.');
        if (runIdRef.current !== runId || controller.signal.aborted) return;
        setSession((prev) => failEvalRun(prev, message));
        return;
      }

      await readEvalsStream(
        response.body,
        (event) => {
          if (runIdRef.current !== runId) return;
          setSession((prev) => applyEvalEvent(prev, event));
        },
        { signal: controller.signal },
      );

      if (runIdRef.current !== runId) return;
      // If the stream closed without a final `done` or `error` event (e.g.
      // server cutoff or dropped connection), surface an explicit timeout notice.
      setSession((prev) => (prev.status === 'running' ? stopEvalRun(prev, 'truncated') : prev));
    } catch (error) {
      if (runIdRef.current !== runId) return;
      if (controller.signal.aborted || error?.name === 'AbortError') {
        setSession((prev) => stopEvalRun(prev, 'user'));
        return;
      }
      setSession((prev) => failEvalRun(prev, 'Could not reach the eval route. Try again.'));
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null;
      }
    }
  }, [allowStart, scenario, session.scenarioId, session.variantId, session.selectedModelIds]);

  const runFinished = session.status === 'done' || session.status === 'stopped';

  const modelRows = useMemo(() => {
    if (!scenario || !hasRun) return [];
    const summaries = session.runModels.map((modelId) =>
      liveModelSummary(modelId, scenario.cases, session.cells, session.summaries[modelId], runFinished),
    );
    return rankModelSummaries(summaries, session.sortBy);
  }, [scenario, hasRun, session.runModels, session.cells, session.summaries, session.sortBy, runFinished]);

  const totalCellsExpected = scenario ? session.runModels.length * scenario.cases.length : 0;
  const settledCellsCount = Object.keys(session.cells).length;
  const gradedCellsCount = Object.values(session.cells).filter((c) => c && c.ok && typeof c.passed === 'boolean').length;
  const progressUnitLabel = gradedCellsCount < settledCellsCount ? 'settled' : 'graded';

  const inspectedCell = useMemo(() => {
    if (!scenario || !session.selectedCell) return null;
    const { modelId, caseId } = session.selectedCell;
    const cell = session.cells[cellKey(modelId, caseId)] ?? null;
    const testCase = scenario.cases.find((c) => c.id === caseId) ?? null;
    const model = getEvalModel(modelId);
    if (!cell || !testCase || !model) return null;
    return { cell, testCase, model };
  }, [scenario, session.selectedCell, session.cells]);

  const takeaway = useMemo(() => {
    if (!scenario || session.status !== 'done') return null;
    const summaries = session.runModels.map((id) =>
      liveModelSummary(id, scenario.cases, session.cells, session.summaries[id], true),
    );
    return summarizeEvalRun(scenario, summaries, session.totals);
  }, [scenario, session.status, session.runModels, session.cells, session.summaries, session.totals]);

  const runBanner = useMemo(() => {
    if (!hasRun || loading) return null;
    if (session.status === 'stopped' && session.stopReason === 'truncated') {
      return `Run ran out of time before all grades came back (${gradedCellsCount} of ${totalCellsExpected} graded).`;
    }
    if (session.status === 'stopped' && session.stopReason === 'user') {
      return `Run stopped (${gradedCellsCount} of ${totalCellsExpected} graded).`;
    }
    if (session.status === 'done' && (session.totals?.timedOut || session.totals?.partial)) {
      return `Run hit the server time limit (${gradedCellsCount} of ${totalCellsExpected} grades came back).`;
    }
    return null;
  }, [hasRun, loading, session.status, session.stopReason, session.totals, gradedCellsCount, totalCellsExpected]);

  // Announce lifecycle transitions only (not every individual cell grade).
  const statusAnnouncement = useMemo(() => {
    if (!scenario || !hasRun) return '';
    if (loading) {
      return `Running eval across ${session.runModels.length} ${session.runModels.length === 1 ? 'model' : 'models'}.`;
    }
    if (session.status === 'done') {
      return session.totals?.timedOut
        ? `Eval ran out of time with ${gradedCellsCount} of ${totalCellsExpected} grades back.`
        : `Eval finished with ${gradedCellsCount} of ${totalCellsExpected} grades back.`;
    }
    if (session.status === 'stopped') {
      return runBanner || 'Eval stopped.';
    }
    return '';
  }, [scenario, hasRun, loading, session.runModels.length, session.status, session.totals, gradedCellsCount, totalCellsExpected, runBanner]);

  const changeChips = useMemo(() => {
    if (!scenario || !variant) return [];
    return evalChangeChips(scenario, variant.id, session.selectedModelIds);
  }, [scenario, variant, session.selectedModelIds]);

  const receiptProps = useMemo(() => {
    const totals = session.totals;
    if (!totals) return null;
    const modelCount = totals.modelCount ?? session.runModels.length;
    const tokenText = (totals.inputTokens || totals.outputTokens)
      ? formatTokenSummary({
          prompt_tokens: totals.inputTokens ?? 0,
          completion_tokens: totals.outputTokens ?? 0,
        })
      : null;
    const logicalModelCalls = (totals.completedCells ?? 0) + (totals.failedCells ?? 0);
    const modelCalls = totals.candidateAttempts ?? logicalModelCalls;
    const judgeCalls = totals.judgeAttempts ?? totals.judgeCalls ?? 0;
    const totalCalls = modelCalls + judgeCalls;
    const retries = Math.max(0, modelCalls - logicalModelCalls)
      + Math.max(0, judgeCalls - (totals.judgeCalls ?? 0));
    const retryNote = retries > 0 ? `, incl. ${retries} ${retries === 1 ? 'retry' : 'retries'}` : '';
    const callBreakdown = judgeCalls > 0
      ? `${totalCalls} calls (${modelCalls} model + ${judgeCalls} judge${retryNote})`
      : `${modelCalls} ${modelCalls === 1 ? 'call' : 'calls'}${retryNote ? ` (${retryNote.slice(2)})` : ''}`;
    const partialSuffix = totals.totalCostComplete === false ? ' (partial)' : '';
    const costText = totals.totalCostUsd != null
      ? totals.judgeCostUsd != null && totals.judgeCostUsd > 0
        ? `${formatEvalCost(totals.totalCostUsd)} (incl. ${formatEvalCost(totals.judgeCostUsd)} judge)${partialSuffix}`
        : `${formatEvalCost(totals.totalCostUsd)}${partialSuffix}`
      : null;
    return {
      model: `${modelCount} ${modelCount === 1 ? 'model' : 'models'} · ${callBreakdown}`,
      time: formatEvalMs(totals.elapsedMs),
      tokens: tokenText,
      cost: costText,
    };
  }, [session.totals, session.runModels.length]);

  const runState = loading ? 'busy' : hasRun ? 'again' : 'idle';
  const candidateCalls = scenario ? session.selectedModelIds.length * scenario.cases.length : 0;
  const hasJudge = Boolean(scenario && variant && judgeModelForVariant(variant));
  const expectedCalls = hasJudge ? candidateCalls * 2 : candidateCalls;

  return (
    <div
      ref={scrollerRef}
      id="mode-panel-evals"
      role="tabpanel"
      aria-labelledby="mode-tab-evals"
      className="decision-workbench evals-workbench"
      hidden={hidden}
    >
      <FollowProvider value={follow.api}>
        <LabIntro labId="evals" compact={Boolean(scenario)} />

        {!scenario ? (
          <>
            <ExampleCards examples={EVAL_EXAMPLE_CARDS} onPick={pick} />
            <NextLab labId="evals" onOpenLab={onOpenLab} onHome={onHome} />
          </>
        ) : (
          <div className="decision-expand">
            <LabCrumb
              onBack={reset}
              index={exampleIndex}
              total={EVAL_SCENARIOS.length}
            />
            <ExampleHead title={scenario.title} blurb={scenario.blurb} />

            {/* 1. The eval definition: prompt, 3 test cases, and explicit checks */}
            <section className="evals-card evals-spec-card" aria-label="Eval test set and grading rules">
              <div className="evals-card-head">
                <h2>The test set</h2>
                <div className="evals-head-tags">
                  <span className="evals-tag">{scenario.graderKind}</span>
                  {variant && variant.id !== scenario.defaultVariantId && (
                    <span className="evals-tag is-variant">{variant.label}</span>
                  )}
                </div>
              </div>

              <div className="evals-prompt-block">
                <span className="evals-sub-label">System prompt sent to every model</span>
                <pre className="evals-prompt-text">{variant?.systemPrompt}</pre>
              </div>

              <div className="evals-cases-grid">
                {scenario.cases.map((c, idx) => (
                  <div key={c.id} className="evals-case-preview">
                    <div className="evals-case-preview-head">
                      <span className="evals-case-num">Case {idx + 1}</span>
                      <span className="evals-case-title">{c.shortLabel}</span>
                    </div>
                    <p className="evals-case-input">{c.input}</p>
                  </div>
                ))}
              </div>

              <div className="evals-checks-strip">
                <span className="evals-sub-label">Checks run on every reply</span>
                <div className="evals-checks-list">
                  {scenario.checkDescriptions.map((check) => (
                    <span
                      key={check.id}
                      className={`evals-check-pill is-${check.kind}`}
                      title={check.detail}
                    >
                      <span className="evals-check-kind">{check.kind === 'judge' ? 'Judge' : 'Code'}</span>
                      <span>
                        {check.kind === 'judge' && judgeModel
                          ? `${check.label} (${judgeModel.label})`
                          : check.label}
                      </span>
                    </span>
                  ))}
                </div>
              </div>

              <p className="evals-watch-for">
                <strong>What to watch for:</strong> {scenario.watchFor}
              </p>
            </section>

            {/* 2. Model selector + primary action */}
            <section className="evals-card evals-models-card" aria-label="Models to evaluate">
              <div className="evals-card-head">
                <h2>
                  Models to compare
                  <span className="evals-count-muted">
                    {' '}({session.selectedModelIds.length} of {EVAL_MODELS.length} · in/out per 1M)
                  </span>
                </h2>
                <div className="evals-presets" role="group" aria-label="Model presets">
                  {EVAL_MODEL_PRESETS.map((preset) => {
                    const active = preset.modelIds.length === session.selectedModelIds.length
                      && preset.modelIds.every((id) => session.selectedModelIds.includes(id));
                    return (
                      <button
                        key={preset.id}
                        type="button"
                        className={`evals-preset-btn${active ? ' is-active' : ''}`}
                        aria-pressed={active}
                        disabled={loading}
                        onClick={() => setSession((prev) => applyEvalModelPreset(prev, preset.modelIds))}
                      >
                        {preset.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="evals-model-pills">
                {EVAL_MODELS.map((model) => {
                  const selected = session.selectedModelIds.includes(model.id);
                  return (
                    <button
                      key={model.id}
                      type="button"
                      className={`evals-model-pill${selected ? ' is-selected' : ''}`}
                      aria-pressed={selected}
                      disabled={loading}
                      onClick={() => setSession((prev) => toggleEvalModel(prev, model.id))}
                    >
                      <span className="evals-model-pill-name">{model.label}</span>
                      <span className="evals-model-pill-family">{model.family}</span>
                      <span
                        className="evals-model-pill-meta"
                        title={`${formatEvalPriceTag(model)} per 1M input/output tokens`}
                      >
                        {formatEvalPriceTag(model)}
                      </span>
                    </button>
                  );
                })}
              </div>

              <div className="evals-run-row" ref={runRowRef}>
                <RunButton
                  labels={RUN_LABELS.evals}
                  state={runState}
                  onClick={() => startRun()}
                />
                {loading && (
                  <button
                    type="button"
                    className="evals-stop-btn"
                    onClick={stopRun}
                  >
                    Stop run
                  </button>
                )}
                <p className="evals-run-meta">
                  {loading
                    ? `${settledCellsCount} of ${totalCellsExpected} ${progressUnitLabel}…`
                    : `${session.selectedModelIds.length} ${session.selectedModelIds.length === 1 ? 'model' : 'models'} × ${scenario.cases.length} cases (${expectedCalls} calls${hasJudge ? ` incl. ${candidateCalls} judge` : ''} via Vercel AI Gateway)`}
                </p>
                <span className="evals-sr-only" role="status" aria-live="polite">
                  {statusAnnouncement}
                </span>
              </div>
            </section>

            {session.error && !hasRun && (
              <p className="decision-error" role="alert" data-follow-anchor="" data-follow-edge="">
                {session.error}
              </p>
            )}

            {/* 3. Live Scorecard Matrix */}
            {hasRun && (
              <section
                className="evals-card evals-board-card"
                aria-label="Model scorecard"
                data-follow-anchor=""
                data-follow-edge=""
              >
                <div className="evals-board-head">
                  <div className="evals-board-top-bar">
                    <div className="evals-board-title-row">
                      <h2>Scorecard</h2>
                      {variant && variant.id !== scenario.defaultVariantId && (
                        <span className="evals-tag is-variant">{variant.label}</span>
                      )}
                      {loading && (
                        <>
                          <span className="evals-live-pill">
                            <span className="evals-live-dot" aria-hidden="true" />
                            {settledCellsCount} of {totalCellsExpected} {progressUnitLabel}
                          </span>
                          <button
                            type="button"
                            className="evals-stop-btn is-compact"
                            onClick={stopRun}
                          >
                            Stop run
                          </button>
                        </>
                      )}
                    </div>
                    <div className="evals-sort-group" role="group" aria-label="Sort models">
                      <span className="evals-sort-label">Sort:</span>
                      {SORT_OPTIONS.map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          className={`evals-sort-btn${session.sortBy === opt.id ? ' is-active' : ''}`}
                          aria-pressed={session.sortBy === opt.id}
                          onClick={() => setSession((prev) => setEvalSort(prev, opt.id))}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>
                  <p className="evals-board-sub">
                    {loading
                      ? 'Rows fill in live as each model finishes. Tap any graded cell to inspect its reply.'
                      : 'Tap any cell to read the model’s exact reply and every check that passed or failed.'}
                  </p>
                </div>

                {session.error && (
                  <p className="decision-error" role="alert">
                    {session.error}
                  </p>
                )}

                {runBanner && (
                  <p className="evals-run-banner">
                    {runBanner}
                  </p>
                )}

                <div
                  className="evals-board"
                  role="table"
                  aria-label="Eval results by model and test case"
                  style={{ '--evals-case-count': scenario.cases.length }}
                >
                  <div className="evals-board-row is-header" role="row">
                    <div className="evals-col-model" role="columnheader">Model</div>
                    {scenario.cases.map((c, idx) => (
                      <div key={c.id} className="evals-col-case" role="columnheader">
                        <span className="evals-col-case-num">Case {idx + 1}</span>
                        <span className="evals-col-case-name">{c.shortLabel}</span>
                      </div>
                    ))}
                    <div className="evals-col-score" role="columnheader">Score</div>
                    <div className="evals-col-metric" role="columnheader">Avg time</div>
                    <div className="evals-col-metric" role="columnheader">Cost</div>
                  </div>

                  {modelRows.map((row) => {
                    const model = getEvalModel(row.modelId);
                    const denom = row.gradedCases ?? row.totalCases;
                    const pct = denom > 0 ? Math.round((row.passedCases / denom) * 100) : 0;
                    const hasUnfinished = !row.settled && loading;
                    const scoreClass = hasUnfinished || denom === 0
                      ? 'is-pending'
                      : row.passedCases === row.totalCases && (row.errorCases ?? 0) === 0
                        ? 'is-perfect'
                        : row.passedCases > 0
                          ? 'is-mixed'
                          : 'is-low';
                    const scoreLabel = denom > 0
                      ? `${row.passedCases}/${denom}`
                      : hasUnfinished ? `0/${row.totalCases}` : '—';
                    const errorSuffix = (row.errorCases ?? 0) > 0
                      ? ` · ${row.errorCases} err`
                      : '';

                    return (
                      <div key={row.modelId} className="evals-board-row" role="row">
                        <div className="evals-col-model" role="rowheader">
                          <span className="evals-row-model-name">{model?.label ?? row.modelId}</span>
                          <span className="evals-row-model-meta">
                            {model?.family} · {model?.tier}
                          </span>
                        </div>

                        <div className="evals-cases-cells" role="none">
                          {scenario.cases.map((c, idx) => {
                            const cell = session.cells[cellKey(row.modelId, c.id)] ?? null;
                            const badge = cellBadge(cell, loading);
                            const isSelected = session.selectedCell?.modelId === row.modelId
                              && session.selectedCell?.caseId === c.id;
                            return (
                              <div key={c.id} className="evals-col-case" role="cell">
                                <button
                                  type="button"
                                  className={`evals-cell-btn is-${badge.kind}${isSelected ? ' is-selected' : ''}`}
                                  disabled={!cell}
                                  aria-pressed={isSelected}
                                  aria-label={`${model?.label ?? row.modelId}, Case ${idx + 1} (${c.shortLabel}): ${badge.aria}`}
                                  onClick={() => handleSelectCell(row.modelId, c.id)}
                                >
                                  <span className="evals-cell-mobile-label">C{idx + 1}</span>
                                  <span className="evals-cell-status">{badge.text}</span>
                                </button>
                              </div>
                            );
                          })}
                        </div>

                        <div className="evals-col-score" role="cell">
                          <div className="evals-score-top">
                            <span
                              className={`evals-score-num ${scoreClass}`}
                              title={errorSuffix ? `${row.passedCases} of ${denom} graded cases passed (${row.errorCases} not graded)` : undefined}
                            >
                              {scoreLabel}
                            </span>
                            <span className="evals-score-checks" title={`${row.passedChecks} of ${row.totalChecks} checks passed${errorSuffix}`}>
                              {row.totalChecks > 0 ? `${row.passedChecks}/${row.totalChecks}${errorSuffix}` : errorSuffix ? `${row.errorCases} err` : '…'}
                            </span>
                          </div>
                          <div className="evals-score-track" aria-hidden="true">
                            <div
                              className={`evals-score-fill ${scoreClass}`}
                              style={{ width: `${pct}%` }}
                            />
                          </div>
                        </div>

                        <div className="evals-col-metric" role="cell">
                          <span className="evals-metric-label">Avg</span>
                          <span className="evals-metric-val">{formatEvalMs(row.avgMs)}</span>
                        </div>

                        <div className="evals-col-metric" role="cell">
                          <span className="evals-metric-label">Cost</span>
                          <span
                            className="evals-metric-val"
                            title={[
                              row.costComplete === false && row.totalCostUsd != null
                                ? 'Partial cost — not all cells returned cost data'
                                : null,
                              row.judgeCostUsd
                                ? `Model cost only (judge cost: ${formatEvalCost(row.judgeCostUsd)})`
                                : null,
                            ].filter(Boolean).join('. ') || undefined}
                          >
                            {formatEvalCost(row.totalCostUsd)}
                            {row.costComplete === false && row.totalCostUsd != null ? '*' : ''}
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>
            )}

            {/* 4. Cell Inspector: exact reply + check-by-check grades */}
            {inspectedCell && (
              <section ref={inspectorRef} className="evals-card evals-inspector" aria-label="Selected cell inspection">
                <div className="evals-inspector-head">
                  <div>
                    <p className="evals-inspector-eyebrow">
                      {inspectedCell.model.label} · {inspectedCell.testCase.title}
                    </p>
                    <h3
                      ref={inspectorHeadingRef}
                      tabIndex={-1}
                      className="evals-inspector-title"
                    >
                      {!inspectedCell.cell.ok
                        ? 'Call did not finish (not graded)'
                        : inspectedCell.cell.passed === null
                          ? `Passed ${inspectedCell.cell.passedChecks} of ${inspectedCell.cell.totalChecks} code checks (judge unavailable)`
                          : inspectedCell.cell.passed
                            ? `Passed all ${inspectedCell.cell.totalChecks} checks`
                            : `Passed ${inspectedCell.cell.passedChecks} of ${inspectedCell.cell.totalChecks} checks`}
                    </h3>
                  </div>
                  <div className="evals-inspector-stats">
                    <span>{formatEvalMs(inspectedCell.cell.elapsedMs)}</span>
                    {inspectedCell.cell.usage?.totalTokens != null && (
                      <span>{inspectedCell.cell.usage.totalTokens} tokens</span>
                    )}
                    {inspectedCell.cell.cost?.usd != null && (
                      <span>{formatEvalCost(inspectedCell.cell.cost.usd)}</span>
                    )}
                  </div>
                </div>

                <div className="evals-inspector-grid">
                  <div className="evals-inspector-pane">
                    <span className="evals-sub-label">Case input</span>
                    <p className="evals-inspector-input">{inspectedCell.testCase.input}</p>

                    <span className="evals-sub-label">Model reply</span>
                    {inspectedCell.cell.ok ? (
                      <pre className="evals-reply-well">{inspectedCell.cell.output || '(empty reply)'}</pre>
                    ) : (
                      <p className="evals-cell-error">{inspectedCell.cell.error}</p>
                    )}
                  </div>

                  <div className="evals-inspector-pane">
                    <span className="evals-sub-label">Check-by-check grades</span>
                    {inspectedCell.cell.checks.length > 0 ? (
                      <ul className="evals-grade-list">
                        {inspectedCell.cell.checks.map((check) => {
                          const stateClass = check.pass === true
                            ? 'is-pass'
                            : check.pass === false
                              ? 'is-fail'
                              : 'is-ungraded';
                          const markText = check.pass === true
                            ? 'Pass'
                            : check.pass === false
                              ? 'Fail'
                              : 'Skipped';
                          return (
                            <li
                              key={check.id}
                              className={`evals-grade-item ${stateClass}`}
                            >
                              <div className="evals-grade-row">
                                <span className={`evals-grade-mark ${stateClass}`}>
                                  {markText}
                                </span>
                                <span className="evals-grade-label">{check.label}</span>
                                <span className="evals-grade-kind">
                                  {check.kind === 'judge' ? 'Judge' : 'Code'}
                                </span>
                              </div>
                              <p className="evals-grade-reason">{check.reason}</p>
                            </li>
                          );
                        })}
                      </ul>
                    ) : (
                      <p className="evals-grade-empty">No checks ran because the model call returned an error. This cell was left out of the score.</p>
                    )}
                  </div>
                </div>
              </section>
            )}

            {/* 5. Takeaway + Receipt + Exact Request + Now change something */}
            {takeaway && (
              <p className="evals-takeaway" data-follow-edge="">
                {takeaway}
              </p>
            )}

            {(receiptProps || session.request) && !loading && (
              <div className="lab-after" data-follow-end="">
                {receiptProps && <Receipt {...receiptProps} />}
                {session.request && (
                  <ExactRequest
                    note="Sent from our server to Vercel AI Gateway using your selected models, system prompt, and test cases. API keys and auth headers are added on the server and never shown."
                  >
                    <pre className="evals-code">{formatJsonPretty(session.request)}</pre>
                  </ExactRequest>
                )}
              </div>
            )}

            {hasRun && !loading && changeChips.length > 0 && (
              <ChangeSomething
                chips={changeChips.map((chip) => ({
                  id: chip.id,
                  label: chip.label,
                  onClick: () => {
                    if (chip.action === 'variant') {
                      startRun({ variantId: chip.variantId });
                    } else if (chip.action === 'preset') {
                      startRun({ modelIds: chip.modelIds });
                    }
                  },
                }))}
                note="Each button re-runs the same test set with one change so you can see how prompts, judges, and model tiers shift the scorecard."
              />
            )}

            <NextLab labId="evals" onOpenLab={onOpenLab} onHome={onHome} compact />
          </div>
        )}
        <FollowTail {...follow.tail} />
      </FollowProvider>
    </div>
  );
});

export default EvalsWorkbench;
