import { useRef } from "react";

/**
 * The grip at the top of a bottom sheet (phones): dragged down, the sheet follows the finger and, let go far enough
 * (over 80 px, or a quick flick), it closes; otherwise it springs back. The touch area is wider and taller than the bar.
 */
export function SheetGrip({ onClose }: { onClose: () => void }) {
  const drag = useRef<{ y: number; t: number; sheet: HTMLElement } | null>(null);
  const moveTo = (sheet: HTMLElement, dy: number, animate: boolean) => {
    sheet.style.transition = animate ? "transform 200ms cubic-bezier(0.2, 0.8, 0.2, 1)" : "none";
    sheet.style.transform = dy ? `translateY(${dy}px)` : "";
  };
  return (
    <div aria-hidden="true" className="-mt-3 -mb-1 flex h-8 w-full cursor-grab touch-none items-center justify-center active:cursor-grabbing sm:hidden"
      onPointerDown={(e) => {
        const sheet = (e.currentTarget as HTMLElement).closest<HTMLElement>('[role="dialog"]');
        if (!sheet) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        drag.current = { y: e.clientY, t: performance.now(), sheet };
      }}
      onPointerMove={(e) => { const d = drag.current; if (d) moveTo(d.sheet, Math.max(0, e.clientY - d.y), false); }}
      onPointerUp={(e) => {
        const d = drag.current; drag.current = null;
        if (!d) return;
        const dy = Math.max(0, e.clientY - d.y), speed = dy / Math.max(1, performance.now() - d.t);
        if (dy > 80 || (dy > 24 && speed > 0.6)) { moveTo(d.sheet, d.sheet.offsetHeight, true); window.setTimeout(() => { onClose(); d.sheet.style.transform = ""; d.sheet.style.transition = ""; }, 180); }
        else moveTo(d.sheet, 0, true);
      }}
      onPointerCancel={() => { const d = drag.current; drag.current = null; if (d) moveTo(d.sheet, 0, true); }}>
      <span className="h-1.5 w-10 rounded-full bg-foreground/20" />
    </div>
  );
}
