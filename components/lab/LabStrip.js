import { LAB_STRIP_LABELS, labFor } from '../../lib/coachCopy';
import Catch from './Catch';

// The three-cell strip under every lab's lesson: You send / Comes back / The
// catch. `compact` is the one-line form shown once an example is open.
export default function LabStrip({ labId, compact = false }) {
  const lab = labFor(labId);
  if (!lab) return null;

  if (compact) {
    return (
      <p className="lab-catch-line">
        <strong className="lab-catch-term">
          {LAB_STRIP_LABELS.catch}: <Catch text={lab.catch} />.
        </strong>{' '}
        {lab.catchNote}
      </p>
    );
  }

  return (
    <dl className="lab-strip">
      <div className="lab-strip-cell">
        <dt>{LAB_STRIP_LABELS.youSend}</dt>
        <dd>{lab.youSend}</dd>
      </div>
      <div className="lab-strip-cell">
        <dt>{LAB_STRIP_LABELS.comesBack}</dt>
        <dd>{lab.comesBack}</dd>
      </div>
      <div className="lab-strip-cell is-catch">
        <dt>{LAB_STRIP_LABELS.catch}: <Catch text={lab.catch} /></dt>
        <dd>{lab.catchNote}</dd>
      </div>
    </dl>
  );
}
