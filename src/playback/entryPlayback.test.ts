import { describe, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { BasePlayer, type PlayItem } from "./player";
import { playerHost } from "./playerHost";
import { findEntityTarget, playEntity, useEntityPlayable } from "./PlayerStage";
import { playback } from "./coordinator";
import { relatedRecordUris } from "../builtin/studio/models/studio";

class EntryPlayer extends BasePlayer {
  loaded: PlayItem | null = null;
  constructor() {
    super({ id: "entry-test", name: "Entry", appId: "test" });
  }
  canPlay(uri: string) { return uri === "gondol:episode:direct"; }
  load(item: PlayItem) { this.loaded = item; }
  play() {}
  pause() {}
  seek() {}
}

describe("entry playback", () => {
  test("direct players start loading in the caller's gesture", async () => {
    const player = new EntryPlayer();
    const remove = playerHost.register(player);
    try {
      const result = playEntity({ uri: "gondol:episode:direct", title: "Episode" });
      expect(player.loaded?.title).toBe("Episode");
      expect(await result).toBe(true);
    } finally {
      remove();
    }
  });

  test("related requests are used when no direct player matches", async () => {
    const remove = playback.addRequestResolver((uri) => uri === "gondol:episode:related" ? { uri: "musik:isrc:SEABC2400001", title: "Song" } : null);
    try {
      expect(await playEntity({ uri: "gondol:episode:related", title: "Episode" })).toBe(true);
      expect(playback.getSnapshot().current?.request.title).toBe("Song");
      expect(playback.getSnapshot().context?.uri).toBe("musik:isrc:SEABC2400001");
      expect(await playEntity({ uri: "gondol:episode:unknown", title: "Unknown" })).toBe(false);
    } finally {
      remove();
      playback.stop();
    }
  });

  test("related media items retain their kind and data when played", async () => {
    const player = new EntryPlayer();
    const removePlayer = playerHost.register(player);
    const removePlayable = playerHost.addPlayables([{ player: player.id, mediaKinds: ["video"] }]);
    const removeRelations = playback.addRelatedUriResolver((uri) => {
      if (uri === "gondol:episode:related") return ["gondol:collection:1"];
      if (uri === "gondol:collection:1") return [
        "gondol:episode:related",
        "gondol:media:1",
        { uri: "gondol:media:1", title: "Video", mediaKind: "video", data: { src: "/video.mp4" } },
      ];
      return [];
    });
    try {
      expect(await playEntity({ uri: "gondol:episode:related", title: "Episode" })).toBe(true);
      expect(player.loaded).toMatchObject({
        uri: "gondol:media:1",
        title: "Video",
        mediaKind: "video",
        data: { src: "/video.mp4", context: { uri: "gondol:media:1", label: "Video" } },
      });
    } finally {
      removeRelations();
      removePlayable();
      removePlayer();
    }
  });

  test("related entity URIs are resolved by their player", async () => {
    const player = new EntryPlayer();
    const removePlayer = playerHost.register(player);
    const removeRelations = playback.addRelatedUriResolver((uri) => uri === "gondol:series:1" ? ["gondol:episode:direct"] : []);
    try {
      expect(await playEntity({ uri: "gondol:series:1", title: "Series" })).toBe(true);
      expect(player.loaded?.uri).toBe("gondol:episode:direct");
    } finally {
      removeRelations();
      removePlayer();
    }
  });

  test("studio URI-valued relations resolve through multiple records to a player", async () => {
    const player = new EntryPlayer();
    const removePlayer = playerHost.register(player);
    const relation = [{ key: "next", to_type_id: "type", to_entity_type: null }];
    const removeRelations = playback.addRelatedUriResolver((uri) => {
      if (uri === "gondol:lite_record:1") return relatedRecordUris({ next: "gondol:lite_record:2" }, relation);
      if (uri === "gondol:lite_record:2") return relatedRecordUris({ next: "gondol:episode:direct" }, [{ key: "next", to_type_id: null, to_entity_type: "episode" }]);
      return [];
    });
    try {
      expect(await findEntityTarget({ uri: "gondol:lite_record:1", title: "Record" })).toMatchObject({
        player,
        item: { uri: "gondol:episode:direct" },
      });
      expect(await playEntity({ uri: "gondol:lite_record:1", title: "Record" })).toBe(true);
      expect(player.loaded?.uri).toBe("gondol:episode:direct");
    } finally {
      removeRelations();
      removePlayer();
    }
  });

  test("direct entity playback keeps data resolved by its player", async () => {
    class ResolvingPlayer extends EntryPlayer {
      resolve(uri: string) { return { uri, title: "Resolved", data: { src: "/file.mp4" } }; }
    }
    const player = new ResolvingPlayer();
    const remove = playerHost.register(player);
    try {
      expect(await playEntity({ uri: "gondol:episode:direct", title: "Episode" })).toBe(true);
      expect(player.loaded).toMatchObject({ title: "Resolved", data: { src: "/file.mp4" } });
    } finally {
      remove();
    }
  });

  test("a failed direct player resolution falls back to related items", async () => {
    class FailingPlayer extends EntryPlayer {
      canPlay(uri: string) { return uri === "gondol:episode:broken" || super.canPlay(uri); }
      resolve(uri: string) {
        if (uri === "gondol:episode:broken") throw new Error("unavailable");
        return { uri, title: "Related" };
      }
    }
    const player = new FailingPlayer();
    const removePlayer = playerHost.register(player);
    const removeRelations = playback.addRelatedUriResolver((uri) => uri === "gondol:episode:broken" ? ["gondol:episode:direct"] : []);
    try {
      expect(await playEntity({ uri: "gondol:episode:broken", title: "Broken" })).toBe(true);
      expect(player.loaded?.uri).toBe("gondol:episode:direct");
    } finally {
      removeRelations();
      removePlayer();
    }
  });

  test("a slow earlier resolution cannot replace a newer selection", async () => {
    let finish!: (item: PlayItem) => void;
    class SlowPlayer extends EntryPlayer {
      canPlay(uri: string) { return uri === "gondol:episode:first" || uri === "gondol:episode:second"; }
      resolve(uri: string): Promise<PlayItem> | PlayItem {
        return uri.endsWith("first") ? new Promise((resolve) => { finish = resolve; }) : { uri, title: "Second" };
      }
    }
    const player = new SlowPlayer();
    const remove = playerHost.register(player);
    try {
      const first = playEntity({ uri: "gondol:episode:first", title: "First" });
      await playEntity({ uri: "gondol:episode:second", title: "Second" });
      finish({ uri: "gondol:episode:first", title: "First" });
      await first;
      expect(player.loaded?.uri).toBe("gondol:episode:second");
    } finally {
      remove();
    }
  });

  test("the playable hook identifies direct players and respects its enabled flag", () => {
    const remove = playerHost.register(new EntryPlayer());
    const Probe = ({ enabled }: { enabled: boolean }) => createElement("span", null, String(useEntityPlayable("gondol:episode:direct", enabled)));
    try {
      expect(renderToStaticMarkup(createElement(Probe, { enabled: true }))).toBe("<span>true</span>");
      expect(renderToStaticMarkup(createElement(Probe, { enabled: false }))).toBe("<span>false</span>");
    } finally {
      remove();
    }
  });
});
