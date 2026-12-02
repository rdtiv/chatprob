import { useEffect, useRef, useState } from 'react';
import CodeMarkdown from './CodeMarkdown';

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

export default function CodeAnswerBox({
  markdown,
  writing = false,
  replaced = false,
  model = null,
}) {
  const [copied, setCopied] = useState(false);
  const timer = useRef(null);

  useEffect(() => () => {
    clearTimeout(timer.current);
  }, []);

  const showCopied = () => {
    setCopied(true);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setCopied(false), 1500);
  };

  const copy = () => {
    if (writing || !markdown) return;
    const write = navigator.clipboard?.writeText;
    if (typeof write === 'function') {
      write.call(navigator.clipboard, markdown).then(
        () => showCopied(),
        () => {
          if (fallbackCopy(markdown)) showCopied();
        },
      );
      return;
    }
    if (fallbackCopy(markdown)) showCopied();
  };

  const label = replaced ? 'Server fallback table' : 'Model answer';
  const status = writing ? 'Writing…' : replaced ? 'Built from sandbox JSON' : model || '';

  return (
    <div
      className={`code-answer-frame${writing ? ' is-live' : ''}${replaced ? ' is-replaced' : ''}`}
      role="region"
      aria-label={replaced ? 'Server fallback answer built from sandbox JSON' : 'Rendered answer written by Model call 2'}
    >
      <div className="code-answer-bar">
        <span className="code-answer-dot" aria-hidden="true" />
        <span className="code-answer-label">{label}</span>
        {status ? <span className="code-answer-meta">{status}</span> : null}
        <button
          type="button"
          className="code-fence-copy glass-chip"
          disabled={writing || !markdown}
          aria-label={writing ? 'Copy answer when finished' : 'Copy answer'}
          onClick={copy}
        >
          {copied ? 'Copied' : 'Copy'}
        </button>
      </div>
      <div className="code-answer-body">
        <CodeMarkdown markdown={markdown} />
      </div>
    </div>
  );
}
