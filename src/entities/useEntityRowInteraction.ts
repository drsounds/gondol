import { useEffect, useRef, type MouseEvent, type PointerEvent } from "react";

export function useEntityRowInteraction(play?: () => boolean | Promise<boolean>, onOpen?: () => void, playOnDoubleClick = true) {
  const clickTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pointerType = useRef<string | null>(null);
  useEffect(
    () => () => {
      if (clickTimer.current) clearTimeout(clickTimer.current);
    },
    [],
  );
  const playOrOpen = () => {
    if (!play) {
      onOpen?.();
      return;
    }
    try {
      void Promise.resolve(play()).then((played) => {
        if (!played) onOpen?.();
      }).catch(() => onOpen?.());
    } catch {
      onOpen?.();
    }
  };
  const onMainClick = (event: MouseEvent<HTMLButtonElement>) => {
    if (!play || event.detail === 0) {
      onOpen?.();
      return;
    }
    if (pointerType.current === "touch" || (typeof window !== "undefined" && window.matchMedia?.("(hover: none) and (pointer: coarse)").matches)) {
      playOrOpen();
      return;
    }
    if (!playOnDoubleClick) {
      onOpen?.();
      return;
    }
    if (clickTimer.current) clearTimeout(clickTimer.current);
    clickTimer.current = setTimeout(() => {
      clickTimer.current = null;
      onOpen?.();
    }, 400);
  };
  const onMainDoubleClick = (event: MouseEvent<HTMLButtonElement>) => {
    if (!play || !playOnDoubleClick) return;
    event.preventDefault();
    if (clickTimer.current) clearTimeout(clickTimer.current);
    clickTimer.current = null;
    playOrOpen();
  };
  return {
    onPointerDown: (event: PointerEvent<HTMLButtonElement>) => { pointerType.current = event.pointerType; },
    onClick: onMainClick,
    onDoubleClick: onMainDoubleClick,
  };
}
