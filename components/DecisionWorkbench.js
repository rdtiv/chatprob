import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { FollowProvider, FollowTail, useStreamFollow } from './useStreamFollow';
import { SEVERITY_MAX } from '../lib/triageFixture';
import { DECISION_SCENARIOS, applyScenarioChange, getScenario, resolveScenarioState } from '../lib/decisionScenarios';
import {
  EDIT_BEAT_MS,
  initialDecisionSession,
  pickScenario,
  markRunFinished,
  markRunFailed,
  fieldsLocked,
  beginRun,
  resetToPicker,
} from '../lib/decisionSession';
import {
  THRESHOLD_DEFAULTS,
  THRESHOLD_BOUNDS,
  clampThresholds,
  decideForScenario,
  answerRows,
  scoreCaption,
  formatPercent,
  formatElapsed,
  speedVersusLlm,
} from '../lib/decisionPlayground';
import { readApiError } from '../lib/rateLimit';
import {
  DECISION_BOOLEAN_NOTE,
  DECISION_THRESHOLD_NOTE,
  RUN_LABELS,
  decisionBooleanReadout,
} from '../lib/coachCopy';
import LabIntro from './lab/LabIntro';
import ExampleCards from './lab/ExampleCards';
import LabCrumb from './lab/LabCrumb';
import ExampleHead from './lab/ExampleHead';
import RunButton from './lab/RunButton';
import { createStartGuard } from '../lib/startGuard';
import Receipt from './lab/Receipt';
import ExactRequest from './lab/ExactRequest';
import ChangeSomething from './lab/ChangeSomething';
import NextLab from './lab/NextLab';
import { formatUsd } from '../lib/openaiRates';

const ACTION_LABEL = {
  auto: 'Auto',
  escalate: 'Escalate',
  reject: 'Reject',
};

const SURFACE_LABEL = {
  ticket: 'Support ticket',
  email: 'Inbound mail',
  ask: 'What they asked',
};

const EXAMPLE_CARDS = DECISION_SCENARIOS.map((scenario) => ({
  id: scenario.id,
  title: scenario.cardTitle,
  blurb: scenario.blurb,
}));

// "Confidence" is the model's own summary of how peaked its scores are. It
// is a second number beside the one that matters, so it sits behind a
// disclosure.
function ConfidenceDetails({ confidence, explain = false }) {
  if (!Number.isFinite(confidence)) return null;
  return (
    <details className="decision-details">
      <summary>details</summary>
      <p className="decision-note">
        Confidence {formatPercent(confidence)}.
        {explain && ' It measures how much one option stands out from the rest. It is not the same number as the pick’s share, and your lines below ignore it.'}
      </p>
    </details>
  );
}

function PercentBar({ probability, selected }) {
  const width = Number.isFinite(probability) ? Math.max(0, Math.min(1, probability)) * 100 : 0;
  return (
    <span className={`decision-bar${selected ? ' is-selected' : ''}`} aria-hidden="true">
      <span className="decision-bar-fill" style={{ width: `${width}%` }} />
    </span>
  );
}

function BooleanAxis({ probability }) {
  const hasValue = Number.isFinite(probability);
  const left = hasValue ? `${Math.max(0, Math.min(1, probability)) * 100}%` : '50%';
  return (
    <div className={`decision-axis${hasValue ? '' : ' is-unscored'}`} aria-hidden="true">
      <span className="decision-axis-end">no</span>
      <span className="decision-axis-track">
        {hasValue && <span className="decision-axis-mark" style={{ left }} />}
      </span>
      <span className="decision-axis-end">yes</span>
    </div>
  );
}

// Plain-English names for the three answer shapes. The API calls them
// choice, score, and boolean (TypeSafe's own name for boolean is "noul");
// docs/decision.md keeps those terms for readers who want them.
const QUESTION_TYPE_LABELS = {
  choice: 'Pick one',
  score: 'Rate on a scale',
  boolean: 'Yes or no',
};

function unscoredRows(question) {
  if (question.type === 'choice' && question.criteria && !Array.isArray(question.criteria)) {
    return Object.entries(question.criteria).map(([key, label]) => ({ key, label, probability: null, selected: false }));
  }
  if (question.type === 'score' && Array.isArray(question.criteria)) {
    return question.criteria.map((label, index) => ({ key: String(index), label, probability: null, selected: false }));
  }
  return [];
}

function QuestionCard({ question, answer, confidence, followEdge = false }) {
  const rows = answer ? answerRows(question, answer) : unscoredRows(question);
  const scoreMax = Array.isArray(question.criteria) ? question.criteria.length - 1 : 0;
  const scoreNote = answer?.type === 'score'
    ? scoreCaption(answer.score, question.criteria)
    : null;

  return (
    <article className={`decision-card decision-card--${question.type}`} data-follow-edge={followEdge ? '' : undefined}>
      <header className="decision-card-head">
        <h3>{question.label}</h3>
        <span className="decision-type">{QUESTION_TYPE_LABELS[question.type] || question.type}</span>
      </header>
      <p className="decision-instructions">{question.instructions}</p>
      {question.type === 'choice' && (
        <p className={`decision-reading${answer ? '' : ' is-placeholder'}`}>
          {answer ? (
            <>
              Picked <strong>{answer.choice}</strong>
              {' · '}
              {formatPercent(answer.probabilities?.[answer.choice])}
            </>
          ) : (
            'Not scored yet'
          )}
        </p>
      )}
      {question.type === 'score' && (
        <p className={`decision-reading${answer && Number.isFinite(answer.score) ? '' : ' is-placeholder'}`}>
          {answer && Number.isFinite(answer.score) ? (
            <>
              Score <strong>{answer.score.toFixed(2)}</strong> of {scoreMax}
              {scoreNote ? ` · ${scoreNote}` : ''}
            </>
          ) : (
            'Not scored yet'
          )}
        </p>
      )}
      {question.type === 'boolean' && (
        <>
          <BooleanAxis probability={answer?.type === 'boolean' ? answer.probability : null} />
          <p className={`decision-reading decision-boolean-readout${answer?.type === 'boolean' ? '' : ' is-placeholder'}`}>
            {answer?.type === 'boolean'
              ? decisionBooleanReadout(formatPercent(answer.probability))
              : DECISION_BOOLEAN_NOTE}
          </p>
        </>
      )}
      {rows.length > 0 && (
        <ul className={`decision-rows${answer ? '' : ' is-unscored'}`}>
          {rows.map((row) => (
            <li key={row.key} className={row.selected ? 'is-selected' : undefined}>
              <span className="decision-row-label">{row.key}</span>
              <PercentBar probability={row.probability} selected={row.selected} />
              <span className="decision-row-pct">{Number.isFinite(row.probability) ? formatPercent(row.probability) : '—'}</span>
              <span className="decision-row-hint">{row.label}</span>
            </li>
          ))}
        </ul>
      )}
      <div className="decision-confidence-slot">
        {answer && <ConfidenceDetails confidence={confidence} explain={question.type === 'choice'} />}
      </div>
    </article>
  );
}

function ThresholdField({ id, label, hint, min, max, step, value, disabled, onChange, formatValue }) {
  const shown = formatValue ? formatValue(value) : Number(value).toFixed(step < 0.1 ? 2 : 1);
  return (
    <label className="decision-field" htmlFor={id}>
      <span className="decision-field-label">
        {label}
        <span className="decision-field-value">{shown}</span>
      </span>
      <input
        id={id}
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        disabled={disabled}
        onChange={(event) => onChange(Number(event.target.value))}
      />
      {hint && <span className="decision-field-hint">{hint}</span>}
    </label>
  );
}

function scoreQuestionFor(scenario) {
  if (!scenario) return null;
  if (scenario.judge === 'shaped') {
    if (!scenario.playground.scoreId) return null;
    return scenario.questions[scenario.playground.scoreId] ?? null;
  }
  return scenario.questions.severity ?? null;
}

function ScenarioFields({ scenario, ticket, locked, readOnly, onChange }) {
  const fieldProps = { disabled: locked, readOnly };
  if (scenario.surface === 'email') {
    return (
      <div className="decision-ticket-fields">
        <label htmlFor="ticket-from">
          From
          <input
            id="ticket-from"
            type="text"
            value={ticket.from}
            maxLength={120}
            {...fieldProps}
            onChange={(event) => onChange('from', event.target.value)}
          />
        </label>
        <label htmlFor="ticket-subject">
          Subject
          <input
            id="ticket-subject"
            type="text"
            value={ticket.subject}
            maxLength={240}
            {...fieldProps}
            onChange={(event) => onChange('subject', event.target.value)}
          />
        </label>
        <label htmlFor="ticket-body">
          Body
          <textarea
            id="ticket-body"
            value={ticket.body}
            maxLength={4000}
            rows={4}
            {...fieldProps}
            onChange={(event) => onChange('body', event.target.value)}
          />
        </label>
      </div>
    );
  }

  if (scenario.surface === 'ask') {
    return (
      <div className="decision-ticket-fields">
        <label htmlFor="ticket-ask">
          What they asked
          <textarea
            id="ticket-ask"
            value={ticket.ask}
            maxLength={4000}
            rows={3}
            {...fieldProps}
            onChange={(event) => onChange('ask', event.target.value)}
          />
        </label>
      </div>
    );
  }

  return (
    <div className="decision-ticket-fields">
      <label htmlFor="ticket-subject">
        Subject
        <input
          id="ticket-subject"
          type="text"
          value={ticket.subject}
          maxLength={240}
          {...fieldProps}
          onChange={(event) => onChange('subject', event.target.value)}
        />
      </label>
      <label htmlFor="ticket-message">
        Message
        <textarea
          id="ticket-message"
          value={ticket.message}
          maxLength={4000}
          rows={3}
          {...fieldProps}
          onChange={(event) => onChange('message', event.target.value)}
        />
      </label>
      <div className="decision-ticket-meta">
        <label htmlFor="ticket-plan">
          Plan
          <input
            id="ticket-plan"
            type="text"
            value={ticket.plan}
            maxLength={64}
            {...fieldProps}
            onChange={(event) => onChange('plan', event.target.value)}
          />
        </label>
        <label htmlFor="ticket-previous">
          Earlier tickets
          <input
            id="ticket-previous"
            type="number"
            min={0}
            max={9999}
            step={1}
            value={ticket.previousTickets}
            {...fieldProps}
            onChange={(event) => onChange('previousTickets', event.target.value)}
          />
        </label>
      </div>
    </div>
  );
}

const DecisionWorkbench = forwardRef(function DecisionWorkbench({ hidden = false, onDirtyChange, onOpenLab, onHome }, ref) {
  const [session, setSession] = useState(initialDecisionSession);
  const [beat, setBeat] = useState(false);
  const [error, setError] = useState(null);
  const [result, setResult] = useState(null);
  const [thresholds, setThresholds] = useState(THRESHOLD_DEFAULTS);
  const [ticket, setTicket] = useState(null);
  const requestRef = useRef(0);
  const abortRef = useRef(null);
  const beatTimerRef = useRef(null);

  const clearBeat = useCallback(() => {
    if (beatTimerRef.current) {
      clearTimeout(beatTimerRef.current);
      beatTimerRef.current = null;
    }
    setBeat(false);
  }, []);

  useEffect(() => () => {
    abortRef.current?.abort();
    requestRef.current += 1;
    if (beatTimerRef.current) clearTimeout(beatTimerRef.current);
  }, []);

  const scenario = session.scenarioId ? getScenario(session.scenarioId) : null;
  const locked = fieldsLocked({ status: session.status, beat });
  const decision = result && scenario ? decideForScenario(scenario, result.answers, thresholds) : null;
  const elapsed = formatElapsed(result?.timing?.elapsedMs);
  const speedLine = speedVersusLlm(result?.timing?.elapsedMs);
  const costLabel = result?.cost?.usd > 0 ? formatUsd(result.cost.usd) : null;
  const tokensLabel = Number.isFinite(result?.usage?.inputTokens)
    ? `${result.usage.inputTokens.toLocaleString()} in${Number.isFinite(result.usage.outputTokens) ? ` · ${result.usage.outputTokens.toLocaleString()} out` : ''}`
    : null;
  const scenarioIndex = scenario ? DECISION_SCENARIOS.findIndex((item) => item.id === scenario.id) : null;
  const scoreQuestion = scoreQuestionFor(scenario);
  const scoreMax = Array.isArray(scoreQuestion?.criteria) ? scoreQuestion.criteria.length - 1 : SEVERITY_MAX;

  const setThreshold = (key, value) => {
    setThresholds((prev) => clampThresholds({ ...prev, [key]: value }));
  };

  const setTicketField = (key, value) => {
    setTicket((prev) => ({ ...prev, [key]: value }));
  };

  const reset = useCallback(() => {
    const next = resetToPicker(abortRef.current);
    abortRef.current = next.controller;
    requestRef.current += 1;
    if (beatTimerRef.current) {
      clearTimeout(beatTimerRef.current);
      beatTimerRef.current = null;
    }
    setBeat(false);
    setSession(next.session);
    setTicket(null);
    setThresholds(THRESHOLD_DEFAULTS);
    setResult(null);
    setError(null);
  }, []);

  useImperativeHandle(ref, () => ({ reset }), [reset]);

  useEffect(() => {
    onDirtyChange?.(session.phase !== 'picker' || result != null || error != null);
  }, [session.phase, result, error, onDirtyChange]);

  const pick = (id) => {
    const nextScenario = getScenario(id);
    if (!nextScenario || session.status === 'loading') return;
    clearBeat();
    setSession(pickScenario(session, id));
    setTicket({ ...nextScenario.state });
    setThresholds(THRESHOLD_DEFAULTS);
    setResult(null);
    setError(null);
  };

  const startBeat = () => {
    clearBeat();
    setBeat(true);
    beatTimerRef.current = setTimeout(() => {
      beatTimerRef.current = null;
      setBeat(false);
    }, EDIT_BEAT_MS);
  };

  // `nextTicket` is the text to score when a chip has just changed it: the
  // state update has not landed yet, so the chip hands the new text over.
  const [allowStart] = useState(() => createStartGuard());
  const run = async (nextTicket = null) => {
    const sending = nextTicket ?? ticket;
    if (!scenario || !sending) return;
    if (!allowStart()) return;
    const resolved = resolveScenarioState(scenario, sending, false);
    if (!resolved.ok) {
      abortRef.current?.abort();
      abortRef.current = null;
      requestRef.current += 1;
      clearBeat();
      setResult(null);
      setSession(markRunFailed(session));
      setError(resolved.error);
      return;
    }

    const started = beginRun(session, abortRef.current);
    abortRef.current = started.controller;
    const requestId = requestRef.current + 1;
    requestRef.current = requestId;
    clearBeat();
    setSession(started.session);
    setError(null);
    try {
      const response = await fetch('/api/evaluate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ scenarioId: scenario.id, state: resolved.state }),
        signal: started.controller.signal,
      });
      if (!response.ok) {
        const message = await readApiError(response, 'Scoring failed. Try again.');
        if (requestId !== requestRef.current) return;
        setResult(null);
        setSession(markRunFailed(started.session));
        setError(message);
        return;
      }
      const data = await response.json().catch(() => ({}));
      if (requestId !== requestRef.current) return;
      setResult(data);
      setSession((prev) => (
        prev.phase === 'scenario' && prev.scenarioId === scenario.id
          ? markRunFinished(prev)
          : prev
      ));
      startBeat();
    } catch (fetchError) {
      if (requestId !== requestRef.current) return;
      if (fetchError?.name === 'AbortError') return;
      setResult(null);
      setSession(markRunFailed(started.session));
      setError('The request did not complete. Try again.');
    }
  };

  const showHint = session.status === 'ready' && result && scenario;
  const loading = session.status === 'loading';

  // Score it (or a chip) brings the button and the result under the header
  // once; the answers then fill in place (lib/scrollFollow.js).
  const rootRef = useRef(null);
  const follow = useStreamFollow(rootRef, { live: loading });

  // One field of the example changes and the new text is scored straight away.
  const applyChange = (changeId) => {
    if (!scenario || !ticket || loading) return;
    const next = applyScenarioChange(scenario, ticket, changeId);
    setTicket(next);
    run(next);
  };
  const open = session.phase !== 'picker' && scenario && ticket;

  return (
    <div
      ref={rootRef}
      className="decision-workbench"
      id="mode-panel-decision"
      role="tabpanel"
      aria-labelledby="mode-tab-decision"
      hidden={hidden}
      aria-busy={session.status === 'loading'}
    >
      <FollowProvider value={follow.api}>
      {!open ? (
        <>
          <LabIntro labId="decide" />
          <ExampleCards examples={EXAMPLE_CARDS} onPick={pick} />
        </>
      ) : (
        // For the "New below" pill: a scored example ends at its last chip,
        // not at the next-lab card under it.
        <div className="decision-expand" key={scenario.id} data-follow-end={result ? '' : undefined}>
          <LabIntro labId="decide" compact />
          <LabCrumb onBack={reset} index={scenarioIndex} total={DECISION_SCENARIOS.length} />
          <ExampleHead title={scenario.cardTitle} blurb={scenario.blurb} />
          <section className="decision-card" aria-label={SURFACE_LABEL[scenario.surface] || 'Example'}>
            <header className="decision-card-head decision-ticket-head">
              <h3>{SURFACE_LABEL[scenario.surface] || 'Example'}</h3>
              {/* Held (hidden) from the moment a run starts, so the line it
                  takes on a phone is already there when the result lands. */}
              {(showHint || loading) && (
                <p
                  className={`decision-ticket-hint${showHint ? '' : ' is-held'}`}
                  aria-hidden={showHint ? undefined : 'true'}
                >
                  {scenario.editHint}
                </p>
              )}
            </header>
            <ScenarioFields
              scenario={scenario}
              ticket={ticket}
              locked={session.status === 'loading'}
              readOnly={locked && session.status !== 'loading'}
              onChange={setTicketField}
            />
          </section>

          <div className="lab-actions decision-run" data-follow-anchor="">
            <RunButton
              labels={RUN_LABELS.decide}
              state={loading ? 'busy' : result ? 'again' : 'idle'}
              onClick={() => run()}
              disabled={loading}
            />
          </div>

          {/* The receipt and the speed line arrive after the cards below are
              already on screen. Their room is held from the start, so the
              question cards do not jump down when Score it runs. */}
          <div className="decision-result-slot" data-follow-edge={loading || result || error ? '' : undefined}>
            {error && (
              <p className="decision-error" role="alert">{error}</p>
            )}
            {result && (
              <Receipt
                className="decision-result-meta"
                model={result.model}
                time={elapsed}
                tokens={tokensLabel}
                cost={costLabel ? `${costLabel}${result.cost.source === 'reported' ? '' : ' at list price'}` : null}
              />
            )}
            {speedLine && (
              <p className="decision-note decision-speed">{speedLine}</p>
            )}
          </div>

          {/* The answers fill these cards in place, all at once. The result
              is the receipt and the first card: "New below" means the first
              answer is out of sight, and it leads to where the result starts,
              not to the end of the page. An error has only the slot above. */}
          <div className="decision-questions">
            {Object.entries(scenario.questions).map(([id, question], index) => (
              <QuestionCard
                key={id}
                question={question}
                answer={result?.answers?.[id]}
                confidence={result?.confidence?.[id]}
                followEdge={index === 0 && (loading || Boolean(result)) && !error}
              />
            ))}
          </div>

          <section className="decision-card decision-playground" aria-label="Threshold playground">
            <header className="decision-card-head">
              <h2>Where you would draw the line</h2>
              {decision && (
                <span className={`decision-action is-${decision.action}`} aria-live="polite">
                  {ACTION_LABEL[decision.action]}
                </span>
              )}
            </header>
            <p className="decision-note">{DECISION_THRESHOLD_NOTE}</p>
            {decision && (
              <p className="decision-note">{decision.reasons.join(' ')}</p>
            )}
            <ThresholdField
              id="threshold-reject"
              label={scenario.lines.choiceReject}
              min={THRESHOLD_BOUNDS.departmentReject[0]}
              max={THRESHOLD_BOUNDS.departmentReject[1]}
              step={0.01}
              value={thresholds.departmentReject}
              disabled={!result || session.status === 'loading'}
              onChange={(value) => setThreshold('departmentReject', value)}
            />
            <ThresholdField
              id="threshold-auto"
              label={scenario.lines.choiceAuto}
              hint={scenario.lines.choiceAutoHint}
              min={THRESHOLD_BOUNDS.departmentAuto[0]}
              max={THRESHOLD_BOUNDS.departmentAuto[1]}
              step={0.01}
              value={thresholds.departmentAuto}
              disabled={!result || session.status === 'loading'}
              onChange={(value) => setThreshold('departmentAuto', value)}
            />
            {scenario.lines.score && (
              <ThresholdField
                id="threshold-severity"
                label={scenario.lines.score}
                hint={scenario.lines.scoreHint}
                min={THRESHOLD_BOUNDS.severityEscalate[0]}
                max={THRESHOLD_BOUNDS.severityEscalate[1]}
                step={0.1}
                value={thresholds.severityEscalate}
                formatValue={(value) => (value > scoreMax ? 'off' : value.toFixed(1))}
                disabled={!result || session.status === 'loading'}
                onChange={(value) => setThreshold('severityEscalate', value)}
              />
            )}
            <ThresholdField
              id="threshold-refund"
              label={scenario.lines.booleanYes}
              hint={`A clear no is the mirror, at or below ${(1 - thresholds.refundYes).toFixed(2)}. Between them, escalate.`}
              min={THRESHOLD_BOUNDS.refundYes[0]}
              max={THRESHOLD_BOUNDS.refundYes[1]}
              step={0.01}
              value={thresholds.refundYes}
              disabled={!result || session.status === 'loading'}
              onChange={(value) => setThreshold('refundYes', value)}
            />
          </section>

          {result?.request && (
            <ExactRequest
              note="This is the whole request our server sent to the decision model: the text above, and the questions with their options. There is no prompt and no instruction to write anything. Keys and headers are added by our server and are never shown."
            >
              <pre className="request-echo-message is-new">{JSON.stringify(result.request, null, 2)}</pre>
            </ExactRequest>
          )}

          {result && (
            <ChangeSomething
              chips={(scenario.changes ?? []).map((change) => ({
                id: change.id,
                label: change.label,
                onClick: () => applyChange(change.id),
              }))}
              disabled={loading}
              note="Each chip rewrites one field above and scores it again. Or drag the lines: that changes your rule, not the scores."
            />
          )}
        </div>
      )}
      <NextLab labId="decide" onOpenLab={onOpenLab} onHome={onHome} />
      <FollowTail {...follow.tail} />
      </FollowProvider>
    </div>
  );
});

export default DecisionWorkbench;
