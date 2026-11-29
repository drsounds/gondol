import { matchPlayable, sortPlayables, type PlayableDeclaration, type PlayerContribution } from "./playables";
import { isPlayingState, type LoadOptions, type Player, type PlayerPlace, type PlayItem } from "./player";

/**
 * The player host: every player the apps bring, the one session each keeps, which one is active,
 * and where each player's component is shown.
 *
 * - **Sessions.** A player has at most one item loaded. Playing something (`play(uri)`) finds the
 *   player through the playable declarations, loads the item there and makes that player active.
 *   A player that starts playing by itself (a playlist's play button, a timer started on another
 *   device) becomes active too. When an exclusive player becomes active, the others that are
 *   exclusive are told (`onDeactivate`, which pauses them by default); timers keep running.
 * - **Places.** A player with a component (a video) gets one element for its life. The host puts
 *   it in the best place there is: the page slot for its item (the episode's page), the stage in
 *   Now playing while that's open, the dock at the bottom of the desktop menu while it's active,
 *   else a hidden parking place where it keeps playing. `move` players' elements are moved there
 *   (synchronously, in the same task, so media never pauses; `moveBefore` keeps iframes alive
 *   where the browser has it); `overlay` players' stay in a fixed layer laid over the place.
 */

export interface PlayerHostSnapshot {
  /** The active player's id. */
  activeId: string | null;
  /** What the bar shows: the active player, else one showing its idle item. */
  shownId: string | null;
  nowPlayingOpen: boolean;
  /** Bumped on every change (players, places). */
  version: number;
}

type SlotPlace = Exclude<PlayerPlace, "hidden">;

interface Slot {
  place: SlotPlace;
  element: HTMLElement;
  /** A page slot holds the player of this item. */
  uri?: string;
  /** The player that a stage or dock slot is for (null: whichever is active). */
  playerId?: string | null;
}

/**
 * Whether the element is laid out (not display: none, not in an inert subtree), with room in it:
 * a stage or a dock sizes itself; a page slot is as tall as what plays in it, so it only has to be
 * laid out.
 */
function shown(element: HTMLElement, sized = true): boolean {
  if (!element.isConnected) return false;
  if (element.closest("[inert]")) return false;
  if (!sized) return element.getClientRects().length > 0;
  const rect = element.getBoundingClientRect();
  return rect.width >= 2 && rect.height >= 2;
}

function moveInto(target: HTMLElement, element: HTMLElement) {
  if (element.parentElement === target) return;
  const move = (target as HTMLElement & { moveBefore?: (node: Node, child: Node | null) => void }).moveBefore;
  if (move && element.isConnected && target.isConnected) {
    try {
      move.call(target, element, null);
      return;
    } catch {
      // Different documents or not allowed: a plain move.
    }
  }
  target.appendChild(element);
}

export class PlayerHost {
  private players = new Map<string, Player>();
  private contributions = new Map<string, PlayerContribution>();
  private declarations: PlayableDeclaration[] = [];
  private unsubscribers = new Map<string, () => void>();
  private lastStatus = new Map<string, string>();
  private lastItem = new Map<string, string | undefined>();
  private listeners = new Set<() => void>();
  private snapshot: PlayerHostSnapshot = { activeId: null, shownId: null, nowPlayingOpen: false, version: 0 };

  private slots = new Set<Slot>();
  private elements = new Map<string, HTMLElement>();
  private places = new Map<string, PlayerPlace>();
  private parking: HTMLElement | null = null;
  private frame = 0;

  // ---- store ---------------------------------------------------------------------------------

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getSnapshot = (): PlayerHostSnapshot => this.snapshot;

  private changed(patch: Partial<PlayerHostSnapshot> = {}) {
    const next = { ...this.snapshot, ...patch };
    next.shownId = this.computeShown(next.activeId);
    next.version = this.snapshot.version + 1;
    this.snapshot = next;
    this.arrange();
    for (const listener of [...this.listeners]) listener();
  }

  private computeShown(activeId: string | null): string | null {
    const active = activeId ? this.players.get(activeId) : undefined;
    if (active && active.getState().item) return active.id;
    // Nothing active with an item: one that shows while idle (a loaded task), else the active one.
    const idle = [...this.players.values()].filter((player) => player.showIdle);
    const withItem = idle.find((player) => player.getState().item);
    if (withItem) return withItem.id;
    if (idle[0]) return idle[0].id;
    return active?.id ?? null;
  }

  // ---- players ---------------------------------------------------------------------------------

  /** Makes the registered players exactly `contributions` (apps on), and the declarations `playables`. */
  sync(contributions: readonly PlayerContribution[], playables: readonly PlayableDeclaration[]): void {
    const wanted = new Map(contributions.map((c) => [c.definition.id, c]));
    for (const [id, player] of [...this.players]) {
      const contribution = wanted.get(id);
      if (contribution && this.contributions.get(id) === contribution) continue;
      if (contribution && this.contributions.get(id)?.create === contribution.create) {
        this.contributions.set(id, contribution);
        continue;
      }
      this.remove(id, player);
    }
    for (const [id, contribution] of wanted) {
      if (this.players.has(id)) continue;
      try {
        this.add(contribution.create(contribution.definition), contribution);
      } catch (error) {
        console.error(`gondol: player "${id}" failed to start`, error);
      }
    }
    this.declarations = sortPlayables(playables);
    this.changed();
  }

  /** Registers a player made by hand (tests, or code that doesn't go through a manifest). */
  register(player: Player): () => void {
    this.add(player);
    this.changed();
    return () => {
      if (this.players.get(player.id) === player) {
        this.remove(player.id, player);
        this.changed();
      }
    };
  }

  /** Adds playable declarations by hand (tests); returns their removal. */
  addPlayables(playables: readonly PlayableDeclaration[]): () => void {
    this.declarations = sortPlayables([...this.declarations, ...playables]);
    return () => {
      this.declarations = this.declarations.filter((d) => !playables.includes(d));
    };
  }

  private add(player: Player, contribution?: PlayerContribution) {
    this.players.set(player.id, player);
    if (contribution) this.contributions.set(player.id, contribution);
    this.lastStatus.set(player.id, player.getState().status);
    this.lastItem.set(player.id, player.getState().item?.uri);
    this.unsubscribers.set(player.id, player.subscribe(() => this.onPlayerChanged(player)));
  }

  private remove(id: string, player: Player) {
    this.unsubscribers.get(id)?.();
    this.unsubscribers.delete(id);
    this.players.delete(id);
    this.contributions.delete(id);
    this.lastStatus.delete(id);
    this.lastItem.delete(id);
    this.elements.get(id)?.remove();
    this.elements.delete(id);
    this.places.delete(id);
    try {
      player.onDestroy();
    } catch (error) {
      console.error(`gondol: player "${id}" failed to stop`, error);
    }
    if (this.snapshot.activeId === id) this.snapshot = { ...this.snapshot, activeId: null };
  }

  private onPlayerChanged(player: Player) {
    const state = player.getState();
    const was = this.lastStatus.get(player.id);
    const wasItem = this.lastItem.get(player.id);
    this.lastStatus.set(player.id, state.status);
    this.lastItem.set(player.id, state.item?.uri);
    const startedNow = isPlayingState(state) && was !== "playing" && was !== "loading";
    if (startedNow && this.snapshot.activeId !== player.id) {
      this.activate(player);
      return;
    }
    // Position ticks are the player's own business (its components subscribe to it); the host
    // only cares when what it shows or where it shows it can change.
    if (state.status !== was || state.item?.uri !== wasItem) this.changed();
  }

  /** Every registered player. */
  all(): Player[] {
    return [...this.players.values()];
  }

  get(id: string | null | undefined): Player | undefined {
    return id ? this.players.get(id) : undefined;
  }

  /** The player that plays `uri`: the playable declarations, then each player's `canPlay`. */
  playerFor(uri: string, hint: Partial<PlayItem> = {}): Player | null {
    const id = matchPlayable(this.declarations, uri, hint, (playerId) => this.players.has(playerId));
    if (id) return this.players.get(id) ?? null;
    for (const player of this.players.values()) {
      try {
        if (player.canPlay?.(uri)) return player;
      } catch {
        // The next one may know.
      }
    }
    return null;
  }

  canPlay(uri: string, hint: Partial<PlayItem> = {}): boolean {
    return !!this.playerFor(uri, hint);
  }

  /** The active player, if any. */
  active(): Player | undefined {
    return this.get(this.snapshot.activeId);
  }

  /** What the bar shows (the active player, else one with an idle item). */
  shown(): Player | undefined {
    return this.get(this.snapshot.shownId);
  }

  /** Makes `player` the active one: the previous one is told, exclusive ones pause each other. */
  activate(player: Player | null): void {
    const previous = this.active();
    if (previous === player) return;
    if (player?.exclusive) {
      for (const other of this.players.values()) {
        if (other === player || !other.exclusive) continue;
        if (other !== previous && !isPlayingState(other.getState())) continue;
        try {
          other.onDeactivate(player);
        } catch (error) {
          console.error(`gondol: player "${other.id}" failed to deactivate`, error);
        }
      }
    } else if (previous && previous !== player && !previous.exclusive) {
      previous.onDeactivate(player);
    }
    this.snapshot = { ...this.snapshot, activeId: player?.id ?? null };
    player?.onActivate();
    this.changed();
  }

  /**
   * Plays `target` (a URI or an item) on the player that plays it. `autoPlay: false` only cues it
   * there (a page showing its player before it plays), without making it the active one.
   */
  async play(target: string | PlayItem, options: LoadOptions & { player?: string } = {}): Promise<boolean> {
    const hint: Partial<PlayItem> = typeof target === "string" ? {} : target;
    const uri = typeof target === "string" ? target : target.uri;
    const player = options.player ? this.get(options.player) : this.playerFor(uri, hint);
    if (!player) return false;
    const item = typeof target === "string" || !target.title ? await player.resolve(uri, hint) : target;
    if (!item) return false;
    const autoPlay = options.autoPlay ?? true;
    if (autoPlay) this.activate(player);
    await player.load(item, { ...options, autoPlay });
    this.changed();
    return true;
  }

  /** Whether `uri` is what `player` (or whichever plays it) has loaded. */
  isLoaded(uri: string, hint: Partial<PlayItem> = {}): boolean {
    return this.playerFor(uri, hint)?.getState().item?.uri === uri;
  }

  /** Seeks the player that has `uri` loaded to `positionMs` and plays it; false when it isn't loaded. */
  seekItem(uri: string, positionMs: number, hint: Partial<PlayItem> = {}): boolean {
    const player = this.playerFor(uri, hint);
    if (!player || player.getState().item?.uri !== uri) return false;
    player.seek(positionMs);
    player.play();
    return true;
  }

  // ---- transport (the shown player) ----------------------------------------------------------

  private target(): Player | undefined {
    return this.shown();
  }

  toggle(): void {
    const player = this.target();
    if (!player) return;
    if (isPlayingState(player.getState())) player.pause();
    else {
      this.activate(player);
      player.play();
    }
  }
  playActive(): void {
    const player = this.target();
    if (!player) return;
    this.activate(player);
    player.play();
  }
  pause(): void {
    this.target()?.pause();
  }
  stop(): void {
    this.target()?.stop();
  }
  next(): void {
    this.target()?.next();
  }
  previous(): void {
    this.target()?.previous();
  }
  seek(positionMs: number): void {
    const player = this.target();
    if (!player) return;
    const { durationMs } = player.getState();
    player.seek(Math.max(0, durationMs > 0 ? Math.min(positionMs, durationMs) : positionMs));
  }
  seekBy(deltaMs: number): void {
    const player = this.target();
    if (player) this.seek(player.getState().positionMs + deltaMs);
  }
  setVolume(volume: number): void {
    this.target()?.setVolume(Math.max(0, Math.min(1, volume)));
  }
  toggleMute(): void {
    this.target()?.toggleMute();
  }
  toggleShuffle(): void {
    this.target()?.toggleShuffle();
  }
  cycleRepeat(): void {
    this.target()?.cycleRepeat();
  }

  /** Whether there is something for the transport keys to act on. */
  hasSession(): boolean {
    return !!this.target()?.getState().item;
  }

  // ---- Now playing ---------------------------------------------------------------------------

  setNowPlayingOpen(open: boolean): void {
    if (open === this.snapshot.nowPlayingOpen) return;
    this.changed({ nowPlayingOpen: open });
  }

  toggleNowPlaying(): void {
    this.setNowPlayingOpen(!this.snapshot.nowPlayingOpen);
  }

  // ---- places ----------------------------------------------------------------------------------

  /** The element a player's component lives in (made once; the stage portals into it). */
  elementFor(player: Player): HTMLElement | null {
    if (typeof document === "undefined" || player.surface === "none") return null;
    let element = this.elements.get(player.id);
    if (!element) {
      element = document.createElement("div");
      element.className = "player-surface";
      element.dataset.player = player.id;
      this.elements.set(player.id, element);
      if (this.parking) {
        this.parking.appendChild(element);
        this.arrange();
      }
    }
    return element;
  }

  /** Where the player's component is now. */
  placeOf(playerId: string): PlayerPlace {
    return this.places.get(playerId) ?? "hidden";
  }

  /** The fixed layer that holds parked (and overlay) players; the player stage registers it. */
  setParking(element: HTMLElement | null): void {
    this.parking = element;
    if (element) for (const el of this.elements.values()) if (!el.isConnected) element.appendChild(el);
    this.arrange();
  }

  /**
   * Registers a place: `page` (with the item's `uri`), `stage` or `dock`. Returns its removal.
   * Both run the arrangement at once, so call them from a ref callback or a layout effect: a media
   * element moved out of a slot that is about to go never leaves the document for long enough to
   * pause.
   */
  addSlot(place: SlotPlace, element: HTMLElement, options: { uri?: string; playerId?: string | null } = {}): () => void {
    const slot: Slot = { place, element, uri: options.uri, playerId: options.playerId };
    this.slots.add(slot);
    this.arrange();
    return () => {
      this.slots.delete(slot);
      this.arrange();
    };
  }

  private slotFor(player: Player): { place: SlotPlace; element: HTMLElement } | null {
    const uri = player.getState().item?.uri;
    const isShown = this.snapshot.shownId === player.id;
    const find = (place: SlotPlace, match: (slot: Slot) => boolean) => {
      // The newest first: a page that just opened wins over one that is going.
      const list = [...this.slots].reverse();
      return list.find((slot) => slot.place === place && match(slot) && shown(slot.element, place !== "page")) ?? null;
    };
    if (isShown && this.snapshot.nowPlayingOpen) {
      const stage = find("stage", (slot) => !slot.playerId || slot.playerId === player.id);
      if (stage) return stage;
    }
    if (uri) {
      const page = find("page", (slot) => slot.uri === uri);
      if (page) return page;
    }
    if (isShown) {
      const dock = find("dock", (slot) => !slot.playerId || slot.playerId === player.id);
      if (dock) return dock;
    }
    return null;
  }

  /** Puts every player's component in its place (now, synchronously). */
  arrange(): void {
    if (typeof document === "undefined") return;
    let overlays = false;
    let moved = false;
    for (const [id, element] of this.elements) {
      const player = this.players.get(id);
      if (!player) continue;
      const slot = this.slotFor(player);
      const place: PlayerPlace = slot?.place ?? "hidden";
      if (player.surface === "overlay") {
        if (this.parking && element.parentElement !== this.parking) moveInto(this.parking, element);
        if (slot) overlays = true;
        else this.hideOverlay(element);
      } else if (slot) {
        moveInto(slot.element, element);
        element.removeAttribute("style");
      } else if (this.parking) {
        moveInto(this.parking, element);
      }
      element.dataset.place = place;
      if (this.places.get(id) !== place) {
        this.places.set(id, place);
        moved = true;
        try {
          player.onPlaceChanged(place);
        } catch (error) {
          console.error(`gondol: player "${id}" failed to change place`, error);
        }
      }
    }
    if (overlays) this.followOverlays();
    if (moved) {
      this.snapshot = { ...this.snapshot, version: this.snapshot.version + 1 };
      // Tell listeners after the current work (arrange can run inside a render's commit).
      queueMicrotask(() => {
        for (const listener of [...this.listeners]) listener();
      });
    }
  }

  private hideOverlay(element: HTMLElement) {
    Object.assign(element.style, { position: "fixed", left: "0px", top: "0px", width: "320px", height: "180px", visibility: "hidden", pointerEvents: "none", zIndex: "0" });
  }

  /** Lays overlay players over their places, each frame while any has one (scrolling, animations). */
  private followOverlays() {
    if (this.frame || typeof requestAnimationFrame === "undefined") return;
    const step = () => {
      this.frame = 0;
      let any = false;
      for (const [id, element] of this.elements) {
        const player = this.players.get(id);
        if (!player || player.surface !== "overlay") continue;
        const slot = this.slotFor(player);
        if (!slot) {
          this.hideOverlay(element);
          continue;
        }
        any = true;
        const r = slot.element.getBoundingClientRect();
        const z = Number(getComputedStyle(slot.element).getPropertyValue("--player-surface-z")) || 15;
        // Clipped to the scrolling area the slot is in, so it never covers the header.
        const clip = clipInset(slot.element, r);
        Object.assign(element.style, {
          position: "fixed",
          left: `${r.left}px`,
          top: `${r.top}px`,
          width: `${r.width}px`,
          height: `${r.height}px`,
          visibility: "visible",
          pointerEvents: "auto",
          zIndex: String(z),
          clipPath: clip,
        });
      }
      if (any) this.frame = requestAnimationFrame(step);
    };
    this.frame = requestAnimationFrame(step);
  }
}

/** `inset(…)` clipping a fixed box at `rect` to its nearest scrolling ancestor of `element`. */
function clipInset(element: HTMLElement, rect: DOMRect): string {
  let parent = element.parentElement;
  while (parent && parent !== document.body) {
    const style = getComputedStyle(parent);
    if (/(auto|scroll|hidden)/.test(style.overflowY + style.overflowX)) {
      const p = parent.getBoundingClientRect();
      const top = Math.max(0, p.top - rect.top);
      const left = Math.max(0, p.left - rect.left);
      const bottom = Math.max(0, rect.bottom - p.bottom);
      const right = Math.max(0, rect.right - p.right);
      return top || left || bottom || right ? `inset(${top}px ${right}px ${bottom}px ${left}px)` : "none";
    }
    parent = parent.parentElement;
  }
  return "none";
}

/** Gondol's player host: one per page. */
export const playerHost = new PlayerHost();
