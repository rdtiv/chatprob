import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from 'react';
import Message from './Message';
import { SamplingProvider } from './SamplingContext';
import LabIntro from './lab/LabIntro';
import ExampleCards from './lab/ExampleCards';
import LabCrumb from './lab/LabCrumb';
import ExampleHead from './lab/ExampleHead';
import RunButton from './lab/RunButton';
import Receipt from './lab/Receipt';
import ExactRequest from './lab/ExactRequest';
import ChangeSomething from './lab/ChangeSomething';
import NextLab from './lab/NextLab';
import { FollowProvider, FollowTail, useStreamFollow } from './useStreamFollow';
import { LEGEND_BANDS, RUN_LABELS } from '../lib/coachCopy';
import {
  PROMPT_DEFAULT_TEMPERATURE,
  PROMPT_EXAMPLES,
  PROMPT_SYSTEM_MAX,
  PROMPT_USER_MAX,
  VOICE_PRESETS,
  buildPromptReceipt,
  compareLanes,
  compareWithPrevious,
  estimateTokens,
  exampleById,
  promptVerdict,
  summarizeLane,
} from '../lib/promptLab';
import {
  applyPromptEvent,
  closePromptRun,
  failPromptRun,
  laneMessage,
  startPromptRun,
  stopPromptRun,
} from '../lib/promptSession';
import { readApiError } from '../lib/rateLimit';
import { createStartGuard } from '../lib/startGuard';

const LEGEND_SWATCH = {
  sure: 'high',
  unsure: 'mid',
  'very-unsure': 'low',
};

function PromptLegend() {
  return (
    <div className="prompt-legend" aria-label="Token odds colors">
      <div className="prompt-legend-items">
        {LEGEND_BANDS.map((band) => (
          <span className="legend-item" key={band.id}>
            <span
              className={`legend-swatch legend-swatch-${LEGEND_SWATCH[band.id]}`}
              aria-hidden="true"
            />
            {band.label}
          </span>
        ))}
      </div>
      <span className="prompt-legend-hint">Tap any colored word to see what else the model weighed.</span>
    </div>
  );
}

const PromptWorkbench = forwardRef(function PromptWorkbench(
  { hidden = false, onDirtyChange, onOpenLab, onHome },
  ref,
) {
  const [selectedId, setSelectedId] = useState(null);
  const [userPrompt, setUserPrompt] = useState('');
  const [leftLabel, setLeftLabel] = useState('Baseline');
  const [leftSystem, setLeftSystem] = useState('');
  const [rightLabel, setRightLabel] = useState('Your system prompt');
  const [rightSystem, setRightSystem] = useState('');
  const [temperature, setTemperature] = useState(PROMPT_DEFAULT_TEMPERATURE);

  const [run, setRun] = useState(null);
  const [leftActive, setLeftActive] = useState(0);
  const [rightActive, setRightActive] = useState(0);
  const [previousRightSnapshot, setPreviousRightSnapshot] = useState(null);
  const [whatIf, setWhatIf] = useState({ temperature: 1, topP: 1 });

  const abortRef = useRef(null);
  const runIdRef = useRef(0);
  const rootRef = useRef(null);
  const lanesRef = useRef(null);
  const actionRowRef = useRef(null);
  const [allowStart] = useState(() => createStartGuard());

  const isRunning = run?.status === 'running';
  const follow = useStreamFollow(rootRef, { live: isRunning && !hidden });

  const selectedExample = useMemo(
    () => (selectedId ? exampleById(selectedId) : null),
    [selectedId],
  );

  const cancelInFlight = useCallback(() => {
    runIdRef.current += 1;
    if (abortRef.current) {
      abortRef.current.abort();
      abortRef.current = null;
    }
  }, []);

  useEffect(() => () => {
    if (abortRef.current) abortRef.current.abort();
  }, []);

  const dirty = Boolean(selectedId || run);
  useEffect(() => {
    onDirtyChange?.(dirty);
  }, [dirty, onDirtyChange]);

  const reset = useCallback(() => {
    cancelInFlight();
    setSelectedId(null);
    setUserPrompt('');
    setLeftLabel('Baseline');
    setLeftSystem('');
    setRightLabel('Your system prompt');
    setRightSystem('');
    setTemperature(PROMPT_DEFAULT_TEMPERATURE);
    setRun(null);
    setLeftActive(0);
    setRightActive(0);
    setPreviousRightSnapshot(null);
    setWhatIf({ temperature: 1, topP: 1 });
  }, [cancelInFlight]);

  useImperativeHandle(ref, () => ({ reset }), [reset]);

  const openExample = useCallback((id) => {
    const example = exampleById(id);
    if (!example) return;
    cancelInFlight();
    const initialTemp = example.temperature ?? PROMPT_DEFAULT_TEMPERATURE;
    setSelectedId(example.id);
    setUserPrompt(example.userPrompt);
    setLeftLabel(example.leftLabel);
    setLeftSystem(example.leftSystem);
    setRightLabel(example.rightLabel);
    setRightSystem(example.rightSystem);
    setTemperature(initialTemp);
    setRun(null);
    setLeftActive(0);
    setRightActive(0);
    setPreviousRightSnapshot(null);
    setWhatIf({ temperature: initialTemp, topP: 1 });
  }, [cancelInFlight]);

  const backToExamples = useCallback(() => {
    cancelInFlight();
    setSelectedId(null);
    setRun(null);
    setPreviousRightSnapshot(null);
  }, [cancelInFlight]);

  const stop = useCallback(() => {
    cancelInFlight();
    setRun((prev) => stopPromptRun(prev));
    queueMicrotask(() => {
      actionRowRef.current?.querySelector('button')?.focus();
    });
  }, [cancelInFlight]);

  const bothLanesDone =
    run?.status === 'done' &&
    run.left?.status === 'done' &&
    run.right?.status === 'done';

  const currentRightSummary = useMemo(() => {
    if (!bothLanesDone) return null;
    return summarizeLane(run.right?.completions, rightActive);
  }, [bothLanesDone, run, rightActive]);

  const currentRightBaselineSummary = useMemo(() => {
    if (!bothLanesDone) return null;
    return summarizeLane(run.right?.completions, 0);
  }, [bothLanesDone, run]);

  const currentLeftSummary = useMemo(() => {
    if (!bothLanesDone) return null;
    return summarizeLane(run.left?.completions, leftActive);
  }, [bothLanesDone, run, leftActive]);

  const currentRightSnapshot = useMemo(() => {
    if (!bothLanesDone || !currentRightBaselineSummary) return null;
    return {
      summary: currentRightBaselineSummary,
      rightSystem: run.right?.systemPrompt ?? '',
      userPrompt: run.userPrompt ?? '',
      temperature: run.temperature,
      status: run.status,
    };
  }, [bothLanesDone, currentRightBaselineSummary, run]);

  const startRun = useCallback(async (overrides = {}) => {
    if (isRunning) return;
    if (!allowStart()) return;

    const nextUser = (overrides.userPrompt ?? userPrompt).trim();
    if (!nextUser) return;

    const nextLeftLabel = overrides.leftLabel ?? leftLabel;
    const nextLeftSystem = overrides.leftSystem ?? leftSystem;
    const nextRightLabel = overrides.rightLabel ?? rightLabel;
    const nextRightSystem = overrides.rightSystem ?? rightSystem;
    const nextTemp = overrides.temperature ?? temperature;

    if (overrides.syncInputs) {
      setUserPrompt(nextUser);
      setLeftLabel(nextLeftLabel);
      setLeftSystem(nextLeftSystem);
      setRightLabel(nextRightLabel);
      setRightSystem(nextRightSystem);
      setTemperature(nextTemp);
    }

    if (currentRightSnapshot) {
      setPreviousRightSnapshot(currentRightSnapshot);
    }

    cancelInFlight();
    const myRunId = runIdRef.current;
    const controller = new AbortController();
    abortRef.current = controller;

    setLeftActive(0);
    setRightActive(0);
    setWhatIf({ temperature: nextTemp, topP: 1 });
    setRun(startPromptRun({
      userPrompt: nextUser,
      leftLabel: nextLeftLabel,
      leftSystem: nextLeftSystem,
      rightLabel: nextRightLabel,
      rightSystem: nextRightSystem,
      temperature: nextTemp,
    }));

    try {
      const response = await fetch('/api/prompt', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userPrompt: nextUser,
          leftSystem: nextLeftSystem,
          rightSystem: nextRightSystem,
          temperature: nextTemp,
        }),
        signal: controller.signal,
      });

      if (!response.ok) {
        const message = await readApiError(response, 'Unable to run both prompts right now.');
        if (runIdRef.current === myRunId) {
          setRun((prev) => failPromptRun(prev, message));
        }
        return;
      }

      const reader = response.body?.getReader();
      if (!reader) {
        if (runIdRef.current === myRunId) {
          setRun((prev) => failPromptRun(prev, 'The response stream could not be read.'));
        }
        return;
      }

      const decoder = new TextDecoder();
      let buffer = '';

      while (true) {
        const { value, done } = await reader.read();
        if (runIdRef.current !== myRunId) return;
        if (value) {
          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split('\n');
          buffer = lines.pop() ?? '';
          const events = [];
          for (const line of lines) {
            const trimmed = line.trim();
            if (!trimmed) continue;
            try {
              events.push(JSON.parse(trimmed));
            } catch {
              // Ignore malformed line
            }
          }
          if (events.length > 0) {
            setRun((prev) => events.reduce(applyPromptEvent, prev));
          }
        }
        if (done) break;
      }

      if (buffer.trim()) {
        try {
          const lastEvent = JSON.parse(buffer.trim());
          if (runIdRef.current === myRunId) {
            setRun((prev) => applyPromptEvent(prev, lastEvent));
          }
        } catch {
          // Ignore trailing fragment
        }
      }

      if (runIdRef.current === myRunId) {
        setRun((prev) => closePromptRun(prev));
      }
    } catch (err) {
      if (err?.name === 'AbortError' || runIdRef.current !== myRunId) return;
      setRun((prev) => failPromptRun(prev, 'Could not reach the server. Check your connection and try again.'));
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null;
      }
    }
  }, [
    allowStart,
    cancelInFlight,
    currentRightSnapshot,
    isRunning,
    leftLabel,
    leftSystem,
    rightLabel,
    rightSystem,
    temperature,
    userPrompt,
  ]);

  const applyChange = useCallback((change) => {
    if (!change || isRunning) return;
    startRun({
      userPrompt: change.userPrompt ?? userPrompt,
      leftLabel: change.leftLabel ?? leftLabel,
      leftSystem: change.leftSystem ?? leftSystem,
      rightLabel: change.rightLabel ?? rightLabel,
      rightSystem: change.rightSystem ?? rightSystem,
      temperature: change.temperature ?? PROMPT_DEFAULT_TEMPERATURE,
      syncInputs: true,
    });
  }, [isRunning, leftLabel, leftSystem, rightLabel, rightSystem, startRun, userPrompt]);

  const leftMessage = useMemo(
    () => (run ? laneMessage(run.left, leftActive, run) : null),
    [run, leftActive],
  );
  const rightMessage = useMemo(
    () => (run ? laneMessage(run.right, rightActive, run) : null),
    [run, rightActive],
  );

  const comparison = useMemo(
    () => compareLanes(currentLeftSummary, currentRightSummary),
    [currentLeftSummary, currentRightSummary],
  );

  const previousDiff = useMemo(
    () => compareWithPrevious(previousRightSnapshot, currentRightSnapshot),
    [previousRightSnapshot, currentRightSnapshot],
  );

  const verdict = useMemo(() => {
    if (!bothLanesDone || !comparison) return null;
    return promptVerdict({
      leftSystem: run.left?.systemPrompt,
      rightSystem: run.right?.systemPrompt,
      comparison,
      temperature: run.temperature,
    });
  }, [bothLanesDone, run, comparison]);

  const receipt = useMemo(() => buildPromptReceipt(run), [run]);

  const samplingValue = useMemo(() => ({
    ...whatIf,
    boring: false,
    setTemperature: (nextTemperature) => setWhatIf((value) => ({ ...value, temperature: nextTemperature })),
    setTopP: (topP) => setWhatIf((value) => ({ ...value, topP })),
  }), [whatIf]);

  const runState = isRunning ? 'busy' : run ? 'again' : 'idle';
  const canRun = userPrompt.trim().length > 0 && !isRunning;

  const changeChips = useMemo(() => {
    if (!selectedExample || !run || run.status === 'running' || run.status === 'error') return [];
    const currentSys = rightSystem.trim();
    const currentUser = userPrompt.trim();
    return selectedExample.changes
      .filter((change) => {
        const sameSys = (change.rightSystem ?? rightSystem).trim() === currentSys;
        const sameUser = (change.userPrompt ?? userPrompt).trim() === currentUser;
        const sameTemp = (change.temperature ?? PROMPT_DEFAULT_TEMPERATURE) === temperature;
        return !(sameSys && sameUser && sameTemp);
      })
      .map((change) => ({
        id: change.id,
        label: change.label,
        onClick: () => applyChange(change),
      }));
  }, [selectedExample, run, rightSystem, userPrompt, temperature, applyChange]);

  const rightTokens = useMemo(() => estimateTokens(rightSystem), [rightSystem]);
  const leftTokens = useMemo(() => estimateTokens(leftSystem), [leftSystem]);

  return (
    <div
      ref={rootRef}
      id="mode-panel-prompt"
      role="tabpanel"
      aria-labelledby="mode-tab-prompt"
      className="decision-workbench prompt-workbench"
      hidden={hidden}
    >
      <FollowProvider value={follow.api}>
        <LabIntro labId="prompt" compact={Boolean(selectedExample)} />

        {!selectedExample ? (
          <>
            <ExampleCards
              examples={PROMPT_EXAMPLES}
              onPick={openExample}
              label="Prompt examples"
            />
            <NextLab labId="prompt" onOpenLab={onOpenLab} onHome={onHome} />
          </>
        ) : (
          <>
            <LabCrumb onBack={backToExamples} />
            <ExampleHead
              title={selectedExample.title}
              blurb={selectedExample.blurb}
            />

            <section className="prompt-setup-card" aria-label="Prompt comparison inputs">
              <div className="prompt-user-block">
                <div className="prompt-field-head">
                  <label className="prompt-field-label" htmlFor="prompt-user-input">
                    Shared user message (sent to both sides)
                  </label>
                  <span className="prompt-field-meta">
                    {temperature !== PROMPT_DEFAULT_TEMPERATURE && (
                      <button
                        type="button"
                        className="prompt-temp-chip"
                        disabled={isRunning}
                        onClick={() => setTemperature(PROMPT_DEFAULT_TEMPERATURE)}
                        title="Click to reset temperature to 1.0"
                      >
                        temp {temperature.toFixed(1)} · reset
                      </button>
                    )}
                    <span>{userPrompt.length}/{PROMPT_USER_MAX}</span>
                  </span>
                </div>
                <textarea
                  id="prompt-user-input"
                  className="prompt-textarea is-user"
                  rows={2}
                  maxLength={PROMPT_USER_MAX}
                  value={userPrompt}
                  disabled={isRunning}
                  onChange={(e) => setUserPrompt(e.target.value)}
                  placeholder="Write any message to send under both system prompts"
                />
              </div>

              <div className="prompt-inputs-grid">
                <div className="prompt-input-col is-baseline">
                  <div className="prompt-field-head">
                    <label className="prompt-field-label" htmlFor="prompt-left-system">
                      <span className="sr-only">Left system prompt: </span>
                      {leftLabel}
                    </label>
                    <span className="prompt-token-pill">
                      {leftTokens === 0 ? 'omitted' : `~${leftTokens} tok`}
                    </span>
                  </div>
                  <textarea
                    id="prompt-left-system"
                    className="prompt-textarea"
                    rows={4}
                    maxLength={PROMPT_SYSTEM_MAX}
                    value={leftSystem}
                    disabled={isRunning}
                    onChange={(e) => {
                      const nextVal = e.target.value;
                      setLeftSystem(nextVal);
                      setLeftLabel(nextVal.trim() ? 'Custom baseline' : 'Baseline (no system prompt)');
                    }}
                    placeholder="No system prompt — raw model default"
                  />
                </div>

                <div className="prompt-input-col is-tuned">
                  <div className="prompt-field-head">
                    <label className="prompt-field-label" htmlFor="prompt-right-system">
                      System prompt · <span className="prompt-lane-name">{rightLabel}</span>
                    </label>
                    <span className="prompt-token-pill is-accent">
                      {rightTokens === 0 ? 'omitted' : `~${rightTokens} tok`}
                    </span>
                  </div>
                  <textarea
                    id="prompt-right-system"
                    className="prompt-textarea"
                    rows={4}
                    maxLength={PROMPT_SYSTEM_MAX}
                    value={rightSystem}
                    disabled={isRunning}
                    onChange={(e) => {
                      setRightSystem(e.target.value);
                      setRightLabel(e.target.value.trim() ? 'Custom prompt' : 'No system prompt');
                    }}
                    placeholder="Type any voice, role, format, or boundary…"
                  />
                  {selectedExample.id === 'pizza-voice' && (
                    <div className="prompt-voice-row" role="group" aria-label="Quick voice presets">
                      <span className="prompt-voice-hint">Try a voice or type your own:</span>
                      {Object.values(VOICE_PRESETS).map((preset) => {
                        const active = rightSystem.trim() === preset.system.trim();
                        return (
                          <button
                            key={preset.id}
                            type="button"
                            className={`prompt-voice-pill${active ? ' is-active' : ''}`}
                            disabled={isRunning}
                            onClick={() => {
                              setRightLabel(preset.label);
                              setRightSystem(preset.system);
                              setTemperature(PROMPT_DEFAULT_TEMPERATURE);
                            }}
                          >
                            {preset.label}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>

              <div ref={actionRowRef} className="prompt-action-row">
                <RunButton
                  labels={RUN_LABELS.prompt}
                  state={runState}
                  disabled={!canRun}
                  onClick={() => startRun()}
                />
                {isRunning && (
                  <button type="button" className="prompt-stop-button" onClick={stop}>
                    Stop
                  </button>
                )}
                <p className="prompt-action-note">
                  Runs both requests in parallel with 3 replies each and full token odds.
                </p>
              </div>
            </section>

            {run && (
              <div ref={lanesRef} className="prompt-results" data-follow-anchor="">
                <PromptLegend />

                <div className="prompt-lanes" data-follow-edge="">
                  <section className="prompt-lane-card is-baseline" aria-label={`Baseline: ${run.left.label}`}>
                    <header className="prompt-lane-head">
                      <div className="prompt-lane-title-row">
                        <span className="prompt-lane-kicker">Baseline</span>
                        <h3 className="prompt-lane-title">{run.left.label}</h3>
                      </div>
                      <span className="prompt-lane-meta">
                        {run.left.status === 'running'
                          ? 'Streaming…'
                          : run.left.systemPrompt
                            ? 'system + user'
                            : 'user only'}
                      </span>
                    </header>
                    {run.left.error ? (
                      <p className="decision-error" role="alert">{run.left.error}</p>
                    ) : leftMessage ? (
                      <SamplingProvider value={samplingValue}>
                        <Message
                          message={leftMessage}
                          messageIndex={0}
                          onSelect={(_, index) => setLeftActive(index)}
                          bare
                        />
                      </SamplingProvider>
                    ) : run.left.status === 'running' ? (
                      <p className="code-running">Waiting for baseline tokens…</p>
                    ) : (
                      <p className="code-stopped-note">No reply came back from this lane.</p>
                    )}
                  </section>

                  <section className="prompt-lane-card is-tuned" aria-label={`Tuned: ${run.right.label}`}>
                    <header className="prompt-lane-head">
                      <div className="prompt-lane-title-row">
                        <span className="prompt-lane-kicker is-accent">System prompt</span>
                        <h3 className="prompt-lane-title">{run.right.label}</h3>
                      </div>
                      <span className="prompt-lane-meta">
                        {run.right.status === 'running'
                          ? 'Streaming…'
                          : run.right.systemPrompt
                            ? 'system + user'
                            : 'user only'}
                      </span>
                    </header>
                    {run.right.error ? (
                      <p className="decision-error" role="alert">{run.right.error}</p>
                    ) : rightMessage ? (
                      <SamplingProvider value={samplingValue}>
                        <Message
                          message={rightMessage}
                          messageIndex={1}
                          onSelect={(_, index) => setRightActive(index)}
                          bare
                        />
                      </SamplingProvider>
                    ) : run.right.status === 'running' ? (
                      <p className="code-running">Waiting for steered tokens…</p>
                    ) : (
                      <p className="code-stopped-note">No reply came back from this lane.</p>
                    )}
                  </section>
                </div>

                {comparison && (
                  <section className="prompt-shift-card" aria-label="What shifted between the two prompts">
                    <div className="prompt-shift-head">
                      <h3 className="prompt-shift-title">What shifted</h3>
                      <span className={`prompt-shift-badge is-${comparison.variation.tone}`}>
                        {comparison.variation.badge}
                      </span>
                    </div>
                    <div className="prompt-shift-grid">
                      <div className="prompt-shift-metric">
                        <span className="prompt-shift-label">Top token 1 (highest odds)</span>
                        <span className="prompt-shift-pair">
                          <span className="prompt-shift-val">{comparison.opening.left}</span>
                          <span className="prompt-shift-arrow" aria-hidden="true">→</span>
                          <span className="prompt-shift-val is-tuned">{comparison.opening.right}</span>
                        </span>
                      </div>
                      <div className="prompt-shift-metric">
                        <span className="prompt-shift-label">Variation (3-reply average)</span>
                        <span className="prompt-shift-pair">
                          <span className="prompt-shift-val">{comparison.variation.left}</span>
                          <span className="prompt-shift-arrow" aria-hidden="true">→</span>
                          <span className="prompt-shift-val is-tuned">{comparison.variation.right}</span>
                        </span>
                      </div>
                      <div className="prompt-shift-metric">
                        <span className="prompt-shift-label">Where 3 replies forked</span>
                        <span className="prompt-shift-pair">
                          <span className="prompt-shift-val">{comparison.fork.left}</span>
                          <span className="prompt-shift-arrow" aria-hidden="true">→</span>
                          <span className="prompt-shift-val is-tuned">{comparison.fork.right}</span>
                        </span>
                      </div>
                    </div>
                    {previousDiff && (
                      <p className="prompt-prev-diff">{previousDiff}</p>
                    )}
                  </section>
                )}

                {verdict && (
                  <div className={`tools-verdict is-${verdict.kind}`} role="status" data-follow-end="">
                    <p className="tools-verdict-title">{verdict.title}</p>
                    <p className="tools-verdict-text">{verdict.text}</p>
                  </div>
                )}

                {run.status === 'error' && run.error && (
                  <p className="decision-error" role="alert">{run.error}</p>
                )}

                {run.status === 'stopped' && (
                  <p className="code-stopped-note" role="status">
                    Stopped before both replies finished. Run again to compare the full outputs.
                  </p>
                )}

                {receipt && <Receipt {...receipt} />}

                {run.requests && (
                  <ExactRequest
                    note="These are the exact two JSON requests our server sent in parallel. The system message is the only part that differs between them."
                  >
                    <div className="lab-exact-block">
                      <p className="lab-exact-role">Request 1 · {run.left.label}</p>
                      <pre className="request-echo-message">{JSON.stringify(run.requests.left, null, 2)}</pre>
                    </div>
                    <div className="lab-exact-block">
                      <p className="lab-exact-role">Request 2 · {run.right.label}</p>
                      <pre className="request-echo-message is-new">{JSON.stringify(run.requests.right, null, 2)}</pre>
                    </div>
                  </ExactRequest>
                )}
              </div>
            )}

            <ChangeSomething
              chips={changeChips}
              disabled={isRunning}
              note={selectedExample.id === 'pizza-voice'
                ? 'Or edit the system prompt box directly and click Run both again to test any voice you want.'
                : null}
            />

            <NextLab labId="prompt" onOpenLab={onOpenLab} onHome={onHome} />
          </>
        )}

        <FollowTail {...follow.tail} />
      </FollowProvider>
    </div>
  );
});

export default PromptWorkbench;
