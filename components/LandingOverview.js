import {
  HOME_HEADLINE,
  HOME_LEDE,
  HOME_START_NOTE,
  LAB_STRIP_LABELS,
  MODE_CARDS,
  homeEyebrow,
  homeSections,
  labCardName,
  labStep,
} from '../lib/coachCopy';
import Catch from './lab/Catch';

// A plain left click switches labs in place; anything else (new tab, middle
// click, a keyboard modifier) is left to the link's real address.
function isPlainClick(event) {
  return event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey;
}

function LabCard({ lab, index, headingLevel, onSelectMode }) {
  const Heading = headingLevel;
  return (
    <article className={`home-card home-card-${lab.id}`}>
      <span className="home-card-step" aria-hidden="true">{labStep(index)}</span>
      <Heading className="home-card-name">
        <a
          className="home-card-link"
          href={`/?mode=${lab.id}`}
          aria-label={labCardName(lab.id)}
          onClick={(event) => {
            if (!isPlainClick(event)) return;
            event.preventDefault();
            onSelectMode(lab.mode);
          }}
        >
          {lab.label}
        </a>
      </Heading>
      <p className="home-card-kicker">{lab.kicker}</p>
      <p className="home-card-body">{lab.cardBody}</p>
      <dl className="home-card-foot">
        <dt>{LAB_STRIP_LABELS.comesBack}</dt>
        <dd>{lab.comesBackShort}</dd>
        <dt>{LAB_STRIP_LABELS.catch}</dt>
        <dd><Catch text={lab.catch} /></dd>
      </dl>
    </article>
  );
}

export default function LandingOverview({ onSelectMode }) {
  const sections = homeSections();
  const grouped = sections.some((section) => section.title);
  const first = MODE_CARDS[0];

  return (
    <div className="home-view" role="region" aria-label="ChatProb lab overview">
      <section className="home-hero">
        <p className="home-eyebrow">{homeEyebrow()}</p>
        <h1 className="home-title">{HOME_HEADLINE}</h1>
        <p className="home-subtitle">{HOME_LEDE}</p>
        <div className="home-start-row">
          <a
            className="home-start"
            href={`/?mode=${first.id}`}
            onClick={(event) => {
              if (!isPlainClick(event)) return;
              event.preventDefault();
              onSelectMode(first.mode);
            }}
          >
            Start with lab 1 <span aria-hidden="true">→</span>
          </a>
          <small className="home-start-note">{HOME_START_NOTE}</small>
        </div>
      </section>

      {sections.map((section) => (
        <section
          key={section.id}
          className="home-section"
          aria-label={section.title || 'Choose a lab'}
        >
          {section.title && (
            <div className="home-group">
              <h2 className="home-group-title">{section.title}</h2>
              <p className="home-group-caption">{section.caption}</p>
            </div>
          )}
          <div className={`home-grid is-${Math.min(section.items.length, 3)}-up${section.items.length === 4 ? ' is-quad' : ''}`}>
            {section.items.map(({ lab, index }) => (
              <LabCard
                key={lab.id}
                lab={lab}
                index={index}
                headingLevel={grouped ? 'h3' : 'h2'}
                onSelectMode={onSelectMode}
              />
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}
