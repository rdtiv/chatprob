import { NEW_BELOW_LABEL } from '../lib/coachCopy';

// Shown when the reader scrolled away during a run and newer content is out
// of sight below. It is the last child of the lab's scroller and sticks to
// the bottom edge of the visible area, so it can never sit on top of the
// composer or the send button, which live outside the scroller.
export default function NewBelowPill({ visible, onClick }) {
  return (
    <div className="new-below-dock">
      {visible && (
        <button type="button" className="new-below-pill" onClick={onClick}>
          {NEW_BELOW_LABEL}
          <span aria-hidden="true">↓</span>
        </button>
      )}
    </div>
  );
}
