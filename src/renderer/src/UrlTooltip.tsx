import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

type TooltipState = {
  anchor: HTMLElement;
  text: string;
  pointerX?: number;
  pointerY?: number;
};

const SHOW_DELAY_MS = 200;
const GAP = 8;
const VIEWPORT_PADDING = 8;

let current: TooltipState | null = null;
let pending: TooltipState | null = null;
let timer: number | undefined;
const listeners = new Set<(state: TooltipState | null) => void>();

function emit(next: TooltipState | null) {
  current = next;
  for (const listener of listeners) listener(next);
}

function startPendingTimer(next: TooltipState) {
  window.clearTimeout(timer);
  pending = next;
  timer = window.setTimeout(() => {
    timer = undefined;
    const target = pending;
    pending = null;
    if (target?.anchor.isConnected && target.anchor.matches(":hover")) emit(target);
  }, SHOW_DELAY_MS);
}

export function isUrlTooltipTracking(anchor: HTMLElement) {
  return current?.anchor === anchor || pending?.anchor === anchor;
}

export function scheduleUrlTooltip(
  anchor: HTMLElement,
  text: string,
  options?: { immediate?: boolean; pointerX?: number; pointerY?: number },
) {
  window.clearTimeout(timer);
  timer = undefined;
  pending = null;
  const next: TooltipState = {
    anchor,
    text,
    pointerX: options?.pointerX,
    pointerY: options?.pointerY,
  };
  if (options?.immediate) {
    emit(next);
    return;
  }
  startPendingTimer(next);
}

export function hideUrlTooltip(anchor?: HTMLElement) {
  if (!anchor || pending?.anchor === anchor) {
    window.clearTimeout(timer);
    timer = undefined;
    pending = null;
  }
  if (!anchor || current?.anchor === anchor) {
    if (current) emit(null);
  }
}

function dismissOnScroll() {
  if (current) emit(null);
  if (pending) {
    if (pending.anchor.isConnected && pending.anchor.matches(":hover")) {
      startPendingTimer(pending);
    } else {
      window.clearTimeout(timer);
      timer = undefined;
      pending = null;
    }
  }
}

function pickAnchorRect(anchor: HTMLElement, pointerX?: number, pointerY?: number): DOMRect {
  const rects = Array.from(anchor.getClientRects()).filter((r) => r.width > 0 || r.height > 0);
  if (!rects.length) return anchor.getBoundingClientRect();
  if (pointerX === undefined || pointerY === undefined) return rects[0];
  let best = rects[0];
  let bestDist = Number.POSITIVE_INFINITY;
  for (const r of rects) {
    const dx = pointerX < r.left ? r.left - pointerX : pointerX > r.right ? pointerX - r.right : 0;
    const dy = pointerY < r.top ? r.top - pointerY : pointerY > r.bottom ? pointerY - r.bottom : 0;
    const dist = dx * dx + dy * dy;
    if (dist < bestDist) {
      bestDist = dist;
      best = r;
    }
  }
  return best;
}

export function UrlTooltipHost() {
  const [state, setState] = useState<TooltipState | null>(() => current);
  const tipRef = useRef<HTMLDivElement>(null);
  const [coords, setCoords] = useState<{ left: number; top: number; ready: boolean }>({
    left: 0,
    top: 0,
    ready: false,
  });

  useEffect(() => {
    listeners.add(setState);
    const dismiss = () => hideUrlTooltip();
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && (current || pending)) {
        e.stopPropagation();
        hideUrlTooltip();
      }
    };
    window.addEventListener("scroll", dismissOnScroll, true);
    window.addEventListener("wheel", dismissOnScroll, { passive: true });
    window.addEventListener("pointerdown", dismiss, true);
    window.addEventListener("blur", dismiss);
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      listeners.delete(setState);
      window.removeEventListener("scroll", dismissOnScroll, true);
      window.removeEventListener("wheel", dismissOnScroll);
      window.removeEventListener("pointerdown", dismiss, true);
      window.removeEventListener("blur", dismiss);
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, []);

  useLayoutEffect(() => {
    if (!state?.anchor.isConnected) {
      setCoords({ left: 0, top: 0, ready: false });
      return;
    }
    const tip = tipRef.current;
    if (!tip) return;
    const anchorRect = pickAnchorRect(state.anchor, state.pointerX, state.pointerY);
    const tipRect = tip.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;

    let left = anchorRect.left + anchorRect.width / 2 - tipRect.width / 2;
    left = Math.max(VIEWPORT_PADDING, Math.min(vw - tipRect.width - VIEWPORT_PADDING, left));

    const aboveTop = anchorRect.top - tipRect.height - GAP;
    const belowTop = anchorRect.bottom + GAP;
    const fitsAbove = aboveTop >= VIEWPORT_PADDING;
    const fitsBelow = belowTop + tipRect.height <= vh - VIEWPORT_PADDING;

    let top: number;
    if (fitsAbove) {
      top = aboveTop;
    } else if (fitsBelow) {
      top = belowTop;
    } else {
      const spaceAbove = anchorRect.top - VIEWPORT_PADDING;
      const spaceBelow = vh - VIEWPORT_PADDING - anchorRect.bottom;
      top = spaceBelow > spaceAbove ? belowTop : aboveTop;
      top = Math.max(VIEWPORT_PADDING, Math.min(vh - tipRect.height - VIEWPORT_PADDING, top));
    }

    setCoords({ left, top, ready: true });
  }, [state]);

  if (!state) return null;
  return createPortal(
    <div
      ref={tipRef}
      role="tooltip"
      className="urlTooltip"
      style={{
        left: coords.left,
        top: coords.top,
        opacity: coords.ready ? 1 : 0,
      }}
    >
      {state.text}
    </div>,
    document.body,
  );
}
