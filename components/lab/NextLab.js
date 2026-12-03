import { labFor, nextLabFor, stackLine } from '../../lib/coachCopy';

// The footer of every lab: a one-line bridge and a button to the next lab.
// The last lab closes the path instead and points back to the front door.
// `compact` is the one-row form shown under an open Generate conversation.
export default function NextLab({ labId, onOpenLab, onHome, compact = false }) {
  const lab = labFor(labId);
  if (!lab) return null;
  const next = nextLabFor(labId);

  if (!next) {
    return (
      <footer className="lab-next is-last">
        <div className="lab-next-text">
          <strong className="lab-next-bridge">{stackLine()}</strong>
        </div>
        <button type="button" className="lab-next-button" onClick={onHome}>
          Back to all labs
        </button>
      </footer>
    );
  }

  return (
    <footer className={`lab-next${compact ? ' is-compact' : ''}`}>
      <div className="lab-next-text">
        <p className="lab-next-eyebrow">{next.eyebrow}</p>
        <strong className="lab-next-bridge">{next.bridge}</strong>
      </div>
      <button type="button" className="lab-next-button" onClick={() => onOpenLab(next.lab.mode)}>
        {next.button}
      </button>
    </footer>
  );
}
