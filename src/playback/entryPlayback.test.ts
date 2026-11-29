import { describe, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { BasePlayer, type PlayItem } from "./player";
import { playerHost } from "./playerHost";
import { playEntity, useEntityPlayable } from "./PlayerStage";
import { playback } from "./coordinator";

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
