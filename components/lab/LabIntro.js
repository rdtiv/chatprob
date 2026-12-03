import { useRef } from 'react';
import { labEyebrow, labFor } from '../../lib/coachCopy';
import { useBrowserLayoutEffect, useFollow } from '../useStreamFollow';
import LabStrip from './LabStrip';

// The opening of every lab: "Lab N of M", what kind of call this is, one
// sentence, and the strip. Once an example is open the learner has read it,
// so `compact` keeps only the eyebrow and the catch line.
export default function LabIntro({ labId, compact = false }) {
  const lab = labFor(labId);
  const rootRef = useRef(null);
  const { toTop } = useFollow();

  // The cards and an open example are two views in one scroller, and this is
  // the first thing in both. Whichever view just appeared starts at its top,
  // so a card picked from far down the list opens on its title and its main
  // action, and "All examples" lands back on the lab's opening.
  useBrowserLayoutEffect(() => {
    toTop(rootRef.current);
  }, [compact, toTop]);

  if (!lab) return null;

  if (compact) {
    return (
      <header ref={rootRef} className="lab-intro is-compact">
        {/* Still the page's top heading once the big title is gone. */}
        <h1 className="lab-eyebrow">
          {labEyebrow(labId)}
          <span className="lab-eyebrow-kicker"> · {lab.kicker}</span>
        </h1>
        <LabStrip labId={labId} compact />
      </header>
    );
  }

  return (
    <header ref={rootRef} className="lab-intro">
      <p className="lab-eyebrow">{labEyebrow(labId)}</p>
      <h1 className="lab-title">{lab.kicker}</h1>
      <p className="lab-lesson">{lab.lesson}</p>
      <LabStrip labId={labId} />
    </header>
  );
}
