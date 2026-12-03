import { ALL_EXAMPLES_LABEL } from '../../lib/coachCopy';

// The row above an open example: the one back link, and which example this
// is. `index` is zero-based; leave it out for a prompt the visitor typed.
export default function LabCrumb({ onBack, index = null, total = null, disabled = false, children = null }) {
  const position = Number.isInteger(index) && index >= 0 && Number.isInteger(total)
    ? `Example ${index + 1} of ${total}`
    : null;
  return (
    <div className="lab-crumb">
      <button type="button" className="lab-crumb-back" onClick={onBack} disabled={disabled}>
        {ALL_EXAMPLES_LABEL}
      </button>
      {children}
      {position && <span className="lab-crumb-position">{position}</span>}
    </div>
  );
}
