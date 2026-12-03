import { HOME_HEADLINE, HOME_ORDER_NOTE, HOME_SUBTITLE, MODE_CARDS } from '../lib/coachCopy';

export default function LandingOverview({ onSelectMode, savedChatCount = 0 }) {
  return (
    <div className="home-view" role="region" aria-label="ChatProb lab overview">
      <section className="home-hero">
        <p className="home-eyebrow">Four interactive AI labs</p>
        <h1 className="home-title">{HOME_HEADLINE}</h1>
        <p className="home-subtitle">{HOME_SUBTITLE}</p>
      </section>

      <section className="home-grid" aria-label="Choose a lab">
        {MODE_CARDS.map((card) => {
          const hasSavedChat = card.id === 'generate' && savedChatCount > 0;
          return (
            <button
              key={card.id}
              type="button"
              className={`home-card home-card-${card.id}`}
              onClick={() => onSelectMode(card.id)}
            >
              <span className="home-card-top">
                <span className="home-card-step" aria-hidden="true">{card.step}</span>
                <span className="home-card-honesty">{card.honesty}</span>
              </span>

              <span className="home-card-body">
                <span className="home-card-name">{card.label}</span>
                <span className="home-card-tagline">{card.title}</span>
                <span className="home-card-mechanic">{card.mechanic}</span>
              </span>

              <span className="home-card-tags">
                {card.tags.map((tag) => (
                  <span key={tag} className="home-card-tag">{tag}</span>
                ))}
              </span>

              <span className="home-card-footer">
                <span className="home-card-cta">
                  {card.cta}
                  <span className="home-card-arrow" aria-hidden="true">→</span>
                </span>
                {hasSavedChat && (
                  <span className="home-card-badge">
                    {savedChatCount} saved {savedChatCount === 1 ? 'message' : 'messages'}
                  </span>
                )}
              </span>
            </button>
          );
        })}
      </section>

      <p className="home-order-note">{HOME_ORDER_NOTE}</p>
    </div>
  );
}
