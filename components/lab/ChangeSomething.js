import { CHANGE_SOMETHING_LABEL } from '../../lib/coachCopy';

// "Now change something": two or three chips that re-run the open example
// with one thing altered. Each chip is { id, label, onClick, disabled }. A
// chip with `link` goes somewhere else instead of re-running, and looks it.
export default function ChangeSomething({ chips, disabled = false, note = null, className = '' }) {
  const shown = (chips || []).filter(Boolean);
  if (shown.length === 0) return null;
  return (
    <section className={`lab-change${className ? ` ${className}` : ''}`} aria-label={CHANGE_SOMETHING_LABEL}>
      <h3 className="lab-change-label">{CHANGE_SOMETHING_LABEL}</h3>
      <div className="lab-change-chips">
        {shown.map((chip) => (
          <button
            key={chip.id ?? chip.label}
            type="button"
            className={`lab-chip${chip.link ? ' is-link' : ''}`}
            disabled={disabled || chip.disabled}
            onClick={chip.onClick}
          >
            {chip.label}
          </button>
        ))}
      </div>
      {note && <p className="lab-change-note">{note}</p>}
    </section>
  );
}
