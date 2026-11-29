import { describe, expect, test } from "bun:test";
import { matchPlayable, sortPlayables } from "./playables";
import { BasePlayer, type LoadOptions, type PlayItem } from "./player";
import { PlayerHost } from "./playerHost";
import { playerResolutions } from "./manifestPlayers";
import { appManifestSchema } from "../apps/manifest";

class FakePlayer extends BasePlayer {
  loads: { item: PlayItem; options?: LoadOptions }[] = [];
  constructor(id: string, options: { exclusive?: boolean; showIdle?: boolean } = {}) {
    super({ id, name: id, appId: "test", exclusive: options.exclusive, showIdle: options.showIdle });
  }
  load(item: PlayItem, options?: LoadOptions) {
    this.loads.push({ item, options });
    this.setState({ item, status: options?.autoPlay === false ? "paused" : "playing", positionMs: options?.startMs ?? 0 });
  }
  play() {
    this.setState({ status: "playing" });
  }
  pause() {
    this.setState({ status: "paused" });
  }
  seek(positionMs: number) {
    this.setState({ positionMs });
  }
  /** Something else started it (a playlist's own button, another device). */
  startByItself(item: PlayItem) {
    this.setState({ item, status: "playing" });
  }
}

describe("playable declarations", () => {
  const declarations = sortPlayables([
    { player: "video", mediaKinds: ["video", "audio"] },
    { player: "content", entityTypes: ["episode", "segment"] },
    { player: "music", schemes: ["musik:"] },
    { player: "music", hosts: ["youtube.com"], order: 5 },
    { player: "early", entityTypes: ["segment"], order: -1 },
  ]);

  test("match entity types, media kinds, schemes and hosts", () => {
    expect(matchPlayable(declarations, "gondol:episode:abc")).toBe("content");
    expect(matchPlayable(declarations, "gondol:media:abc", { mediaKind: "video" })).toBe("video");
    expect(matchPlayable(declarations, "musik:isrc:SEABC2400001")).toBe("music");
    expect(matchPlayable(declarations, "https://www.youtube.com/watch?v=dQw4w9WgXcQ")).toBe("music");
    expect(matchPlayable(declarations, "https://example.com/")).toBeNull();
  });

  test("order decides between declarations, then registration", () => {
    expect(matchPlayable(declarations, "gondol:segment:abc")).toBe("early");
    expect(matchPlayable(declarations, "gondol:segment:abc", {}, (id) => id !== "early")).toBe("content");
  });
});

describe("player host", () => {
  function setup() {
    const host = new PlayerHost();
    const music = new FakePlayer("music");
    const video = new FakePlayer("video");
    const timer = new FakePlayer("timer", { exclusive: false, showIdle: true });
    host.register(music);
    host.register(video);
    host.register(timer);
    host.addPlayables([
      { player: "music", schemes: ["musik:"] },
      { player: "video", entityTypes: ["episode"] },
      { player: "timer", entityTypes: ["task"] },
    ]);
    return { host, music, video, timer };
  }

  test("play finds the player, loads the item and makes it active", async () => {
    const { host, video } = setup();
    expect(await host.play({ uri: "gondol:episode:1", title: "Pilot" })).toBe(true);
    expect(video.loads.map((l) => l.item.title)).toEqual(["Pilot"]);
    expect(host.getSnapshot().activeId).toBe("video");
    expect(host.getSnapshot().shownId).toBe("video");
    expect(await host.play("gondol:nothing:1")).toBe(false);
  });

  test("an exclusive player pauses the other exclusive ones, timers keep running", async () => {
    const { host, music, video, timer } = setup();
    await host.play({ uri: "gondol:task:1", title: "Write" });
    await host.play({ uri: "musik:isrc:SEABC2400001", title: "Song" });
    expect(timer.getState().status).toBe("playing");
    await host.play({ uri: "gondol:episode:1", title: "Pilot" });
    expect(music.getState().status).toBe("paused");
    expect(video.getState().status).toBe("playing");
    expect(timer.getState().status).toBe("playing");
  });

  test("a player that starts by itself becomes the active one", async () => {
    const { host, music, video } = setup();
    await host.play({ uri: "gondol:episode:1", title: "Pilot" });
    music.startByItself({ uri: "musik:isrc:SEABC2400001", title: "Song" });
    expect(host.getSnapshot().activeId).toBe("music");
    expect(video.getState().status).toBe("paused");
  });

  test("cueing (autoPlay false) loads without taking over", async () => {
    const { host, music, video } = setup();
    await host.play({ uri: "musik:isrc:SEABC2400001", title: "Song" });
    await host.play({ uri: "gondol:episode:1", title: "Pilot" }, { autoPlay: false });
    expect(host.getSnapshot().activeId).toBe("music");
    expect(music.getState().status).toBe("playing");
    expect(video.getState().item?.uri).toBe("gondol:episode:1");
    expect(host.isLoaded("gondol:episode:1")).toBe(true);
    expect(host.seekItem("gondol:episode:1", 60_000)).toBe(true);
    expect(video.getState().positionMs).toBe(60_000);
    expect(host.getSnapshot().activeId).toBe("video");
  });

  test("the bar shows an idle player with an item while nothing is active", async () => {
    const { host, timer } = setup();
    expect(host.getSnapshot().shownId).toBe("timer");
    timer.load({ uri: "gondol:task:1", title: "Write" }, { autoPlay: false });
    expect(host.getSnapshot().shownId).toBe("timer");
    expect(host.hasSession()).toBe(true);
  });

  test("transport acts on the shown player", async () => {
    const { host, video } = setup();
    await host.play({ uri: "gondol:episode:1", title: "Pilot" });
    host.toggle();
    expect(video.getState().status).toBe("paused");
    host.toggle();
    expect(video.getState().status).toBe("playing");
    host.seekBy(5000);
    expect(video.getState().positionMs).toBe(5000);
  });

  test("sync replaces players whose apps went off", () => {
    const host = new PlayerHost();
    let made = 0;
    const create = () => {
      made++;
      return new FakePlayer("a");
    };
    const contribution = { definition: { id: "a", name: "A", appId: "x" }, create };
    host.sync([contribution], []);
    host.sync([contribution], []);
    expect(made).toBe(1);
    host.sync([], []);
    expect(host.all()).toEqual([]);
  });
});

describe("manifest players and playables", () => {
  const base = {
    id: "demo",
    slug: "demo",
    name: { en: "Demo" },
    description: { en: "Demo" },
    iconName: "play",
    defaultFeatureId: "home",
    features: [{ id: "home", name: { en: "Home" }, path: "demo" }],
  };

  test("validate and turn into answers", () => {
    const manifest = appManifestSchema.parse({
      ...base,
      players: [{ id: "demo-player", name: { en: "Demo" }, surface: "move" }],
      playables: [{ player: "demo-player", entityTypes: ["episode"], mediaKinds: ["video"] }],
    });
    const resolutions = playerResolutions("demo", manifest.players, manifest.playables, { "demo-player": (d) => new FakePlayer(d.id) });
    expect(resolutions).toHaveLength(2);
  });

  test("a playable needs something to match", () => {
    expect(appManifestSchema.safeParse({ ...base, playables: [{ player: "x" }] }).success).toBe(false);
  });

  test("players need code, and code a declaration", () => {
    expect(() => playerResolutions("demo", [{ id: "p", name: "P" }], [], {})).toThrow();
    expect(() => playerResolutions("demo", [], [], { p: (d) => new FakePlayer(d.id) })).toThrow();
  });
});
