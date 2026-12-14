import { EntityUriList } from "../../../customize/EntityUriList";
import type { ViewComponentProps } from "../../../customize/components";
import { useLibrary } from "../models/library";

/** The library's saved or pinned entities, newest first, as a view component. */
export default function LibraryComponent({ props, title }: ViewComponentProps) {
  const library = useLibrary();
  const limit = typeof props.limit === "number" && props.limit > 0 ? props.limit : 8;
  const list = props.list === "pinned" ? library.pinned : library.saved;
  return <EntityUriList title={title} loading={library.isLoading} items={list.slice(0, limit).map((item) => ({ uri: item.spacify_uri, title: item.label }))} />;
}
