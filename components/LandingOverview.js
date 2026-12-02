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
              <div className="home-card-top">
                <span className="home-card-step" aria-hidden="true">{card.step}</span>
                <span className="home-card-honesty">{card.honesty}</span>
              </div>

              <div className="home-card-body">
                <h2 className="home-card-name">{card.label}</h2>
                <p className="home-card-tagline">{card.title}</p>
                <p className="home-card-mechanic">{card.mechanic}</p>
              </div>

              <div className="home-card-tags" aria-label="What this lab shows">
                {card.tags.map((tag) => (
                  <span key={tag} className="home-card-tag">{tag}</span>
                ))}
              </div>

              <div className="home-card-footer">
                <span className="home-card-cta">
                  {card.cta}
                  <span className="home-card-arrow" aria-hidden="true">→</span>
                </span>
                {hasSavedChat && (
                  <span className="home-card-badge">
                    {savedChatCount} saved {savedChatCount === 1 ? 'message' : 'messages'}
                  </span>
                )}
              </div>
            </button>
          );
        })}
      </section>

      <p className="home-order-note">{HOME_ORDER_NOTE}</p>
    </div>
  );
}
