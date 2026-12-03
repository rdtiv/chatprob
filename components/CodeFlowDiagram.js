import { Fragment } from 'react';
import { buildFlowStages } from '../lib/codeFlow';

function StatusDot({ status }) {
  if (status === 'active') {
    return <span className="code-flow-dot is-active" aria-hidden="true" />;
  }
  if (status === 'done') {
    return (
      <svg className="code-flow-icon is-done" viewBox="0 0 12 12" width="12" height="12" aria-hidden="true">
        <path
          d="M2.2 6.2 4.8 8.8 9.8 3.3"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    );
  }
  if (status === 'warn') {
    return (
      <svg className="code-flow-icon is-warn" viewBox="0 0 12 12" width="12" height="12" aria-hidden="true">
        <path
          d="M6 2.5v4.2M6 9.3h.01"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
        />
      </svg>
    );
  }
  return <span className="code-flow-dot is-idle" aria-hidden="true" />;
}

function Connector({ label, active }) {
  return (
    <div className={`code-flow-connector${active ? ' is-active' : ''}`} aria-hidden="true">
      <svg className="code-flow-arrow-down" viewBox="0 0 12 20" width="12" height="20">
        <line x1="6" y1="1" x2="6" y2="15" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
        <path
          d="M2.5 12 6 17 9.5 12"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
      <span className="code-flow-edge-label">{label}</span>
      <svg className="code-flow-arrow" viewBox="0 0 40 12" width="40" height="12" preserveAspectRatio="none">
        <line x1="1" y1="6" x2="33" y2="6" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
        <path
          d="M29.5 2.5 34.5 6l-5 3.5"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    </div>
  );
}

export default function CodeFlowDiagram({ dataset, turn = null, onSelectStage, onAdjustQuery }) {
  const flow = buildFlowStages(dataset, turn);

  return (
    <section
      className={`code-flow is-${flow.mode}`}
      aria-label={flow.heading}
    >
      <div className="code-flow-head">
        <span className="code-flow-heading">{flow.heading}</span>
        {flow.mode === 'recap' && (
          <div className="code-flow-actions">
            <span className="code-flow-hint">Tap a stage to jump to it</span>
            {typeof onAdjustQuery === 'function' && (
              <button
                type="button"
                className="code-flow-loop-btn"
                onClick={onAdjustQuery}
              >
                Adjust question ↺
              </button>
            )}
          </div>
        )}
      </div>
      <div className="code-flow-scroll">
        <div className="code-flow-track" role="list">
          {flow.stages.map((stage, idx) => {
            const interactive = stage.clickable && typeof onSelectStage === 'function';
            const nextStage = flow.stages[idx + 1];
            const connectorActive = nextStage
              ? (nextStage.status === 'active' || nextStage.status === 'done' || nextStage.status === 'warn')
              : false;
            const content = (
              <>
                <span className="code-flow-node-top">
                  <span className="code-flow-step">{stage.step}</span>
                  <StatusDot status={stage.status} />
                </span>
                <strong className="code-flow-title">{stage.title}</strong>
                <span className="code-flow-detail">{stage.detail}</span>
                <span className="code-flow-meta">{stage.meta}</span>
              </>
            );
            return (
              <Fragment key={stage.id}>
                <div className="code-flow-slot" role="listitem">
                  {interactive ? (
                    <button
                      type="button"
                      className={`code-flow-node is-${stage.status} is-clickable`}
                      onClick={() => onSelectStage(stage.id)}
                    >
                      {content}
                    </button>
                  ) : (
                    <div className={`code-flow-node is-${stage.status}`}>
                      {content}
                    </div>
                  )}
                </div>
                {idx < flow.connectors.length && (
                  <Connector label={flow.connectors[idx]} active={connectorActive} />
                )}
              </Fragment>
            );
          })}
        </div>
      </div>
    </section>
  );
}
