import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { Share2, Cloud, Smartphone, Archive, ArchiveRestore, Camera, Layers, Play, Sparkles, Trash2, Video } from "lucide-react";
import { removeMedia, useLabMedia, type MediaItem } from "@/models/lab-media-store";
import { uploadGroups } from "@/models/media-groups";
import { mediaThumb, readyThumb } from "@/lib/media-thumbs";
import { shotLabel, shotTag } from "@/models/shot-kind";
import { dayKey } from "@/models/shot-moments";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { forShare, zoneOfName } from "@/lib/share-files";
import { useLab } from "@/models/lab-store";
import { archiveMedia, restoreMedia, useMediaArchive } from "@/models/media-archive";
import { cn } from "@/lib/utils";
import { OFFICES } from "@/models/professional-id";
import { setOfficeScope, useHistory, type OfficeScope } from "@/lib/use-history";
import { type HistoryEntry, type HistorySource } from "@/models/intervention-history";

/** When the intervention was made, on this device's clock: "09:12". */
const time = (e: HistoryEntry) => new Date(e.at).toLocaleTimeString("it-IT", { hour: "2-digit", minute: "2-digit" });

export type Shot = MediaItem & { flow: "piazza" | "vigneto"; at: number | null };

/**
 * A photo, or a video's first frame, as a light thumbnail (lib/media-thumbs: made once, small, kept for the session),
 * started only when it comes near the screen; a turning ring while it is made, then it fades in. A thumbnail already
 * made shows at once.
 */
export function ShotMedia({ s }: { s: Shot }) {
  const key = `${s.flow}-${s.id}`;
  const known = readyThumb(key);
  const [src, setSrc] = useState<string | null | undefined>(known);
  const [ready, setReady] = useState(false);
  const box = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (src !== undefined) return;
    const el = box.current;
    if (!el) return;
    let live = true;
    const io = new IntersectionObserver((seen) => {
      if (!seen.some((e) => e.isIntersecting)) return;
      io.disconnect();
      void mediaThumb(key, s.url, s.kind).then((out) => { if (live) setSrc(out); });
    }, { rootMargin: "300px" });
    io.observe(el);
    return () => { live = false; io.disconnect(); };
  }, [key, s.url, s.kind, src]);
  const fade = `size-full object-cover transition-opacity duration-300 motion-reduce:transition-none ${ready ? "opacity-100" : "opacity-0"}`;
  return (
    <span ref={box} className="absolute inset-0">
      {src === undefined && (
        <span className="absolute inset-0 grid place-items-center" role="status" aria-label="Caricamento">
          <span className="size-8 animate-spin rounded-full border-[3px] border-white/15 border-t-brand-turquoise motion-reduce:animate-none" />
        </span>
      )}
      {src && <img ref={(i) => { if (i?.complete && i.naturalWidth) setReady(true); }} src={src} alt="" decoding="async"
        onLoad={() => setReady(true)} className={fade} />}
    </span>
  );
}

/** How the photos are piled on the Cronologia: one pile per day, or one per simulation group (Gruppo n). */
export type PileView = "giorno" | "gruppo";

/** The label of a small tile as its icon only, in a round dark badge. */
export function KindDot({ s }: { s: Shot }) {
  const t = shotTag(s);
  const Icon = t === "multiplo" ? Layers : t === "ai" || t === "ar" ? Sparkles : t === "video" ? Video : Camera;
  return (
    <span className="absolute left-1 top-1 z-[1] inline-flex h-5 items-center gap-0.5 rounded-full bg-black/65 px-1.5 text-[10px] font-semibold text-white ring-1 ring-white/25" aria-label={shotLabel(s)}>
      <Icon className="size-3" aria-hidden="true" />{t === "ar" ? "AR" : t === "ai" ? "AI" : null}
    </span>
  );
}

/**
 * How many piles a row holds, from the grid's own width: 2 on phones, 3 from about 576 px, 4 from 704 px (as the old
 * viewport breakpoints gave), then 5 and 6 on wide tablets and desktops — measured on the grid, so in the dashboard's
 * narrower right column the piles stay readable.
 */
export function pileColumns(width: number) {
  return width >= 1100 ? 6 : width >= 900 ? 5 : width >= 704 ? 4 : width >= 576 ? 3 : 2;
}

/**
 * The simulation's group of every photo and video ("piazza-<id>" → n): the same Gruppo n as in the simulation, counted
 * on the project's whole list by upload (20 a group), so a day's photos read under the group they were loaded in.
 */
function useGroupNumbers() {
  // Numbered on the project's whole list: a group keeps its number and its files here even when they are taken out
  // of the simulation.
  const urban = useLabMedia("urban"), vineyard = useLabMedia("vineyard");
  return useMemo(() => {
    const map = new Map<string, number>();
    for (const g of uploadGroups(urban)) for (const f of g.files) map.set(`piazza-${f.id}`, g.n);
    for (const g of uploadGroups(vineyard)) for (const f of g.files) map.set(`vigneto-${f.id}`, g.n);
    return map;
  }, [urban, vineyard]);
}

/** One intervention: its time, what was set, the simulated season and hour, the place, where it is kept and "Apri". */
/**
 * Which office's piazza interventions the history shows: "Il mio ufficio", "Tutti gli uffici", then every office of the
 * list (and any other that recorded something), each with how many it has — one swipeable row, the chosen one revealed.
 */
export function OfficeScopePills({ value, office, offices }: { value: OfficeScope; office: string; offices: Record<string, number> }) {
  const total = Object.values(offices).reduce((t, n) => t + n, 0);
  const names = [...new Set([...OFFICES.filter((o) => o !== "Altro"), ...Object.keys(offices)])].filter((o) => o !== office);
  const opts: Array<{ id: OfficeScope; label: string; n: number }> = [
    { id: "mine", label: `Il mio ufficio · ${office}`, n: offices[office] ?? 0 },
    { id: "all", label: "Tutti gli uffici", n: total },
    ...names.map((name) => ({ id: `office:${name}` as OfficeScope, label: name, n: offices[name] ?? 0 })),
  ];
  const row = useRef<HTMLDivElement>(null);
  // Bring the chosen pill into view by scrolling the row only: scrollIntoView also scrolled the page down to it,
  // so the dashboard opened at its history instead of its top.
  useEffect(() => {
    const r = row.current, a = r?.querySelector<HTMLElement>("[aria-checked=true]");
    if (!r || !a) return;
    if (a.offsetLeft < r.scrollLeft) r.scrollLeft = a.offsetLeft;
    else if (a.offsetLeft + a.offsetWidth > r.scrollLeft + r.clientWidth) r.scrollLeft = a.offsetLeft + a.offsetWidth - r.clientWidth;
  }, [value]);
  return (
    <div ref={row} role="radiogroup" aria-label="Uffici" data-map-gestures="" className="relative flex touch-pan-x gap-2 overflow-x-auto pb-1 [scrollbar-width:none]">
      {opts.map((o) => (
        <button key={o.id} type="button" role="radio" aria-checked={value === o.id} onClick={() => setOfficeScope(o.id)}
          aria-label={`${o.label}: ${o.n === 1 ? "1 intervento" : `${o.n} interventi`}`}
          className={cn("inline-flex h-9 shrink-0 items-center gap-2 whitespace-nowrap rounded-full pl-4 pr-1.5 text-sm font-semibold outline-none focus-visible:ring-2 focus-visible:ring-ring", value === o.id ? "bg-foreground text-background" : "bg-foreground/[0.08] text-foreground/80")}>
          {o.label}
          {/* The count in a round badge of its own, so it stands out from the name. */}
          <span aria-hidden="true" className={cn("grid h-6 min-w-6 place-items-center rounded-full px-1.5 text-xs font-bold tabular-nums",
            value === o.id ? "bg-brand-turquoise text-black" : o.n ? "bg-brand-turquoise/20 text-brand-turquoise ring-1 ring-brand-turquoise/50" : "bg-foreground/10 text-foreground/50")}>{o.n}</span>
        </button>
      ))}
    </div>
  );
}

/** "Oggi", "Ieri", else the weekday and date ("sabato 22/11"; the year only when it is not this one). */
export function dayWord(at: number | string): string {
  const d = new Date(at), now = new Date();
  const start = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((start(now) - start(d)) / 86400000);
  if (diff === 0) return "Oggi";
  if (diff === 1) return "Ieri";
  const two = (n: number) => String(n).padStart(2, "0");
  const wd = d.toLocaleDateString("it-IT", { weekday: "long" });
  return `${wd.charAt(0).toUpperCase()}${wd.slice(1)} ${two(d.getDate())}/${two(d.getMonth() + 1)}${d.getFullYear() === now.getFullYear() ? "" : `/${d.getFullYear()}`}`;
}

/** The intervention's text without the project's name in front ("Piazza: 8 alberi…" → "8 alberi…"), as the page says the branch once. */
export const plainText = (e: HistoryEntry) => e.text.replace(/^(Piazza|Vigneto)\s*[:·]\s*/i, "");

/**
 * A day of the time line: "Oggi" / "Ieri" / the date, what it holds, a small Archivia (its interventions and its photos),
 * then its interventions and its stops of photos and videos on one line, newest first.
 */
const DAY_GROUP_MS = 24 * 3600_000;

const STORY_MS = 5000;
const CUBE_MS = 380;
/**
 * The viewer of every photo and video (the old photo-and-map page is gone): full screen like stories, the shots of
 * one day after another in the order given. A bar per shot of the day fills as it plays (5 s a photo, a video to its
 * end); a tap on the left third goes back, elsewhere on; holding pauses; a swipe sideways turns to the next or previous
 * shot as on the face of a cube (the faces follow the finger, past a quarter of the width or a flick it turns, else it
 * springs back; no animation with reduced motion); a swipe down closes, as do the dialog's ✕ and the phone's Back.
 * On top the day, hour, place and Gruppo n; at the foot the shot's label, zone and the intervention nearest to it;
 * Condividi, Archivia (Ripristina for an archived one) and Elimina (asked in place) on the right.
 */
export function StoryPlayer({ shots: given, start, onClose }: { shots: Shot[]; start: number; onClose: () => void }) {
  const [open, setOpen] = useState(false);
  const [list, setList] = useState(given);
  const [g, setG] = useState(Math.max(0, Math.min(start, given.length - 1)));
  const [progress, setProgressState] = useState(0);
  // The photo's progress also kept outside React, so a pause resumes where it stopped.
  const progressRef = useRef(0);
  const setProgress = (v: number) => { if (v === 0) progressRef.current = 0; setProgressState(v); };
  const [paused, setPaused] = useState(false);
  const [ask, setAsk] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const [rot, setRot] = useState(0);
  const [turning, setTurning] = useState(false);
  const [dropY, setDropY] = useState(0);
  const stage = useRef<HTMLDivElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const press = useRef<{ x: number; y: number; t: number; mode: "" | "x" | "y"; last: Array<[number, number]> } | null>(null);
  const lab = useLab();
  const { entries: history } = useHistory();
  const numbers = useGroupNumbers();
  const archived = useMediaArchive();
  const reduce = typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  useEffect(() => { setOpen(true); }, []);
  const s = list[g];
  // The day of the shot: the run of shots of the same calendar day around it.
  const dayRange = useMemo(() => {
    if (!s) return [0, 0] as const;
    const k = s.at != null ? dayKey(s.at) : "";
    let a = g, b = g;
    while (a > 0 && (list[a - 1]!.at != null ? dayKey(list[a - 1]!.at!) : "") === k) a--;
    while (b < list.length - 1 && (list[b + 1]!.at != null ? dayKey(list[b + 1]!.at!) : "") === k) b++;
    return [a, b] as const;
  }, [list, g, s]);
  const close = () => { setOpen(false); setTimeout(onClose, 200); };
  /** To another shot: within the day at once, to another day (or by a swipe) turning the cube. */
  const goTo = (n: number, cube: boolean) => {
    if (n < 0) { setProgress(0); return; }
    if (n >= list.length) { close(); return; }
    if (!cube || reduce) { setG(n); setProgress(0); setRot(0); return; }
    const dir = n > g ? 1 : -1;
    setTurning(true); setRot(-dir * 90);
    window.setTimeout(() => { setTurning(false); setRot(0); setG(n); setProgress(0); }, CUBE_MS);
  };
  const next = () => goTo(g + 1, g + 1 > dayRange[1]);
  const prev = () => goTo(g - 1, g - 1 < dayRange[0]);
  const hold = paused || ask || !open || turning || rot !== 0;
  useEffect(() => {
    if (!s || s.kind === "video" || hold) return;
    let raf = 0, last = performance.now(), p = progressRef.current;
    const tick = (now: number) => {
      p += (now - last) / STORY_MS; last = now;
      if (p >= 1) { progressRef.current = 0; setProgressState(1); next(); return; }
      progressRef.current = p; setProgressState(p);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [s, hold]);
  useEffect(() => { const v = video.current; if (!v) return; if (hold) v.pause(); else void v.play().catch(() => {}); }, [hold, s]);
  useEffect(() => { setAsk(false); setNote(""); }, [s]);
  if (!s) return null;
  const width = () => stage.current?.clientWidth ?? window.innerWidth;
  const flowKey = s.flow === "piazza" ? "urban" : "vineyard";
  const placeName = lab[flowKey].location.label.split(/[,·]/)[0]!.trim();
  const n = numbers.get(`${s.flow}-${s.id}`);
  const zone = zoneOfName(s.name);
  const t = s.at ? new Date(s.at).toLocaleTimeString("it-IT", { hour: "2-digit", minute: "2-digit" }) : "";
  const dayLabel = s.at ? dayWord(s.at) : "Data non registrata";
  const isArchived = !!archived[`${s.flow}-${s.id}`];
  // The intervention of that project nearest the shot within three hours.
  const near = s.at ? history.filter((e) => e.flow === s.flow).map((e) => ({ e, d: Date.parse(e.at) - s.at! })).filter((x) => Math.abs(x.d) < 3 * 3600_000).sort((a, b) => Math.abs(a.d) - Math.abs(b.d))[0] : undefined;
  const nearText = near ? `${near.d <= 0 ? "Dopo" : "Prima del"}l’intervento delle ${time(near.e)}: ${plainText(near.e)}` : "";

  const onDown = (e: React.PointerEvent) => {
    if (turning) return;
    press.current = { x: e.clientX, y: e.clientY, t: performance.now(), mode: "", last: [[performance.now(), e.clientX]] };
    setPaused(true);
    (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
  };
  const onMove = (e: React.PointerEvent) => {
    const p = press.current; if (!p) return;
    const dx = e.clientX - p.x, dy = e.clientY - p.y;
    if (!p.mode && Math.hypot(dx, dy) > 10) p.mode = Math.abs(dx) > Math.abs(dy) ? "x" : dy > 0 ? "y" : "";
    p.last.push([performance.now(), e.clientX]); if (p.last.length > 6) p.last.shift();
    if (p.mode === "x") {
      let r = (dx / width()) * 90;
      // Nothing beyond the ends: the cube only gives a little.
      if ((r < 0 && g >= list.length - 1) || (r > 0 && g <= 0)) r *= 0.25;
      setRot(Math.max(-90, Math.min(90, r)));
    } else if (p.mode === "y") setDropY(Math.max(0, dy));
  };
  const onUp = (e: React.PointerEvent) => {
    const p = press.current; press.current = null; setPaused(false);
    if (!p) return;
    if (p.mode === "y") { if (dropY > 90) close(); setDropY(0); return; }
    if (p.mode === "x") {
      const dx = e.clientX - p.x, [t0, x0] = p.last[0]!;
      const v = (e.clientX - x0) / Math.max(1, performance.now() - t0);
      const dir = dx < 0 ? 1 : -1;
      const target = g + dir;
      if ((Math.abs(dx) > width() * 0.25 || Math.abs(v) > 0.5) && target >= 0 && target < list.length) {
        if (reduce) { setRot(0); setG(target); setProgress(0); return; }
        setTurning(true); setRot(-dir * 90);
        window.setTimeout(() => { setTurning(false); setRot(0); setG(target); setProgress(0); }, CUBE_MS);
      } else { setTurning(true); setRot(0); window.setTimeout(() => setTurning(false), CUBE_MS); }
      return;
    }
    if (performance.now() - p.t > 350) return;
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    if (e.clientX - r.left < r.width / 3) prev(); else next();
  };
  const share = async () => {
    try {
      const blob = await (await fetch(s.url)).blob();
      const file = forShare(s.name, blob);
      if (file && typeof navigator.share === "function") { try { await navigator.share({ files: [file], title: s.name }); } catch (err) { if ((err as Error)?.name !== "AbortError") setNote("Il telefono non ha aperto la condivisione: tocca di nuovo."); } return; }
      const url = URL.createObjectURL(blob); const a = document.createElement("a"); a.href = url; a.download = file?.name ?? s.name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 60000);
      setNote(file ? "Qui la condivisione non c’è: salvato in Download." : "Il telefono non condivide questo tipo di file: salvato in Download.");
    } catch { setNote("File non raggiungibile: controlla la connessione."); }
  };
  const drop = (gone: Shot) => {
    const left = list.filter((x) => x !== gone);
    if (!left.length) { close(); return; }
    setList(left); setG((k) => Math.min(k, left.length - 1)); setProgress(0);
  };
  const shelve = () => {
    const key = `${s.flow}-${s.id}`;
    if (isArchived) { restoreMedia([key]); toast.success(s.kind === "video" ? "Video di nuovo in Foto e video" : "Foto di nuovo in Foto e video"); }
    else { archiveMedia([key]); toast.success(s.kind === "video" ? "Video in Archivio" : "Foto in Archivio"); }
    drop(s);
  };
  const del = async () => {
    setBusy(true);
    try { await removeMedia(flowKey, [s]); toast.success(s.kind === "video" ? "Video eliminato" : "Foto eliminata"); drop(s); }
    catch { setNote("Eliminazione non riuscita: controlla la connessione e riprova."); }
    finally { setBusy(false); setAsk(false); }
  };
  const media = (x: Shot, live: boolean) => x.kind === "video"
    ? (live ? <video key={x.id} ref={video} src={x.url} playsInline autoPlay className="max-h-full max-w-full" onTimeUpdate={(ev) => { const v = ev.currentTarget; if (v.duration) setProgressState(v.currentTime / v.duration); }} onEnded={next} />
      : readyThumb(`${x.flow}-${x.id}`) ? <img src={readyThumb(`${x.flow}-${x.id}`)!} alt="" className="max-h-full max-w-full object-contain" /> : <span className="grid size-full place-items-center"><Play className="size-10 text-white/70" aria-hidden="true" /></span>)
    : <img key={x.id} src={x.url} alt={live ? `Foto ${g - dayRange[0] + 1} di ${dayRange[1] - dayRange[0] + 1}` : ""} draggable={false} className="max-h-full max-w-full object-contain" />;
  // The cube: the shot in front and its neighbours on the side faces, turned with the finger.
  const half = "calc(var(--story-w, 100vw) / 2)";
  const face = (k: -1 | 0 | 1) => {
    const x = list[g + k];
    if (!x) return null;
    return (
      <div key={`${k}-${x.flow}-${x.id}`} className="absolute inset-0 flex items-center justify-center overflow-hidden bg-black [backface-visibility:hidden]"
        style={{ transform: `rotateY(${k * 90}deg) translateZ(${half})` }}>
        {readyThumb(`${x.flow}-${x.id}`) && <img src={readyThumb(`${x.flow}-${x.id}`)!} alt="" aria-hidden="true" className="absolute inset-0 size-full scale-125 object-cover opacity-50 blur-2xl" />}
        <div className="relative flex size-full items-center justify-center">{media(x, k === 0)}</div>
        {k !== 0 && <span aria-hidden="true" className="absolute inset-0 bg-black" style={{ opacity: Math.max(0, 0.55 - Math.abs(rot) / 160) }} />}
      </div>
    );
  };
  const side = "grid size-11 place-items-center rounded-full bg-black/45 ring-1 ring-white/25 backdrop-blur-sm outline-none focus-visible:ring-2 focus-visible:ring-white";
  const dayShots = list.slice(dayRange[0], dayRange[1] + 1);
  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) close(); }}>
      <DialogContent overlayClassName="bg-black" className="!left-0 !top-0 h-[100dvh] w-full max-w-none !translate-x-0 !translate-y-0 overflow-hidden rounded-none border-0 bg-black p-0 text-white sm:max-h-none sm:rounded-none">
        <DialogTitle className="sr-only">{dayLabel}: {s.kind === "video" ? "video" : "foto"} {g - dayRange[0] + 1} di {dayShots.length}</DialogTitle>
        <DialogDescription className="sr-only">{placeName}{t ? `, ore ${t}` : ""}. Scorri di lato per passare alla foto successiva o precedente.</DialogDescription>
        <div ref={stage} className="absolute inset-0 transition-transform duration-150 motion-reduce:transition-none"
          style={{ transform: dropY ? `translateY(${dropY}px) scale(${1 - Math.min(dropY, 300) / 1500})` : undefined, ["--story-w" as string]: `${stage.current?.clientWidth ?? 0}px`, perspective: "1100px" }}>
          <div className="absolute inset-0 touch-none select-none" onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp}
            onPointerCancel={() => { press.current = null; setPaused(false); setDropY(0); setRot(0); }}>
            <div className="absolute inset-0 [transform-style:preserve-3d]"
              style={{ transform: `translateZ(calc(${half} * -1)) rotateY(${rot}deg)`, transition: turning ? `transform ${CUBE_MS}ms cubic-bezier(0.22, 1, 0.36, 1)` : "none" }}>
              {face(-1)}{face(0)}{face(1)}
            </div>
          </div>
          <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 top-0 h-36 bg-gradient-to-b from-black/70 to-transparent" />
          <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 bottom-0 h-72 bg-gradient-to-t from-black/85 to-transparent" />
          <div className="pointer-events-none absolute left-3 right-16 top-[calc(0.75rem+env(safe-area-inset-top))] flex gap-1" aria-hidden="true">
            {dayShots.map((x, k) => (
              <span key={x.id} className="h-[3px] flex-1 overflow-hidden rounded-full bg-white/30"><span className="block h-full rounded-full bg-white" style={{ width: `${k + dayRange[0] < g ? 100 : k + dayRange[0] > g ? 0 : progress * 100}%` }} /></span>
            ))}
          </div>
          <div className="pointer-events-none absolute left-3 right-16 top-[calc(1.6rem+env(safe-area-inset-top))] flex items-center gap-2.5">
            <span className={cn("grid size-9 shrink-0 place-items-center rounded-full text-sm font-extrabold text-black", s.flow === "piazza" ? "bg-brand-turquoise" : "bg-lime-400")} aria-hidden="true">{s.flow === "piazza" ? "P" : "V"}</span>
            <span className="min-w-0 flex-1 leading-tight">
              <span className="block text-[15px] font-semibold">{dayLabel}{t ? ` · ${t}` : ""}</span>
              <span className="block truncate text-xs text-white/80">{[placeName, n ? `Gruppo ${n}` : ""].filter(Boolean).join(" · ")}</span>
            </span>
            <span className="shrink-0 rounded-full bg-black/40 px-2.5 py-1 text-xs tabular-nums">{g + 1} / {list.length}</span>
          </div>
          <div className="absolute bottom-[calc(2rem+env(safe-area-inset-bottom))] right-3 flex flex-col items-center gap-3 text-[11px]">
            <button type="button" onClick={() => void share()} className={side} aria-label="Condividi"><Share2 className="size-5" aria-hidden="true" /></button><span className="-mt-2">Condividi</span>
            <button type="button" onClick={shelve} className={side} aria-label={isArchived ? "Ripristina" : "Archivia"}>{isArchived ? <ArchiveRestore className="size-5" aria-hidden="true" /> : <Archive className="size-5" aria-hidden="true" />}</button><span className="-mt-2">{isArchived ? "Ripristina" : "Archivia"}</span>
            <button type="button" onClick={() => setAsk(true)} className={side} aria-label="Elimina"><Trash2 className="size-5 text-red-300" aria-hidden="true" /></button><span className="-mt-2">Elimina</span>
          </div>
          <div className="pointer-events-none absolute bottom-[calc(2rem+env(safe-area-inset-bottom))] left-4 right-20">
            <div className="flex flex-wrap gap-1.5">
              <span className="rounded-full bg-black/55 px-2.5 py-1 text-[11px] font-bold ring-1 ring-white/25">{shotLabel(s)}</span>
              {zone && <span className="rounded-full bg-black/55 px-2.5 py-1 text-[11px] font-bold ring-1 ring-white/25">{zone}</span>}
            </div>
            {nearText && <p className="mt-2 text-[14px] leading-snug">{nearText}</p>}
            {note && <p role="status" className="mt-2 text-[13px] text-brand-turquoise">{note}</p>}
          </div>
          {ask && (
            <div role="alertdialog" aria-label="Conferma eliminazione" className="absolute inset-x-4 bottom-[calc(2.5rem+env(safe-area-inset-bottom))] rounded-2xl bg-zinc-900/95 p-4 text-center ring-1 ring-white/15">
              <p className="text-[15px] font-medium">Eliminare {s.kind === "video" ? "questo video" : "questa foto"}? Non si può recuperare.</p>
              <div className="mt-3 flex gap-2">
                <button type="button" onClick={() => setAsk(false)} disabled={busy} className="h-11 flex-1 rounded-full bg-white/10 text-sm font-semibold outline-none focus-visible:ring-2 focus-visible:ring-white">Annulla</button>
                <button type="button" onClick={() => void del()} disabled={busy} className="h-11 flex-1 rounded-full bg-destructive text-sm font-semibold text-white outline-none focus-visible:ring-2 focus-visible:ring-white disabled:opacity-60">{busy ? "Elimino…" : "Elimina"}</button>
              </div>
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

/** Recorded signed in (kept in the account) or without signing in (kept on this device). */
export function SourceChip({ source }: { source: HistorySource }) {
  const account = source === "account";
  const Icon = account ? Cloud : Smartphone;
  return (
    <span className={`mt-1.5 inline-flex h-6 items-center gap-1 rounded-full px-2 text-[11px] font-semibold ${account ? "bg-brand-turquoise/15 text-brand-turquoise" : "bg-foreground/[0.08] text-muted-foreground"}`}>
      <Icon className="size-3.5" aria-hidden="true" />{account ? "Con accesso · account" : "Senza accesso · dispositivo"}
    </span>
  );
}

/** On Benvenuto: the latest interventions and photos only; the Cronologia page shows them all. */
const COMPACT_DAYS = 5, COMPACT_SHOTS = 12;
