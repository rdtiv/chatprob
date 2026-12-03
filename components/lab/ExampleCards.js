// The four example cards of a lab. Every lab uses this one component: a
// title of a few words and one line, and the whole card is the button.
export default function ExampleCards({ examples, onPick, disabled = false, label = 'Examples' }) {
  return (
    <section className="lab-examples" aria-label={label}>
      {examples.map((example) => (
        <button
          key={example.id}
          type="button"
          className="lab-example"
          disabled={disabled}
          onClick={() => onPick(example.id)}
        >
          <span className="lab-example-title">{example.title}</span>
          <span className="lab-example-blurb">{example.blurb}</span>
        </button>
      ))}
    </section>
  );
}
