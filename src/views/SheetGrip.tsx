import { useEffect, useRef } from "react";

/**
 * The grip bar at the top of a bottom sheet (phones), as it always looked; the sheet closes with a swipe down (asked:
 * no new handle, just the swipe). A downward swipe that starts while the sheet is scrolled to its top moves the whole
 * sheet with the finger, both ways; let go far enough (a quarter of the sheet, at most 120 px, or a quick flick down) it
 * leaves at the finger's speed, otherwise it springs back. A swipe
 * up, sideways, or inside a sheet scrolled down scrolls as before.
 */
export function SheetGrip({ onClose, always = false, light = false, className = "", off = false }: {
  onClose: () => void;
  /** Bottom on every screen (the camera's sheets), not only on phones (the app's dialogs, centred from 640 px). */
  always?: boolean;
  /** The bar on a dark sheet (the camera's). */
  light?: boolean;
  className?: string;
  /** No swipe (e.g. the AR sheet turned with the phone held sideways). */
  off?: boolean;
}) {
  const bar = useRef<HTMLSpanElement>(null);
  const close = useRef(onClose); close.current = onClose;
  useEffect(() => {
    // The sheet itself: marked with data-sheet where the dialog is a full-screen layer, else the dialog.
    const sheet = bar.current?.closest<HTMLElement>("[data-sheet]") ?? bar.current?.closest<HTMLElement>('[role="dialog"]');
    if (off || !sheet || (!always && !window.matchMedia("(max-width: 639.98px)").matches)) return;
    let start: { x: number; y: number; t: number } | null = null, pulling = false, frame = 0, want = 0;
    // The last few positions of the finger: its direction when let go decides (brought back up, the sheet goes back up).
    let trail: Array<{ y: number; t: number }> = [];
    const moveTo = (dy: number, animate: boolean) => {
      cancelAnimationFrame(frame);
      sheet.style.transition = animate ? "transform 200ms cubic-bezier(0.2, 0.8, 0.2, 1)" : "none";
      sheet.style.transform = dy ? `translate3d(0, ${dy}px, 0)` : "";
    };
    // While the finger moves, one position per frame (moving it at every touch event made it shake on phones).
    const follow = (dy: number) => { want = dy; if (!frame) frame = requestAnimationFrame(() => { frame = 0; sheet.style.transition = "none"; sheet.style.transform = `translate3d(0, ${want}px, 0)`; }); };
    // A list inside the sheet scrolled down scrolls back first: the pull starts only with everything at its top.
    const atTop = (from: EventTarget | null) => {
      for (let el = from instanceof Element ? from : null; el && el !== sheet.parentElement; el = el.parentElement) if (el.scrollTop > 0 && el.scrollHeight > el.clientHeight) return false;
      return true;
    };
    const down = (e: TouchEvent) => { trail = []; const t = e.touches[0]; start = e.touches.length === 1 && t && atTop(e.target) ? { x: t.clientX, y: t.clientY, t: performance.now() } : null; pulling = false; };
    const move = (e: TouchEvent) => {
      const t = e.touches[0];
      if (!start || !t) return;
      const dx = t.clientX - start.x, dy = t.clientY - start.y;
      if (!pulling) {
        // Sideways or up: the sheet scrolls (or a slider moves) as usual, and this swipe is not a pull any more.
        if (dy <= 0 || Math.abs(dx) > dy) { if (Math.abs(dx) > 6 || dy < -2) start = null; return; }
        // Down from the top: a pull from its very first pixel, so the content never starts scrolling (or bouncing) under
        // the finger at the same time as the sheet moves — the two together made it flicker.
        pulling = true;
        sheet.style.willChange = "transform";
        // The opening animation (still running if the swipe comes at once) also sets the transform: stopped, or the
        // two fought under the finger.
        sheet.style.animation = "none";
      }
      if (e.cancelable) e.preventDefault();
      const now = performance.now();
      trail.push({ y: t.clientY, t: now }); trail = trail.filter((p) => now - p.t < 100);
      // Brought back above where it started: the sheet is at the top and the starting point moves up with the finger,
      // so coming down again it follows at once (asked), not only after the finger passes the old start.
      if (dy < 0) { start.y = t.clientY; follow(0); return; }
      follow(dy);
    };
    const up = (e: TouchEvent) => {
      const t = e.changedTouches[0], s = start; start = null;
      if (!pulling || !s || !t) return;
      pulling = false;
      const dy = Math.max(0, t.clientY - s.y), now = performance.now();
      // Speed and direction of the last 100 ms, not of the whole swipe: pulled down and then brought back up, it stays.
      const first = trail.find((p) => now - p.t < 100) ?? { y: t.clientY, t: now };
      const v = (t.clientY - first.y) / Math.max(1, now - first.t);
      trail = [];
      if (v > -0.15 && (dy > Math.min(120, sheet.offsetHeight * 0.25) || (dy > 24 && v > 0.5))) {
        // The rest of the way at the finger's own speed (quicker when flung), so it leaves as it was moving.
        const left = sheet.offsetHeight - dy, ms = Math.round(Math.max(140, Math.min(320, left / Math.max(v, 1.2))));
        sheet.style.transition = `transform ${ms}ms cubic-bezier(0.25, 0.8, 0.35, 1)`;
        sheet.style.transform = `translate3d(0, ${sheet.offsetHeight}px, 0)`;
        window.setTimeout(() => {
        // Already off the screen: the dialog's own closing animation (which sets its own transform) is skipped, else the
        // sheet came back up and went down a second time. It stays where it went until it is taken away.
        sheet.style.animation = "none";
        close.current();
      }, ms - 10);
      }
      // Back up with a soft spring, a little longer from further down.
      else {
        cancelAnimationFrame(frame); frame = 0;
        const ms = Math.round(Math.max(180, Math.min(320, 160 + dy * 0.6)));
        sheet.style.transition = `transform ${ms}ms cubic-bezier(0.2, 1.1, 0.35, 1)`;
        sheet.style.transform = "";
        window.setTimeout(() => { sheet.style.willChange = ""; }, ms + 20);
      }
    };
    sheet.addEventListener("touchstart", down, { passive: true });
    sheet.addEventListener("touchmove", move, { passive: false });
    sheet.addEventListener("touchend", up);
    sheet.addEventListener("touchcancel", up);
    return () => { cancelAnimationFrame(frame); sheet.removeEventListener("touchstart", down); sheet.removeEventListener("touchmove", move); sheet.removeEventListener("touchend", up); sheet.removeEventListener("touchcancel", up); };
  }, [always, off]);
  return <span ref={bar} className={className || `mx-auto -mt-1 h-1.5 w-10 shrink-0 rounded-full ${light ? "bg-white/25" : "bg-foreground/20"} ${always ? "" : "sm:hidden"}`} aria-hidden="true" />;
}
