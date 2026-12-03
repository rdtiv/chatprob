// The one solid primary button of a lab. `labels` is { idle, busy, again }
// from RUN_LABELS; `state` picks which one is showing.
export default function RunButton({ labels, state = 'idle', className = '', ...rest }) {
  return (
    <button type="button" className={`lab-run-button${className ? ` ${className}` : ''}`} {...rest}>
      {labels[state] ?? labels.idle}
    </button>
  );
}
