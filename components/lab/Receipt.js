import { Fragment } from 'react';

// One receipt line, in the same order in every lab: model · time · tokens ·
// cost. A lab passes only what it really knows; a missing part is left out
// rather than filled in.
export default function Receipt({ model = null, time = null, tokens = null, cost = null, className = '' }) {
  const parts = [
    ['model', model],
    ['time', time],
    ['tokens', tokens],
    ['cost', cost],
  ].filter(([, value]) => value != null && value !== '');
  if (parts.length === 0) return null;
  return (
    <p className={`lab-receipt${className ? ` ${className}` : ''}`}>
      {parts.map(([key, value], index) => (
        <Fragment key={key}>
          {index > 0 && <span className="lab-receipt-sep" aria-hidden="true"> · </span>}
          <span className={`lab-receipt-part is-${key}`}>{value}</span>
        </Fragment>
      ))}
    </p>
  );
}
