import { useEffect, useId, useRef, useState } from 'react';
import { EXACT_REQUEST_HIDE_LABEL, EXACT_REQUEST_LABEL } from '../../lib/coachCopy';
import { useFollow } from '../useStreamFollow';

// "See the exact request": the same disclosure in every lab. The body is
// whatever that lab really sent, rendered by the lab; it is only mounted
// while open.
export default function ExactRequest({ children, note = null, className = '', onToggle }) {
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const rootRef = useRef(null);
  const { reveal } = useFollow();

  // The link often sits at the bottom edge of its scroller, so the request
  // would open out of sight. Bring it into view; a long one lines up with the
  // top so the link that closes it stays on screen.
  useEffect(() => {
    if (open) reveal(rootRef.current, 'nearest');
  }, [open, reveal]);

  return (
    <div ref={rootRef} className={`request-echo lab-exact${className ? ` ${className}` : ''}`}>
      <button
        type="button"
        className="request-echo-toggle"
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        onClick={() => {
          setOpen((value) => !value);
          onToggle?.(!open);
        }}
      >
        {open ? EXACT_REQUEST_HIDE_LABEL : EXACT_REQUEST_LABEL}
      </button>
      {open && (
        <>
          <div id={panelId} className="request-echo-panel">
            {children}
          </div>
          {note && <p className="request-echo-note">{note}</p>}
        </>
      )}
    </div>
  );
}
