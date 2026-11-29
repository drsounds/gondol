import { useEffect, useRef, useSyncExternalStore } from "react";
import { useServices } from "../services/ConceptsHost";
import { playback } from "./coordinator";
import { mediaAspect, type MediaService, type PlayerSurface } from "./types";

/**
 * Service surfaces: where services' players (a YouTube player, a remote service's whole page) live.
 *
 * Each service's surface is mounted once, into an element of its own, inside the music player's
 * component (`ServiceSurfaces`); only the active service's shows. The player host (./playerHost.ts)
 * lays that component over its place (the desktop menu's dock, Now playing's stage) as an `overlay`
 * player, never moving it in the DOM, since moving an iframe reloads it and stops the music.
 */

/** Whether the active service has a player to show. */
export function useActiveSurface(): { service: MediaService | null; surface: PlayerSurface | null } {
  const snapshot = useSyncExternalStore(playback.subscribe, playback.getSnapshot, playback.getSnapshot);
  const services = useServices(mediaAspect);
  const service = services.find((s) => s.id === snapshot.activeServiceId) ?? null;
  return { service, surface: service?.getPlayerSurface?.() ?? null };
}

/** Every media service's surface, mounted for the service's life; the active one is visible. */
export function ServiceSurfaces() {
  const services = useServices(mediaAspect).filter((s) => typeof s.getPlayerSurface === "function");
  const activeId = useSyncExternalStore(
    playback.subscribe,
    () => playback.getSnapshot().activeServiceId,
    () => null,
  );
  return (
    <div className="service-surfaces">
      {services.map((service) => (
        <SurfaceHost key={service.id} service={service} active={service.id === activeId} />
      ))}
    </div>
  );
}

function SurfaceHost({ service, active }: { service: MediaService; active: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const element = ref.current;
    const surface = service.getPlayerSurface?.();
    if (!element || !surface) return;
    return surface.mount(element);
  }, [service]);
  return <div ref={ref} className="service-surface" data-service={service.id} data-active={active || undefined} />;
}
