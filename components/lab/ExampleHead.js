import { useEffect, useRef } from 'react';

// Title and one line for the example that is open. The card that was picked
// is gone by the time this appears, so keyboard focus moves to the title
// instead of falling back to the top of the page.
export default function ExampleHead({ title, blurb = null, id }) {
  const headingRef = useRef(null);
  useEffect(() => {
    headingRef.current?.focus({ preventScroll: true });
  }, []);
  return (
    <div className="lab-example-head">
      <h2 ref={headingRef} tabIndex={-1} className="lab-example-heading" id={id}>{title}</h2>
      {blurb && <p className="lab-example-sub">{blurb}</p>}
    </div>
  );
}
