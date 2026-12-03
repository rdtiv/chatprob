import { CHANGE_SOMETHING_LABEL } from '../../lib/coachCopy';
import { isPlainClick } from '../../lib/plainClick';

// "Now change something": two or three chips that re-run the open example
// with one thing altered. Each chip is { id, label, onClick, disabled }. A
// chip with `href` goes somewhere else instead of re-running: it is a link,
// and looks it.
export default function ChangeSomething({ chips, disabled = false, note = null, className = '' }) {
  const shown = (chips || []).filter(Boolean);
  if (shown.length === 0) return null;
  return (
    <section className={`lab-change${className ? ` ${className}` : ''}`} aria-label={CHANGE_SOMETHING_LABEL}>
      <h3 className="lab-change-label">{CHANGE_SOMETHING_LABEL}</h3>
      <div className="lab-change-chips">
        {shown.map((chip) => (chip.href ? (
          // A chip that goes to another lab is a real link: it can be opened
          // in a new tab, and a screen reader announces it as a link.
          <a
            key={chip.id ?? chip.label}
            className="lab-chip is-link"
            href={chip.href}
            onClick={(event) => {
              if (!isPlainClick(event)) return;
              event.preventDefault();
              chip.onClick?.();
            }}
          >
            {chip.label}
          </a>
        ) : (
          <button
            key={chip.id ?? chip.label}
            type="button"
            className="lab-chip"
            disabled={disabled || chip.disabled}
            onClick={chip.onClick}
          >
            {chip.label}
          </button>
        )))}
      </div>
      {note && <p className="lab-change-note">{note}</p>}
    </section>
  );
}
