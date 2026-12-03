// The one solid primary button of a lab. `labels` is { idle, busy, again }
// from RUN_LABELS; `state` picks which one is showing.
// While `state === 'busy'`, keep the button focusable with `aria-disabled`
// instead of native `disabled` so starting a run from the keyboard does not
// drop focus back to `document.body`.
export default function RunButton({
  labels,
  state = 'idle',
  className = '',
  disabled = false,
  type = 'button',
  onClick,
  ...rest
}) {
  const busy = state === 'busy';
  const nativeDisabled = Boolean(disabled && !busy);
  const handleClick = (event) => {
    if (busy || nativeDisabled) {
      event.preventDefault();
      return;
    }
    onClick?.(event);
  };
  return (
    <button
      type={busy ? 'button' : type}
      className={`lab-run-button${busy ? ' is-busy' : ''}${className ? ` ${className}` : ''}`}
      disabled={nativeDisabled}
      aria-disabled={busy ? 'true' : undefined}
      aria-busy={busy ? 'true' : undefined}
      onClick={handleClick}
      {...rest}
    >
      {labels[state] ?? labels.idle}
    </button>
  );
}
