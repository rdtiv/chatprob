// Title and one line for the example that is open.
export default function ExampleHead({ title, blurb = null, id }) {
  return (
    <div className="lab-example-head">
      <h2 className="lab-example-heading" id={id}>{title}</h2>
      {blurb && <p className="lab-example-sub">{blurb}</p>}
    </div>
  );
}
