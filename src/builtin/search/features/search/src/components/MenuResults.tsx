import { useState, type CSSProperties } from "react";
import { ActionMenu } from "../../../../../../entities/ActionMenu";
import { Icon } from "../../../../../../design-system/bungalow-79d923";
import { useI18n } from "../../../../../../i18n/i18n";
import { menuHue, type MenuMatch } from "../../../../../../search/menuSearch";

/** How many matches show before "Show all". */
const SHOWN = 5;

export function MenuResults({ matches, onOpen }: { matches: MenuMatch[]; onOpen: (match: MenuMatch) => void }) {
  const { t } = useI18n();
  const [all, setAll] = useState(false);
  if (!matches.length) return null;
  const shown = all ? matches : matches.slice(0, SHOWN);
  return (
    <section className="search-section" data-search-menu="">
      <div className="search-section__head">
        <h2 className="search-section__title">{t("search.menuResults")}</h2>
        {matches.length > SHOWN ? (
          <button type="button" className="link-button" onClick={() => setAll(!all)}>
            {all ? t("search.showLess") : t("search.showAll")}
          </button>
        ) : null}
      </div>
      <ul className="search-list" data-row-list>
        {shown.map((match) => (
          <MenuRow key={match.key} match={match} onOpen={() => onOpen(match)} />
        ))}
      </ul>
    </section>
  );
}

function MenuRow({ match, onOpen }: { match: MenuMatch; onOpen: () => void }) {
  const { t } = useI18n();
  const sub = match.kind === "app" ? t("search.kindApp") : [t("search.kindFeature"), match.appName].filter(Boolean).join(" · ");
  return (
    <li className="search-row action-row">
      <button type="button" className="search-row__main" onClick={onOpen} title={match.description}>
        <span className="search-art search-art--sm" style={{ "--tile-hue": menuHue(match.appId) } as CSSProperties} aria-hidden="true">
          <Icon name={match.iconName} />
        </span>
        <span className="search-row__text">
          <span className="search-row__title">{match.name}</span>
          <span className="search-row__sub">{sub}</span>
        </span>
      </button>
      <ActionMenu name={match.name} actions={[{ key: "open", label: t("actions.open"), aspects: ["view"], onSelect: onOpen }]} />
    </li>
  );
}
