import { useEffect, useRef, useState } from 'react';
import { highlightTypeScript } from '../lib/codeHighlight';
import { SHOW_ALL_LABEL, SHOW_LESS_LABEL } from '../lib/coachCopy';
import { useFollow, useInnerFollow } from './useStreamFollow';

function fallbackCopy(text) {
  const area = document.createElement('textarea');
  area.value = text;
  area.setAttribute('readonly', '');
  area.style.position = 'fixed';
  area.style.opacity = '0';
  document.body.appendChild(area);
  area.focus();
  area.select();
  let ok = false;
  try {
    ok = document.execCommand('copy');
  } catch {
    ok = false;
  }
  area.remove();
  return ok;
}

export default function CodeFence({ source, writing = false, status = '' }) {
  const [copied, setCopied] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const timer = useRef(null);
  const rootRef = useRef(null);
  const preRef = useRef(null);
  const { reveal } = useFollow();
  // The block is held to a fixed height so a long function does not push the
  // page down by a thousand pixels. While the model writes, the block keeps
  // its own last line in view; afterwards it stays that height until the
  // reader asks for all of it.
  const overflows = useInnerFollow(preRef, writing && !expanded, source);
  const tokens = highlightTypeScript(source);

  useEffect(() => () => {
    clearTimeout(timer.current);
  }, []);

  const showCopied = () => {
    setCopied(true);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setCopied(false), 1500);
  };

  const copy = () => {
    if (writing || !source) return;
    const write = navigator.clipboard?.writeText;
    if (typeof write === 'function') {
      write.call(navigator.clipboard, source).then(
        () => showCopied(),
        () => {
          if (fallbackCopy(source)) showCopied();
        },
      );
      return;
    }
    if (fallbackCopy(source)) showCopied();
  };

  return (
    <div ref={rootRef} className={`code-fence${writing ? ' is-live' : ''}${expanded ? '' : ' is-capped'}`}>
      <div className="code-fence-bar">
        <span className="code-fence-lang">TypeScript</span>
        {status ? <span className="code-fence-status">{status}</span> : null}
        <button
          type="button"
          className="code-fence-copy"
          disabled={writing || !source}
          aria-label={writing ? 'Copy TypeScript when the function is finished' : 'Copy TypeScript'}
          onClick={copy}
        >
          {copied ? 'Copied' : 'Copy'}
        </button>
      </div>
      <pre ref={preRef} className="code-ts">
        <code>
          {tokens.map((piece, index) => (
            <span key={index} className={piece.role === 'plain' ? undefined : `ts-${piece.role}`}>
              {piece.text}
            </span>
          ))}
        </code>
      </pre>
      {!writing && (overflows || expanded) && (
        <div className="code-fence-foot">
          <button
            type="button"
            className="code-fence-more"
            aria-expanded={expanded}
            onClick={() => {
              setExpanded((value) => !value);
              // Closing a long block from its end would leave the reader
              // somewhere below it; keep the block itself in view.
              if (expanded) requestAnimationFrame(() => reveal(rootRef.current, 'nearest'));
            }}
          >
            {expanded ? SHOW_LESS_LABEL : SHOW_ALL_LABEL}
          </button>
        </div>
      )}
    </div>
  );
}
