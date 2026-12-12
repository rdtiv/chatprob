import { NEW_BELOW_LABEL } from '../lib/coachCopy';

// Shown when newer content from a run is out of sight below: the reader
// scrolled away while it ran, or it ended with more than fits on screen.
//
// It is the last child of the lab's scroller and floats cleanly near the
// bottom-right of the visible column as a translucent Liquid Glass chevron
// button — never an opaque full-width banner. Touches and clicks pass straight
// through the surrounding lane to the cards underneath; only the button itself
// takes pointer events.
//
// The status line is always on the page and only its text changes, so a
// screen reader says the label once each time the button appears.
export default function NewBelowPill({ visible, onClick, dockRef }) {
  return (
    <div className="new-below-dock" ref={dockRef}>
      <span className="sr-only" role="status">{visible ? NEW_BELOW_LABEL : ''}</span>
      {visible && (
        <div className="new-below-band">
          <button
            type="button"
            className="new-below-pill"
            onClick={onClick}
            title={NEW_BELOW_LABEL}
          >
            <span className="sr-only">{NEW_BELOW_LABEL}</span>
            <svg
              className="new-below-chevron"
              viewBox="0 0 20 20"
              fill="none"
              aria-hidden="true"
            >
              <path
                d="M5.25 7.75L10 12.5L14.75 7.75"
                stroke="currentColor"
                strokeWidth="1.9"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </button>
        </div>
      )}
    </div>
  );
}
