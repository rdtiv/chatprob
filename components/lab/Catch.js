// Renders a catch line such as "Likely ≠ true". The sign is drawn, not typed:
// the display serif has no ≠ glyph, and a screen reader says "is not".
export default function Catch({ text }) {
  const [left, right] = String(text || '').split(' ≠ ');
  if (right == null) return <>{text}</>;
  return (
    <>
      {left}
      <svg className="lab-ne" viewBox="0 0 12 12" role="img" aria-label="is not" focusable="false">
        <path d="M2 4.4h8M2 7.6h8M8.2 1.6 3.8 10.4" fill="none" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round" />
      </svg>
      {right}
    </>
  );
}
