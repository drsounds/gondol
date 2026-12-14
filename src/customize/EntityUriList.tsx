import type { ReactNode } from "react";
import { EntityRow } from "../entities/EntityRow";
import { entityTypeLabel, labelFor, useEntityLabels } from "../entities/lookup";
import { parseEntityUri } from "../entities/uri";
import { useI18n } from "../i18n/i18n";
import { SkeletonRows } from "../shell/Skeleton";
import { useSiteShows } from "../sites/sites";

/** One item of an <EntityUriList/>: an entity's URI, or a web link with a title of its own. */
export interface UriListItem {
  uri: string;
  title?: string | null;
}

/**
 * The list most view components draw: a heading and `<EntityRow/>`s for entity URIs (labels from
 * entities/lookup.ts, rows the site doesn't show left out), skeleton rows while loading.
 */
export function EntityUriList({
  title,
  items,
  loading,
  numbered,
  empty,
}: {
  title: string;
  items: UriListItem[];
  loading?: boolean;
  numbered?: boolean;
  empty?: ReactNode;
}) {
  const { t } = useI18n();
  const siteShows = useSiteShows();
  const shown = items.filter((item) => !parseEntityUri(item.uri) || siteShows.uri(item.uri));
  const { data: labels } = useEntityLabels(shown.filter((item) => parseEntityUri(item.uri)).map((item) => item.uri));
  return (
    <section className="view-component">
      <h2 className="view-component__title">{title}</h2>
      {loading ? (
        <SkeletonRows rows={4} />
      ) : shown.length ? (
        <ol className="library-list">
          {shown.map((item, index) => {
            const parsed = parseEntityUri(item.uri);
            const name = item.title?.trim() || (parsed ? labelFor(labels, item.uri) : undefined) || item.uri;
            return parsed ? (
              <EntityRow key={`${item.uri}-${index}`} uri={item.uri} name={name} meta={entityTypeLabel(t, item.uri)} number={numbered ? index + 1 : undefined} />
            ) : (
              <EntityRow
                key={`${item.uri}-${index}`}
                name={name}
                meta={item.uri}
                number={numbered ? index + 1 : undefined}
                onOpen={() => window.open(item.uri, "_blank", "noopener")}
              />
            );
          })}
        </ol>
      ) : (
        empty ?? <p className="muted">{t("customize.listEmpty")}</p>
      )}
    </section>
  );
}
