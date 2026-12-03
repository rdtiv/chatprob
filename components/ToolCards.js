import { formatDurationMs } from '../lib/replyTiming';

// The two cards of a tool round trip: the request the model wrote, and what
// our server got back when it ran it. Generate's saved conversations and the
// Tools lab draw the same cards; each passes the words that are true where
// the card is shown.

// The model emits arguments as a string, token by token. It can be malformed:
// pretty-print when it parses, show the raw text when it does not, and never
// throw.
export function formatToolArguments(raw) {
  if (typeof raw !== 'string' || raw === '') return '';
  try {
    return JSON.stringify(JSON.parse(raw), null, 2);
  } catch {
    return raw;
  }
}

export const CALL_BADGE = 'the model asked for a tool';
export const RESULT_BADGE = 'our server called the weather API';
export const CALL_NOTE = 'It did not run anything. It wrote this request — a function name and a JSON argument — one token at a time, the same way it writes words. Our server read it and made the API call. The API returns no probabilities for these tokens, so there is nothing to shade here.';
export const RESULT_OK_NOTE = 'Unedited, exactly as it came back. This text goes to the model as a new message — it is everything the model knows about the weather right now.';
export const RESULT_FAILED_NOTE = 'The call failed. We hand the model the error, unedited, and let it answer from that.';

function samplesLine(samples, callCount) {
  if (!(samples?.total > 1)) return null;
  const all = samples.agreed === samples.total;
  if (callCount > 1) {
    return all
      ? `All ${samples.total} samples asked for these same calls.`
      : `${samples.agreed} of ${samples.total} samples asked for these calls.`;
  }
  return all
    ? `All ${samples.total} samples asked for this same call.`
    : `${samples.agreed} of ${samples.total} samples asked for this call.`;
}

export function ToolCallCard({ call, badge = CALL_BADGE, samples = null, note = null }) {
  return (
    <div className="tool-card is-call">
      <div className="tool-card-head">
        <span className="tool-card-badge">{badge}</span>
        <span className="tool-card-name">{call.name}</span>
      </div>
      <pre className="tool-code">{formatToolArguments(call.arguments)}</pre>
      {samples && <p className="tool-card-samples">{samples}</p>}
      {note && <p className="tool-card-note">{note}</p>}
    </div>
  );
}

export function ToolResultCard({ result, badge = RESULT_BADGE, status = null, request = null, note = null }) {
  const duration = formatDurationMs(result.durationMs);
  return (
    <div className={`tool-card is-result${result.ok ? '' : ' is-error'}`}>
      <div className="tool-card-head">
        <span className="tool-card-badge">{badge}</span>
        <span className="tool-card-status">
          {status ?? (result.ok ? (result.status ?? 'ok') : 'failed')}
          {duration ? ` · ${duration}` : ''}
        </span>
      </div>
      {request && <pre className="tool-code tool-request-line">{request}</pre>}
      <pre className="tool-code">{result.content}</pre>
      {note && <p className="tool-card-note">{note}</p>}
    </div>
  );
}

// A whole round trip in one block, as a saved Generate conversation shows it:
// each request the model wrote, followed by what came back for it.
export default function ToolRound({ calls, results }) {
  if (!Array.isArray(calls) || calls.length === 0) return null;
  return (
    <div className="tool-round">
      {calls.map((call, i) => {
        const result = results?.[i];
        return (
          <div key={call.id ?? i}>
            <ToolCallCard
              call={call}
              samples={i === 0 ? samplesLine(call.samples, calls.length) : null}
              note={i === 0 ? CALL_NOTE : null}
            />
            {result && (
              <ToolResultCard
                result={result}
                note={i === 0 ? (result.ok ? RESULT_OK_NOTE : RESULT_FAILED_NOTE) : null}
              />
            )}
          </div>
        );
      })}
    </div>
  );
}
