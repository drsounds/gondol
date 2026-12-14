import { useQuery } from "@tanstack/react-query";
import { EntityUriList } from "../../../customize/EntityUriList";
import type { ViewComponentProps } from "../../../customize/components";
import { parseEntityUri } from "../../../entities/uri";
import { playlistByKeyQueryOptions } from "../models/playlists";

/** A playlist's items in its order, as a view component (the playlist is picked in its settings). */
export default function PlaylistComponent({ props, title }: ViewComponentProps) {
  const key = typeof props.playlist === "string" ? (parseEntityUri(props.playlist)?.entityId ?? "") : "";
  const limit = typeof props.limit === "number" && props.limit > 0 ? props.limit : 10;
  const query = useQuery({ ...playlistByKeyQueryOptions(key), enabled: !!key });
  const items = query.data?.items ?? [];
  return (
    <EntityUriList
      title={title}
      numbered
      loading={query.isLoading}
      items={items.slice(0, limit).map((item) => ({ uri: item.uri, title: item.title }))}
    />
  );
}
