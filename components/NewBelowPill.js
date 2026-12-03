import { NEW_BELOW_LABEL } from '../lib/coachCopy';

// Shown when newer content from a run is out of sight below: the reader
// scrolled away while it ran, or it ended with more than fits on screen.
//
// It is the last child of the lab's scroller and sticks to the bottom edge of
// the visible area, in a band of its own. The band is opaque and as wide as
// the view, so the button never sits on top of a control the reader can see:
// whatever is behind the band is simply below the fold. The composer and the
// send button live outside the scroller, so it cannot cover those either.
//
// The status line is always on the page and only its text changes, so a
// screen reader says the label once each time the pill appears.
export default function NewBelowPill({ visible, onClick, dockRef }) {
  return (
    <div className="new-below-dock" ref={dockRef}>
      <span className="sr-only" role="status">{visible ? NEW_BELOW_LABEL : ''}</span>
      {visible && (
        <div className="new-below-band">
          <button type="button" className="new-below-pill" onClick={onClick}>
            {NEW_BELOW_LABEL}
            <span aria-hidden="true">↓</span>
          </button>
        </div>
      )}
    </div>
  );
}
