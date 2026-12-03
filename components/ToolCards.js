import { formatDurationMs } from '../lib/replyTiming';
import { lookupBadge, lookupDurationMs, lookupNotes, lookupStatus, savedCallNote } from '../lib/toolsLab';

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

// `request` is the literal line our server sent. `requestParts`, when given,
// is that same line cut at its blank ({ before, blank, after }), so the blank
// can be marked; `requestNote` is one line about the request.
export function ToolResultCard({
  result, badge = RESULT_BADGE, status = null, request = null, requestParts = null, requestNote = null, note = null,
}) {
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
      {request && (
        <pre className="tool-code tool-request-line">
          {requestParts ? (
            <>{requestParts.before}<mark className="request-blank">{requestParts.blank}</mark>{requestParts.after}</>
          ) : request}
        </pre>
      )}
      {request && requestNote && <p className="tool-card-note tool-request-note">{requestNote}</p>}
      <pre className="tool-code">{result.content}</pre>
      {note && <p className="tool-card-note">{note}</p>}
    </div>
  );
}

// A whole round trip in one block, as a saved Generate conversation shows it:
// each request the model wrote, followed by what came back for it. The words
// on each card come from what the save holds (lib/toolsLab.js): a lookup our
// server never made is not shown as an API call, and has no time to report.
export default function ToolRound({ calls, results }) {
  if (!Array.isArray(calls) || calls.length === 0) return null;
  const notes = lookupNotes(results);
  return (
    <div className="tool-round">
      {calls.map((call, i) => {
        const result = results?.[i];
        return (
          <div key={call.id ?? i}>
            <ToolCallCard
              call={call}
              samples={i === 0 ? samplesLine(call.samples, calls.length) : null}
              note={i === 0 ? savedCallNote(results) : null}
            />
            {result && (
              <ToolResultCard
                result={{ ...result, durationMs: lookupDurationMs(result) }}
                badge={lookupBadge(result)}
                status={lookupStatus(result)}
                request={result.request ?? null}
                note={notes[i]}
              />
            )}
          </div>
        );
      })}
    </div>
  );
}
