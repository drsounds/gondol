import { expect, test } from "bun:test";
import { YouTubeService } from "./youtube";

test("blocked autoplay leaves YouTube paused so the user can retry", async () => {
  const previousWindow = globalThis.window;
  const previousDocument = globalThis.document;
  let events: { onReady: () => void; onAutoplayBlocked: () => void } | undefined;
  let plays = 0;
  class FakePlayer {
    constructor(_element: HTMLElement, options: { events: typeof events }) { events = options.events; }
    setVolume() {}
    playVideo() { plays++; }
    destroy() {}
  }
  const element = () => ({ className: "", appendChild() {}, remove() {} }) as unknown as HTMLElement;
  Object.assign(globalThis, {
    window: { YT: { Player: FakePlayer }, location: { origin: "https://example.com" } },
    document: { createElement: element },
  });
  const service = new YouTubeService({ id: "youtube", name: "YouTube", aspects: [], appId: "test", create: () => service });
  const unmount = service.getPlayerSurface().mount(element());
  try {
    service.loadUri("youtube:abcdefghijk");
    await Promise.resolve();
    expect(events).toBeDefined();
    events!.onReady();
    expect(plays).toBe(1);
    events!.onAutoplayBlocked();
    expect(service.getPlaybackState()).toBe("paused");
    service.play();
    expect(plays).toBe(2);
  } finally {
    unmount();
    Object.assign(globalThis, { window: previousWindow, document: previousDocument });
  }
});
