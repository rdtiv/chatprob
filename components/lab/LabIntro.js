import { labEyebrow, labFor } from '../../lib/coachCopy';
import LabStrip from './LabStrip';

// The opening of every lab: "Lab N of M", what kind of call this is, one
// sentence, and the strip. Once an example is open the learner has read it,
// so `compact` keeps only the eyebrow and the catch line.
export default function LabIntro({ labId, compact = false }) {
  const lab = labFor(labId);
  if (!lab) return null;

  if (compact) {
    return (
      <header className="lab-intro is-compact">
        <p className="lab-eyebrow">
          {labEyebrow(labId)}
          <span className="lab-eyebrow-kicker"> · {lab.kicker}</span>
        </p>
        <LabStrip labId={labId} compact />
      </header>
    );
  }

  return (
    <header className="lab-intro">
      <p className="lab-eyebrow">{labEyebrow(labId)}</p>
      <h1 className="lab-title">{lab.kicker}</h1>
      <p className="lab-lesson">{lab.lesson}</p>
      <LabStrip labId={labId} />
    </header>
  );
}
