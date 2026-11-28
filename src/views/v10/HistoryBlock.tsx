import { rememberBack } from "@/lib/back-to";
import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import { getLastSection } from "@/lib/last-section";
import { openSimTab } from "@/views/v8/console";
import { toast } from "sonner";
import { ArrowRight, Building2, CalendarDays, Check, Share2, ChevronDown, Clock3, Cloud, Smartphone, Grape, History, Archive, ArchiveRestore, Camera, FolderClosed, Layers, Play, Sparkles, Trash2, Video, Download, Images, ClipboardList } from "lucide-react";
import { currentMedia, refreshMedia, removeMedia, useLabMedia, useMediaListError, type MediaItem } from "@/models/lab-media-store";
import { mediaTime } from "@/models/media-time";
import { uploadGroups } from "@/models/media-groups";
import { mediaThumb, readyThumb } from "@/lib/media-thumbs";
import { unhide, useSimHidden } from "@/models/sim-hidden";
import { SHOT_KINDS, SHOT_TAGS, kindCountText, tagCountText, shotKind, shotLabel, shotTag, type ShotKind, type ShotTag } from "@/models/shot-kind";
import { dayKey, momentsOf, type Moment } from "@/models/shot-moments";
import { TabRow } from "@/views/v8/console";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { forShare, zoneOfName } from "@/lib/share-files";
import { useLab } from "@/models/lab-store";
import { VideoPlayer } from "@/views/v10/VideoPlayer";
import { useSignedIn } from "@/lib/use-signed-in";
import { archiveMedia, restoreMedia, useMediaArchive } from "@/models/media-archive";
import { drawnAreaFor, ZONE_LABEL, type DrawnArea, type SubArea } from "@/models/drawn-area";
import type { Ring } from "@/models/place-area";
import { ZONE_COLORS } from "@/views/v10/map-area";
import { peekStyle, useTabSwipe } from "@/lib/use-tab-swipe";
import { useProId } from "@/lib/use-pro-id";
import { SEASON_LABEL } from "@/models/season-climate";
import { DashCard, DashSection } from "@/views/v10/Dashboard";
import { cn } from "@/lib/utils";
import { OFFICES } from "@/models/professional-id";
import { clearHistory, removeHistory, reopenHistory, setOfficeScope, useHistory, useOfficeScope, type OfficeScope } from "@/lib/use-history";
import { archiveHistory, restoreHistory, useHistoryArchive } from "@/models/history-archive";
import { byOf, groupByDay, whenClock, whenOf, type HistoryEntry, type HistoryFlow, type HistorySource, type SourcedEntry } from "@/models/intervention-history";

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

function Thumb({ s, onOpen }: { s: Shot; onOpen: () => void }) {
  // Taken out of the simulation: still here, said in its caption.
  const outOfSim = !!useSimHidden()[`${s.flow}-${s.id}`];
  const when = s.at ? new Date(s.at).toLocaleDateString("it-IT", { day: "numeric", month: "short" }) : "";
  return (
    <button type="button" onClick={onOpen} aria-label={`Apri ${s.kind === "video" ? "il video" : "la foto"} ${s.flow}${when ? `, ${when}` : ""}`} className="relative block aspect-square w-full overflow-hidden rounded-2xl bg-foreground/[0.08] text-left outline-none focus-visible:ring-2 focus-visible:ring-ring">
      <ShotMedia s={s} />
      {s.kind === "video" && <span className="absolute inset-0 grid place-items-center"><Play className="size-7 text-white drop-shadow" aria-hidden="true" /></span>}
      <KindMark s={s} />
      <span className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/60 to-transparent px-2 pb-1.5 pt-5 text-xs text-white">{outOfSim ? "Fuori dalla simulazione" : `${s.flow === "piazza" ? "Piazza" : "Vigneto"}${when ? ` · ${when}` : ""}`}</span>
    </button>
  );
}

/** Photos and videos of one day, as a pile. */
type Pile = { key: string; label: string; shots: Shot[]; group?: boolean };
function pilesOf(shots: Shot[]): Pile[] {
  const out: Pile[] = [];
  for (const s of shots) {
    const d = s.at ? new Date(s.at) : null;
    const key = d ? `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}` : "senza-data";
    const label = d ? d.toLocaleDateString("it-IT", { day: "2-digit", month: "2-digit", year: "numeric" }) : "Senza data";
    const last = out[out.length - 1];
    if (last?.key === key) last.shots.push(s); else out.push({ key, label, shots: [s] });
  }
  return out;
}
/** How the photos are piled on the Cronologia: one pile per day, or one per simulation group (Gruppo n). */
export type PileView = "giorno" | "gruppo";
/**
 * One pile per group of the simulation (the same Gruppo n, 20 uploads a group), newest first: a group loaded over
 * several days stays whole here, while by day it is split among those days.
 */
function groupPilesOf(shots: Shot[], numbers: Map<string, number>): Pile[] {
  const out = new Map<string, Pile & { last: number }>();
  for (const s of shots) {
    const n = numbers.get(`${s.flow}-${s.id}`);
    const key = `g-${s.flow}-${n ?? "x"}`;
    const p = out.get(key) ?? { key, label: n ? `Gruppo ${n}` : "Senza gruppo", shots: [], group: true, last: 0 };
    p.shots.push(s);
    p.last = Math.max(p.last, s.at ?? 0);
    out.set(key, p);
  }
  const piles = [...out.values()].sort((a, b) => b.last - a.last);
  const both = new Set(shots.map((s) => s.flow)).size > 1;
  return piles.map(({ last: _last, ...p }) => (both ? { ...p, label: `${p.shots[0]!.flow === "piazza" ? "Piazza" : "Vigneto"} · ${p.label}` } : p));
}
/** The days a group's photos were taken: "31/10/2026" or "29/10 – 31/10/2026". */
function daysText(shots: Shot[]) {
  const times = shots.map((s) => s.at).filter((t): t is number => t !== null);
  if (!times.length) return "Senza data";
  const day = (t: number, year: boolean) => new Date(t).toLocaleDateString("it-IT", year ? { day: "2-digit", month: "2-digit", year: "numeric" } : { day: "2-digit", month: "2-digit" });
  const lo = Math.min(...times), hi = Math.max(...times);
  return day(lo, true) === day(hi, true) ? day(hi, true) : `${day(lo, false)} – ${day(hi, true)}`;
}
const countText = (shots: Shot[]) => kindCountText(shots);
/**
 * The two archives told apart at a glance: photos and videos (a stack of pictures, turquoise) and interventions (a
 * clipboard list, in the app's blue),, each with a small archive box on its corner.
 */
function ArchiveIcon({ kind, small = false }: { kind: "foto" | "interventi"; small?: boolean }) {
  const Icon = kind === "foto" ? Images : ClipboardList;
  // Photos in the app's turquoise, interventions in a bright violet: two far hues, so the archives read apart at a glance.
  const tone = kind === "foto" ? "bg-brand-turquoise/15 text-brand-turquoise" : "bg-violet-500/20 text-violet-600 dark:bg-violet-400/20 dark:text-violet-300";
  return (
    <span className={`relative grid shrink-0 place-items-center rounded-full ${tone} ${small ? "size-8" : "size-10"}`} aria-hidden="true">
      <Icon className={small ? "size-4" : "size-5"} />
      <span className={`absolute -bottom-0.5 -right-0.5 grid place-items-center rounded-full bg-background text-foreground ring-1 ring-foreground/15 ${small ? "size-4" : "size-[18px]"}`}>
        <Archive className={small ? "size-2.5" : "size-3"} />
      </span>
    </span>
  );
}
/** When they went into the archive: "Archiviata il 01/11/2026", or "dal 30/10 al 01/11/2026" over several days. */
const dayOf = (iso: string) => { const d = new Date(iso); return Number.isNaN(d.getTime()) ? "" : `${String(d.getDate()).padStart(2, "0")}/${String(d.getMonth() + 1).padStart(2, "0")}/${d.getFullYear()}`; };
function archivedOn(isos: Array<string | undefined>, word = "Archiviata"): string {
  const t = isos.filter((x): x is string => !!x).map((x) => Date.parse(x)).filter((x) => !Number.isNaN(x)).sort((a, b) => a - b);
  if (!t.length) return "";
  const a = dayOf(new Date(t[0]!).toISOString()), b = dayOf(new Date(t[t.length - 1]!).toISOString());
  return a === b ? `${word} il ${a}` : `${word} dal ${a.slice(0, 5)} al ${b}`;
}

/** The corner label of every photo and video — Foto, Multiplo, AI or Video — so each kind reads at a glance in the piles and the rows. */
function KindMark({ s }: { s: Shot }) {
  const k = shotKind(s);
  const Icon = k === "multiplo" ? Layers : k === "ai" ? Sparkles : k === "video" ? Video : Camera;
  return (
    <span className="absolute left-1.5 top-1.5 z-[1] inline-flex h-6 items-center gap-1 rounded-full bg-black/65 px-2 text-[11px] font-semibold text-white ring-1 ring-white/25">
      <Icon className="size-3.5" aria-hidden="true" />{shotLabel(s)}
    </span>
  );
}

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
 * The kinds as one row of pills — Tutti, then all four kinds, each with how many (an empty one dimmed) — to see one kind at a time:
 * single photos, multiple shots, AI shots or videos.
 */
function KindPills({ shots, value, onChange }: { shots: Shot[]; value: ShotKind | "tutti"; onChange: (k: ShotKind | "tutti") => void }) {
  const counts = useMemo(() => { const n: Record<ShotKind, number> = { foto: 0, multiplo: 0, ai: 0, video: 0 }; for (const s of shots) n[shotKind(s)]++; return n; }, [shots]);
  if (!shots.length) return null;
  const pill = (on: boolean) => `inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full px-3.5 text-sm font-semibold outline-none focus-visible:ring-2 focus-visible:ring-ring ${on ? "bg-foreground text-background" : "bg-foreground/[0.07] text-foreground/85"}`;
  return (
    <div role="radiogroup" aria-label="Tipo di foto e video" data-map-gestures className="-mx-1 flex touch-pan-x gap-2 overflow-x-auto px-1 pb-1 [scrollbar-width:none]">
      <button type="button" role="radio" aria-checked={value === "tutti"} onClick={() => onChange("tutti")} className={pill(value === "tutti")}>Tutti<span className="tabular-nums opacity-70">{shots.length}</span></button>
      {SHOT_KINDS.map((k) => (
        <button key={k.id} type="button" role="radio" aria-checked={value === k.id} disabled={!counts[k.id]} onClick={() => onChange(k.id)} className={`${pill(value === k.id)} disabled:opacity-40`}>
          {k.label}<span className="tabular-nums opacity-70">{counts[k.id]}</span>
        </button>
      ))}
    </div>
  );
}

const PILE_VIEW_KEY = "mdt-pile-view-v1";
/** Per gruppo | Per giorno: how the Cronologia piles its photos and videos. */
function PileViewSwitch({ value, onChange }: { value: PileView; onChange: (v: PileView) => void }) {
  const opt = (v: PileView, label: string) => (
    <button type="button" role="radio" aria-checked={value === v} onClick={() => onChange(v)}
      className={`h-8 flex-1 rounded-full px-3 text-sm font-semibold outline-none focus-visible:ring-2 focus-visible:ring-ring ${value === v ? "bg-foreground text-background" : "text-foreground/80"}`}>{label}</button>
  );
  return (
    <div role="radiogroup" aria-label="Raggruppa foto e video" className="flex w-full max-w-xs rounded-full bg-foreground/[0.07] p-1">
      {opt("gruppo", "Per gruppo")}{opt("giorno", "Per giorno")}
    </div>
  );
}

/** One picture of a pile: the photo, or the video's first frame with a play mark. */
function PileCard({ s, className, style }: { s: Shot; className?: string; style?: React.CSSProperties }) {
  return (
    <span className={`absolute inset-0 overflow-hidden rounded-2xl bg-[oklch(0.27_0.016_258)] shadow-[0_6px_18px_rgb(0_0_0/0.45)] ring-1 ring-white/10 ${className ?? ""}`} style={style}>
      <ShotMedia s={s} />
      {s.kind === "video" && <span className="absolute inset-0 grid place-items-center"><Play className="size-7 text-white drop-shadow" aria-hidden="true" /></span>}
      <KindMark s={s} />
    </span>
  );
}

/**
 * The photos and videos stacked one on the other like a pile of prints, one pile per day (the newest on top, the next
 * two peeking out turned a little), with the date and how many; a tap spreads that day's pile into its grid.
 */
function PhotoPiles({ shots, by = "giorno" }: { shots: Shot[]; by?: PileView }) {
  const numbers = useGroupNumbers();
  const piles = useMemo(() => (by === "gruppo" ? groupPilesOf(shots, numbers) : pilesOf(shots)), [shots, by, numbers]);
  const [open, setOpen] = useState<string | null>(null);
  const shown = piles.find((p) => p.key === open) ?? null;
  // The opened pile shows right under the row of the pile tapped (not under every pile, where it fell out of
  // sight with many groups), and the page brings it into view.
  const grid = useRef<HTMLDivElement>(null);
  const cols = useGridColumns(grid);
  const openAt = shown ? piles.indexOf(shown) : -1;
  const rowEnd = openAt < 0 ? -1 : Math.min(piles.length - 1, Math.floor(openAt / cols) * cols + cols - 1);
  const panel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const t = window.setTimeout(() => panel.current?.scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "nearest" }), 60);
    return () => window.clearTimeout(t);
  }, [open]);
  return (
    <div ref={grid} className="grid gap-x-4 gap-y-5" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}>
      {piles.map((p, idx) => {
          const [top, second, third] = p.shots;
          const isOpen = open === p.key;
          const tile = (
            <button key={p.key} type="button" aria-expanded={isOpen} onClick={() => setOpen(isOpen ? null : p.key)}
              aria-label={`${p.label}: ${countText(p.shots)}`}
              className="group text-left outline-none">
              <span className="relative mx-2 mt-2 block aspect-[4/3] transition-transform duration-200 group-active:scale-[0.97]">
                {isOpen && <><span className="pile-glow" aria-hidden="true" /><span className="pile-ring" aria-hidden="true" /></>}
                {third && <PileCard s={third} className="opacity-70" style={{ transform: "rotate(-8deg) translate(-10px, 6px)" }} />}
                {second && <PileCard s={second} className="opacity-85" style={{ transform: "rotate(6deg) translate(10px, 3px)" }} />}
                {top && <PileCard s={top} />}
                {p.shots.length > 1 && <span className="absolute -right-2 -top-2 grid h-7 min-w-7 place-items-center rounded-full bg-foreground px-2 text-xs font-bold tabular-nums text-background shadow">{p.shots.length}</span>}
              </span>
              <span className="mt-3 block px-1 text-sm font-semibold tabular-nums">{p.label}</span>
              {p.group && <span className="block px-1 text-xs tabular-nums text-muted-foreground">{daysText(p.shots)}</span>}
              <span className="block px-1 text-xs text-muted-foreground">{countText(p.shots)}</span>
            </button>
          );
          return (
            <Fragment key={p.key}>
              {tile}
              {idx === rowEnd && shown && (
                // Set apart from the page: a lighter slate card with a turquoise edge, and a notch pointing up at the pile it came from.
                <div ref={panel} className="pile-panel relative col-span-full scroll-mb-28 pt-2" style={{ "--notch-x": `${((openAt % cols) + 0.5) / cols * 100}%` } as React.CSSProperties}>
                  <span className="pile-notch" aria-hidden="true" />
                  <OpenPile key={shown.key} pile={shown} onClose={() => setOpen(null)} />
                </div>
              )}
            </Fragment>
          );
        })}
    </div>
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

function useGridColumns(ref: React.RefObject<HTMLDivElement | null>) {
  const [cols, setCols] = useState(2);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const update = () => setCols(pileColumns(el.clientWidth));
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref]);
  return cols;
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
type ShotGroup = { key: string; flow: Shot["flow"]; n: number | null; shots: Shot[]; day?: string };
/** A day's shots by project and group, newest group first, keeping each group's files in the day's order. */
function dayGroups(shots: Shot[], numbers: Map<string, number>): ShotGroup[] {
  const out = new Map<string, ShotGroup>();
  for (const s of shots) {
    const n = numbers.get(`${s.flow}-${s.id}`) ?? null;
    const key = `${s.flow}-${n ?? "x"}`;
    const g = out.get(key) ?? { key, flow: s.flow, n, shots: [] };
    g.shots.push(s);
    out.set(key, g);
  }
  return [...out.values()].sort((a, b) => (a.flow === b.flow ? (b.n ?? 0) - (a.n ?? 0) : a.flow === "piazza" ? -1 : 1));
}

/**
 * A day's pile spread into its grid. "Seleziona" turns the thumbnails into checkboxes (with "Tutte"), and "Elimina n"
 * asks once in place before deleting them for good — from the account when uploaded, from this device otherwise.
 */
function OpenPile({ pile, onClose, archived = false }: { pile: Pile; onClose: () => void; archived?: boolean }) {
  const [selecting, setSelecting] = useState(false);
  const [viewing, setViewing] = useState<number | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [ask, setAsk] = useState(false);
  const [busy, setBusy] = useState(false);
  const keyOf = (s: Shot) => `${s.flow}-${s.id}`;
  const numbers = useGroupNumbers();
  // A day splits into its groups; a group's own pile is a single group, shown without a header.
  // A day splits into its groups, a group into its days (gg/mm/aaaa, newest first): both ways the photos read by
  // group and by day.
  const groups = useMemo<ShotGroup[]>(() => (pile.group
    ? pilesOf(pile.shots).map((d) => ({ key: `${pile.key}-${d.key}`, flow: d.shots[0]!.flow, n: null, shots: d.shots, day: d.label }))
    : dayGroups(pile.shots, numbers)), [pile, numbers]);
  const bothFlows = new Set(groups.map((g) => g.flow)).size > 1;
  const groupTitle = (g: ShotGroup) => g.day ?? `${bothFlows ? (g.flow === "piazza" ? "Piazza · " : "Vigneto · ") : ""}${g.n ? `Gruppo ${g.n}` : "Senza gruppo"}`;
  const [folded, setFolded] = useState<Set<string>>(new Set());
  // Files taken out of their simulation can go back into it from here.
  const simHidden = useSimHidden();
  const outOfSim = pile.shots.filter((s) => simHidden[keyOf(s)]);
  const flip = (s: Shot) => setPicked((p) => { const n = new Set(p); if (n.has(keyOf(s))) n.delete(keyOf(s)); else n.add(keyOf(s)); return n; });
  const all = picked.size === pile.shots.length;
  const stop = () => { setSelecting(false); setPicked(new Set()); setAsk(false); };
  const chosen = pile.shots.filter((s) => picked.has(keyOf(s)));
  /** Into the archive (or back out of it): the whole day, or the ones chosen. */
  const shelve = (items: Shot[]) => {
    const keys = items.map(keyOf);
    if (archived) restoreMedia(keys); else archiveMedia(keys);
    const n = items.length === 1 ? "1 file" : `${items.length} file`;
    toast.success(archived ? `${n} di nuovo in Foto e video` : `${n} in Archivio · ${pile.label}`);
    if (items.length === pile.shots.length) onClose(); else stop();
  };
  const del = async () => {
    setBusy(true);
    try {
      const urban = chosen.filter((s) => s.flow === "piazza"), vine = chosen.filter((s) => s.flow === "vigneto");
      if (urban.length) await removeMedia("urban", urban);
      if (vine.length) await removeMedia("vineyard", vine);
      toast.success(chosen.length === 1 ? "File eliminato" : `${chosen.length} file eliminati`);
      if (chosen.length === pile.shots.length) onClose(); else stop();
    } catch {
      toast.error("Eliminazione non riuscita: controlla la connessione e riprova");
    } finally { setBusy(false); setAsk(false); }
  };
  return (
    <div className="pile-open space-y-3 rounded-2xl bg-foreground/[0.05] p-3">
      <div className={`flex items-center gap-x-3 px-1 ${archived ? "flex-wrap gap-y-1.5" : ""}`}>
        <h4 className={`min-w-0 flex-1 text-sm font-semibold tabular-nums ${archived ? "basis-full" : ""}`}>{pile.label}<span className="ml-2 font-medium text-muted-foreground">{selecting ? (picked.size ? `${picked.size} scelti` : "Tocca per scegliere") : countText(pile.shots)}</span></h4>
        {selecting
          ? <>
              <button type="button" onClick={() => setPicked(all ? new Set() : new Set(pile.shots.map(keyOf)))} className="text-sm font-semibold text-foreground outline-none focus-visible:underline">{all ? "Nessuna" : "Tutte"}</button>
              <button type="button" onClick={stop} className="text-sm font-semibold text-muted-foreground outline-none focus-visible:underline">Annulla</button>
            </>
          : <>
              <button type="button" onClick={() => shelve(pile.shots)} className="inline-flex items-center gap-1 text-sm font-semibold text-foreground outline-none focus-visible:underline">{archived ? <ArchiveRestore className="size-4" aria-hidden="true" /> : <Archive className="size-4" aria-hidden="true" />}{archived ? "Ripristina" : "Archivia"}</button>
              {archived && <SaveArchive compact shots={pile.shots} what={`il ${pile.label}`} zipName={`archivio-${pile.label.replace(/[^0-9a-z]+/gi, "-")}.zip`} />}
              {archived && <button type="button" onClick={() => { setPicked(new Set(pile.shots.map(keyOf))); setSelecting(true); setAsk(true); }} className="inline-flex items-center gap-1 text-sm font-semibold text-destructive outline-none focus-visible:underline"><Trash2 className="size-4" aria-hidden="true" />Elimina</button>}
              <button type="button" onClick={() => setSelecting(true)} className="text-sm font-semibold text-foreground outline-none focus-visible:underline">Seleziona</button>
              <button type="button" onClick={onClose} className="text-sm font-semibold text-muted-foreground outline-none focus-visible:underline">Chiudi</button>
            </>}
      </div>
      {/* The day's photos by the simulation's groups (Gruppo n, 20 a group), each one row that slides sideways (the card
          keeps its height however many there are; its own move, not the page's tabs). Opening deals them out of the pile. */}
      {!selecting && outOfSim.length > 0 && (
        <button type="button" onClick={() => { unhide(outOfSim.map(keyOf)); toast.success(outOfSim.length === 1 ? "1 file di nuovo nella simulazione" : `${outOfSim.length} file di nuovo nella simulazione`); }}
          className="inline-flex h-10 w-full items-center justify-center gap-2 rounded-full bg-foreground/10 text-sm font-semibold outline-none focus-visible:ring-2 focus-visible:ring-ring">
          <ArchiveRestore className="size-4" aria-hidden="true" />Rimetti nella simulazione · {outOfSim.length}
        </button>
      )}
      {groups.map((g, gi) => (
      <section key={g.key} className="pile-group" style={{ animationDelay: `${Math.min(gi, 4) * 70}ms` }} aria-label={pile.group ? `${pile.label} · ${groupTitle(g)}` : groupTitle(g)}>
      <button type="button" aria-expanded={!folded.has(g.key)} onClick={() => setFolded((p) => { const n = new Set(p); if (n.has(g.key)) n.delete(g.key); else n.add(g.key); return n; })}
        className="flex w-full items-center gap-2 px-1 py-1 text-left outline-none focus-visible:underline">
        {g.day ? <CalendarDays className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" /> : <Layers className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />}
        <span className="min-w-0 flex-1 text-sm font-semibold tabular-nums">{groupTitle(g)}<span className="ml-2 font-medium text-muted-foreground">{countText(g.shots)}</span></span>
        <ChevronDown className={`size-4 shrink-0 text-muted-foreground transition-transform duration-300 ${folded.has(g.key) ? "-rotate-90" : ""}`} aria-hidden="true" />
      </button>
      <div className="pile-fold" data-folded={folded.has(g.key) || undefined}><div className="min-h-0">
      <div className="no-scrollbar -mx-3 flex snap-x snap-mandatory gap-2 overflow-x-auto scroll-px-3 px-3 py-1 touch-pan-x" data-map-gestures="">
        {g.shots.map((s, i) => <div key={keyOf(s)} className={`w-[7.5rem] shrink-0 snap-start sm:w-36 ${gi < 3 && i < 6 ? "pile-deal" : ""}`} style={gi < 3 && i < 6 ? { animationDelay: `${gi * 70 + i * 45}ms` } : undefined}>{selecting ? (
          <button type="button" role="checkbox" aria-checked={picked.has(keyOf(s))} aria-label={`${s.kind === "video" ? "Video" : "Foto"} ${s.name}`} onClick={() => flip(s)}
            className={`relative block aspect-square w-full overflow-hidden rounded-2xl bg-foreground/[0.08] outline-none transition focus-visible:ring-2 focus-visible:ring-ring ${picked.has(keyOf(s)) ? "ring-2 ring-destructive" : "opacity-80"}`}>
            <ShotMedia s={s} />
            <span className={`absolute right-1.5 top-1.5 grid size-6 place-items-center rounded-full border-2 ${picked.has(keyOf(s)) ? "border-destructive bg-destructive text-white" : "border-white bg-black/35"}`}>{picked.has(keyOf(s)) && <Check className="size-3.5" strokeWidth={3} aria-hidden="true" />}</span>
          </button>
        ) : <Thumb s={s} onOpen={() => setViewing(pile.shots.indexOf(s))} />}</div>)}
      </div>
      </div></div>
      </section>
      ))}
      {viewing !== null && <StoryPlayer shots={pile.shots} start={viewing} onClose={() => setViewing(null)} />}
      {selecting && (ask ? (
        <div role="alertdialog" aria-label="Conferma eliminazione" className="rounded-xl bg-destructive/10 p-3">
          <p className="text-sm font-medium">{chosen.length === 1 ? "Eliminare questo file?" : `Eliminare ${chosen.length} file?`} Non si possono recuperare.</p>
          <div className="mt-3 flex gap-2">
            <button type="button" onClick={() => setAsk(false)} disabled={busy} className="h-11 flex-1 rounded-full bg-foreground/10 text-sm font-semibold outline-none focus-visible:ring-2 focus-visible:ring-ring">Annulla</button>
            <button type="button" onClick={() => void del()} disabled={busy} className="h-11 flex-1 rounded-full bg-destructive text-sm font-semibold text-white outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60">{busy ? "Elimino…" : "Elimina"}</button>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-2">
          <button type="button" onClick={() => shelve(chosen)} disabled={!picked.size}
            className="inline-flex h-11 items-center justify-center gap-2 rounded-full bg-foreground/10 text-sm font-semibold outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-40">
            {archived ? <ArchiveRestore className="size-4" aria-hidden="true" /> : <Archive className="size-4" aria-hidden="true" />}{archived ? "Ripristina" : "Archivia"}{picked.size ? ` ${picked.size}` : ""}
          </button>
          <button type="button" onClick={() => setAsk(true)} disabled={!picked.size}
            className="inline-flex h-11 items-center justify-center gap-2 rounded-full bg-destructive text-sm font-semibold text-white outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-40">
            <Trash2 className="size-4" aria-hidden="true" />Elimina{picked.size ? ` ${picked.size}` : ""}
          </button>
        </div>
      ))}
    </div>
  );
}

/**
 * The archive: the photos and videos put away, as folders named by their day (gg/mm/aaaa) under month headings, newest
 * first, with a date field to go straight to one day; a folder opens like a pile, with Ripristina instead of Archivia.
 */
function ArchiveBlock({ shots: all, keys, defaultOpen = false }: { shots: Shot[]; keys: string[]; defaultOpen?: boolean }) {
  const { signedIn } = useSignedIn();
  const marks = useMediaArchive();
  const [open, setOpen] = useState(defaultOpen);
  const [day, setDay] = useState("");
  const [shown, setShown] = useState<string | null>(null);
  // Sub-categories: one kind at a time (single photos, multiple shots, AI shots, videos), restored on their own too.
  const [kind, setKind] = useState<ShotKind | "tutti">("tutti");
  const shots = useMemo(() => (kind === "tutti" ? all : all.filter((s) => shotKind(s) === kind)), [all, kind]);
  const kindLabel = kind === "tutti" ? "" : ({ foto: "le foto", multiplo: "gli scatti multipli", ai: "quelle con l’AI", video: "i video" } as const)[kind];
  const piles = useMemo(() => pilesOf(shots), [shots]);
  const isoOf = (p: Pile) => { const s0 = p.shots[0]; if (!s0?.at) return ""; const d = new Date(s0.at); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
  const list = day ? piles.filter((p) => isoOf(p) === day) : piles;
  const months: Array<{ name: string; piles: Pile[] }> = [];
  for (const p of list) {
    const at = p.shots[0]?.at;
    const name = at ? new Date(at).toLocaleDateString("it-IT", { month: "long", year: "numeric" }) : "Senza data";
    const last = months[months.length - 1];
    if (last?.name === name) last.piles.push(p); else months.push({ name, piles: [p] });
  }
  const current = piles.find((p) => p.key === shown) ?? null;
  return (
    <div className="rounded-2xl bg-foreground/[0.04]">
      <button type="button" data-guide="archive" aria-expanded={open} onClick={() => setOpen((o) => !o)} className="flex w-full items-center gap-3 px-4 py-3.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-2xl">
        <ArchiveIcon kind="foto" />
        <span className="min-w-0 flex-1"><span className="block text-[15px] font-semibold">Archivio foto e video</span><span className="block text-xs text-muted-foreground">{all.length ? `${piles.length === 1 ? "1 giorno" : `${piles.length} giorni`} · ${countText(shots)}` : `${keys.length === 1 ? "1 file" : `${keys.length} file`} archiviati`} · {signedIn ? "nell’account" : "su questo dispositivo"}</span></span>
        <ChevronDown className={`size-5 shrink-0 text-muted-foreground transition-transform ${open ? "rotate-180" : ""}`} aria-hidden="true" />
      </button>
      {open && (
        <div className="space-y-3 px-3 pb-3">
          <KindPills shots={all} value={kind} onChange={(k) => { setKind(k); setShown(null); }} />
          <label className="flex items-center gap-2 rounded-xl bg-foreground/[0.06] px-3 py-2 text-sm">
            <CalendarDays className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
            <span className="shrink-0 text-muted-foreground">Vai al giorno</span>
            <input type="date" lang="it" aria-label="Giorno gg/mm/aaaa" value={day} onChange={(e) => { setDay(e.target.value); setShown(null); }} className="min-w-0 flex-1 bg-transparent text-right font-semibold tabular-nums outline-none [color-scheme:dark]" />
            {day && <button type="button" onClick={() => setDay("")} className="shrink-0 text-xs font-semibold text-muted-foreground">Tutti</button>}
          </label>
          {list.length === 0 && <p className="px-1 text-sm text-muted-foreground">{shots.length ? "Niente in archivio per quel giorno." : "Le foto e i video archiviati non sono ancora caricati qui: puoi comunque rimetterli tutti nelle pile."}</p>}
          {!day && kind !== "tutti" && shots.length > 0 && (
            <button type="button" onClick={() => { restoreMedia(shots.map((s) => `${s.flow}-${s.id}`)); toast.success(`Ripristinati: ${countText(shots)}`); setKind("tutti"); }}
              className="inline-flex h-10 w-full items-center justify-center gap-2 rounded-full bg-foreground/10 text-sm font-semibold outline-none focus-visible:ring-2 focus-visible:ring-ring">
              <ArchiveRestore className="size-4" aria-hidden="true" />Ripristina {kindLabel} · {shots.length}
            </button>
          )}
          {!day && kind === "tutti" && (
            <button type="button" onClick={() => { restoreMedia(keys); toast.success("Archivio ripristinato: foto e video di nuovo nelle pile"); }}
              className="inline-flex h-10 w-full items-center justify-center gap-2 rounded-full bg-foreground/10 text-sm font-semibold outline-none focus-visible:ring-2 focus-visible:ring-ring">
              <ArchiveRestore className="size-4" aria-hidden="true" />Ripristina tutto · {keys.length === 1 ? "1 file" : `${keys.length} file`}
            </button>
          )}
          {!day && shots.length > 0 && <SaveArchive shots={shots} what={kind === "tutti" ? "tutto l’archivio" : kindLabel} zipName={`archivio${kind === "tutti" ? "" : `-${kind}`}-${new Date().toISOString().slice(0, 10)}.zip`} />}
          {!day && shots.length > 0 && <DeleteArchive shots={shots} what={kind === "tutti" ? "tutto l’archivio" : kindLabel} onDone={() => { setShown(null); if (kind !== "tutti") setKind("tutti"); }} />}
          {months.map((m) => (
            <div key={m.name}>
              <p className="mb-1.5 px-1 text-xs font-semibold uppercase tracking-[0.08em] text-muted-foreground">{m.name}</p>
              <div className="overflow-hidden rounded-xl bg-foreground/[0.05]">
                {m.piles.map((p) => (
                  <Fragment key={p.key}>
                  <button type="button" aria-expanded={shown === p.key} onClick={() => setShown(shown === p.key ? null : p.key)}
                    className="flex w-full items-center gap-3 border-b border-foreground/[0.06] px-3 py-2.5 text-left outline-none last:border-0 focus-visible:bg-foreground/[0.06]">
                    <FolderClosed className="size-5 shrink-0 text-brand-turquoise" aria-hidden="true" />
                    <span className="min-w-0 flex-1"><span className="block text-[15px] font-semibold tabular-nums">{p.label}</span><span className="block text-xs tabular-nums text-muted-foreground">{archivedOn(p.shots.map((x) => marks[`${x.flow}-${x.id}`]))}</span></span>
                    <span className="text-right text-xs text-muted-foreground">{countText(p.shots)}</span>
                    <ChevronDown className={`size-4 shrink-0 text-muted-foreground transition-transform ${shown === p.key ? "rotate-180" : ""}`} aria-hidden="true" />
                  </button>
                  {/* The folder opens right under itself, not at the end of the list. */}
                  {current?.key === p.key && <div className="border-b border-foreground/[0.06] p-2 last:border-0"><OpenPile key={current.key} pile={current} archived onClose={() => setShown(null)} /></div>}
                  </Fragment>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/**
 * Photos and videos saved on the phone, in Download: one file as it is, several as one zip with a folder per day
 * (gg-mm-aaaa). Each file is fetched from where it is kept (the account or this device); onStep says how far it is.
 */
async function saveShots(shots: Shot[], zipName: string, onStep: (done: number) => void): Promise<number> {
  const save = (blob: Blob, name: string) => {
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a"); a.href = url; a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  };
  const got: Array<{ s: Shot; blob: Blob }> = [];
  let done = 0;
  for (let i = 0; i < shots.length; i += 4) {
    await Promise.all(shots.slice(i, i + 4).map(async (s) => {
      try { const r = await fetch(s.url); if (r.ok) got.push({ s, blob: await r.blob() }); } catch { /* resta fuori */ }
      onStep(++done);
    }));
  }
  if (!got.length) throw new Error("none");
  if (got.length === 1) { save(got[0]!.blob, got[0]!.s.name); return 1; }
  const { default: JSZip } = await import("jszip");
  const zip = new JSZip();
  const used = new Set<string>();
  for (const { s, blob } of got) {
    const d = s.at ? new Date(s.at) : null;
    const dir = d ? `${String(d.getDate()).padStart(2, "0")}-${String(d.getMonth() + 1).padStart(2, "0")}-${d.getFullYear()}` : "senza-data";
    let n = `${dir}/${s.name}`, k = 2;
    while (used.has(n)) n = `${dir}/${k++}-${s.name}`;
    used.add(n); zip.file(n, blob);
  }
  save(await zip.generateAsync({ type: "blob", compression: "STORE" }), zipName);
  return got.length;
}

/** "Salva sul telefono" for these archived photos and videos: a zip in Download (one file as it is), with progress. */
function SaveArchive({ shots, what, zipName, compact = false }: { shots: Shot[]; what: string; zipName: string; compact?: boolean }) {
  const [step, setStep] = useState<number | null>(null);
  const go = async () => {
    if (step !== null) return;
    setStep(0);
    try {
      const n = await saveShots(shots, zipName, setStep);
      const missed = shots.length - n;
      toast.success(n === 1 ? "File salvato in Download" : `Cartella zip salvata in Download · ${n} file`, missed ? { description: `${missed} file non raggiungibili: controlla la connessione e riprova.` } : undefined);
    } catch { toast.error("Salvataggio non riuscito: controlla la connessione e riprova"); }
    finally { setStep(null); }
  };
  const label = step !== null ? `Preparo ${step} di ${shots.length}…` : compact ? "Salva" : `Salva sul telefono ${what} · ${shots.length}`;
  return compact ? (
    <button type="button" onClick={() => void go()} disabled={step !== null} aria-label={step === null ? `Salva sul telefono ${what}` : undefined} className="inline-flex items-center gap-1 text-sm font-semibold text-foreground outline-none focus-visible:underline disabled:opacity-60"><Download className="size-4" aria-hidden="true" />{label}</button>
  ) : (
    <button type="button" onClick={() => void go()} disabled={step !== null} className="relative inline-flex h-10 w-full items-center justify-center gap-2 overflow-hidden rounded-full bg-foreground/10 text-sm font-semibold outline-none focus-visible:ring-2 focus-visible:ring-ring">
      {step !== null && <span className="absolute inset-y-0 left-0 bg-brand-turquoise/25 transition-[width]" style={{ width: `${(step / Math.max(1, shots.length)) * 100}%` }} aria-hidden="true" />}
      <span className="relative inline-flex items-center gap-2"><Download className="size-4" aria-hidden="true" />{label}</span>
    </button>
  );
}

/**
 * The archive deleted for good (all of it, or only the chosen kind), after one confirm in place: from the account's
 * storage when uploaded, from the device otherwise (removeMedia, which also drops their archive marks).
 */
function DeleteArchive({ shots, what, onDone }: { shots: Shot[]; what: string; onDone: () => void }) {
  const [ask, setAsk] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => { setAsk(false); }, [what]);
  const go = async () => {
    setBusy(true);
    try {
      const urban = shots.filter((s) => s.flow === "piazza"), vine = shots.filter((s) => s.flow === "vigneto");
      if (urban.length) await removeMedia("urban", urban);
      if (vine.length) await removeMedia("vineyard", vine);
      toast.success(`Eliminati dall’archivio: ${countText(shots)}`);
      setAsk(false);
      onDone();
    } catch (e) {
      const left = /not-deleted:(\d+)/.exec(e instanceof Error ? e.message : "")?.[1];
      toast.error(left ? `${left} file non eliminati: riprova` : "Eliminazione non riuscita: controlla la connessione e riprova");
    } finally { setBusy(false); }
  };
  return ask ? (
    <div role="alertdialog" aria-label="Eliminare l’archivio?" className="rounded-2xl bg-destructive/10 p-3.5 text-sm">
      <p className="font-semibold">Eliminare {what}?</p>
      <p className="mt-0.5 text-muted-foreground">{countText(shots)} archiviati vengono eliminati per sempre. Non si possono recuperare.</p>
      <div className="mt-3 flex gap-2">
        <button type="button" onClick={() => setAsk(false)} disabled={busy} className="h-10 flex-1 rounded-full bg-foreground/[0.08] font-semibold">Annulla</button>
        <button type="button" onClick={() => void go()} disabled={busy} className="inline-flex h-10 flex-1 items-center justify-center gap-1.5 rounded-full bg-destructive font-semibold text-white disabled:opacity-60"><Trash2 className="size-4" aria-hidden="true" />{busy ? "Elimino…" : `Elimina ${shots.length}`}</button>
      </div>
    </div>
  ) : (
    <button type="button" onClick={() => setAsk(true)} className="inline-flex h-10 w-full items-center justify-center gap-2 rounded-full bg-destructive/15 text-sm font-semibold text-destructive outline-none focus-visible:ring-2 focus-visible:ring-ring">
      <Trash2 className="size-4" aria-hidden="true" />Elimina {what} · {shots.length}
    </button>
  );
}

/**
 * Every photo and video shown (all days, or only the chosen kind or label) deleted for good in one go (asked), after one
 * confirm in place that says it cannot be undone: from the account's storage when uploaded, from the device otherwise.
 */
function DeleteAllShots({ shots }: { shots: Shot[] }) {
  const [ask, setAsk] = useState(false);
  const [busy, setBusy] = useState(false);
  if (!shots.length) return null;
  const go = async () => {
    setBusy(true);
    try {
      const urban = shots.filter((s) => s.flow === "piazza"), vine = shots.filter((s) => s.flow === "vigneto");
      if (urban.length) await removeMedia("urban", urban);
      if (vine.length) await removeMedia("vineyard", vine);
      toast.success(`Eliminati: ${countText(shots)}`);
      setAsk(false);
    } catch (e) {
      const left = /not-deleted:(\d+)/.exec(e instanceof Error ? e.message : "")?.[1];
      toast.error(left ? `${left} file non eliminati: riprova` : "Eliminazione non riuscita: controlla la connessione e riprova");
    } finally { setBusy(false); }
  };
  return ask ? (
    <div role="alertdialog" aria-label="Eliminare tutte le foto?" className="rounded-2xl bg-destructive/10 p-3.5 text-sm">
      <p className="font-semibold">Eliminare tutte le foto e i video?</p>
      <p className="mt-0.5 text-muted-foreground">{countText(shots)} vengono eliminati per sempre, anche dal tuo account. Non si possono recuperare: per tenerli da parte usa Archivia.</p>
      <div className="mt-3 flex gap-2">
        <button type="button" onClick={() => setAsk(false)} disabled={busy} className="h-10 flex-1 rounded-full bg-foreground/[0.08] font-semibold">Annulla</button>
        <button type="button" onClick={() => void go()} disabled={busy} className="inline-flex h-10 flex-1 items-center justify-center gap-1.5 rounded-full bg-destructive font-semibold text-white disabled:opacity-60"><Trash2 className="size-4" aria-hidden="true" />{busy ? "Elimino…" : `Elimina ${shots.length}`}</button>
      </div>
    </div>
  ) : (
    <button type="button" onClick={() => setAsk(true)} className="inline-flex h-10 w-full items-center justify-center gap-2 rounded-full bg-destructive/15 text-sm font-semibold text-destructive outline-none focus-visible:ring-2 focus-visible:ring-ring">
      <Trash2 className="size-4" aria-hidden="true" />Elimina tutte le foto · {shots.length}
    </button>
  );
}

/**
 * Every photo and video shown (all days, or only the chosen kind) archived in one go, after one confirm in place;
 * nothing is deleted and the archive brings them back.
 */
function ArchiveAll({ shots, kind }: { shots: Shot[]; kind: ShotKind | "tutti" }) {
  const [ask, setAsk] = useState(false);
  useEffect(() => { setAsk(false); }, [kind]);
  if (shots.length < 2) return null;
  const what = kind === "tutti" ? "tutto" : ({ foto: "le foto", multiplo: "gli scatti multipli", ai: "quelle con l’AI", video: "i video" } as const)[kind];
  const days = pilesOf(shots).length;
  const go = () => {
    archiveMedia(shots.map((s) => `${s.flow}-${s.id}`));
    setAsk(false);
    toast.success(`Archiviati: ${countText(shots)}`, { description: "Li ritrovi nell’Archivio, divisi per giorno." });
  };
  return ask ? (
    <div role="alertdialog" aria-label="Archiviare tutto?" className="rounded-2xl bg-foreground/[0.06] p-3.5 text-sm">
      <p className="font-semibold">Archiviare {what}?</p>
      <p className="mt-0.5 text-muted-foreground">{countText(shots)} di {days === 1 ? "1 giorno" : `${days} giorni`} vanno nell’Archivio. Non si cancella niente: li puoi ripristinare quando vuoi.</p>
      <div className="mt-3 flex gap-2">
        <button type="button" onClick={() => setAsk(false)} className="h-10 flex-1 rounded-full bg-foreground/[0.08] font-semibold">Annulla</button>
        <button type="button" onClick={go} className="inline-flex h-10 flex-1 items-center justify-center gap-1.5 rounded-full bg-white font-semibold text-black"><Archive className="size-4" aria-hidden="true" />Archivia {shots.length}</button>
      </div>
    </div>
  ) : (
    <button type="button" onClick={() => setAsk(true)} className="inline-flex h-10 w-full items-center justify-center gap-2 rounded-full bg-foreground/[0.08] text-sm font-semibold outline-none focus-visible:ring-2 focus-visible:ring-ring">
      <Archive className="size-4" aria-hidden="true" />Archivia {what} · {shots.length}
    </button>
  );
}

/** The season and hour the simulation was set to, written out; older entries say they were not recorded. */
function WhenLine({ e }: { e: HistoryEntry }) {
  const w = whenOf(e);
  return (
    <p className={`mt-1 inline-flex items-center gap-1 text-xs font-medium ${w ? "text-foreground/80" : "text-muted-foreground"}`}>
      <Clock3 className="size-3.5" aria-hidden="true" />{w ? `Stagione ${SEASON_LABEL[w.season].toLowerCase()} · ore ${whenClock(w)}` : "Stagione e ora non registrate"}
    </p>
  );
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
 * One intervention on the time line: its hour, a dot on the line and what was done, with the simulated season and hour
 * under it; a tap opens it in place with where it is kept, who recorded it, "Dettagli" (its page) and "Riprendi" (back
 * into the simulation).
 */
function TimelineRow({ e, open, onToggle }: { e: SourcedEntry; open: boolean; onToggle: () => void }) {
  const navigate = useNavigate();
  const t = time(e), w = whenOf(e), by = byOf(e);
  const [asking, setAsking] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const when = w ? `${SEASON_LABEL[w.season]}, ${whenClock(w)}` : "Stagione e ora non registrate";
  const resume = () => {
    if (!e.mix) return;
    reopenHistory(e.mix, w);
    openSimTab(e.flow === "piazza" ? "urban" : "vineyard", "simula");
    toast.success("Intervento ripreso nella simulazione", { description: plainText(e) });
    void navigate({ to: e.flow === "piazza" ? "/urbano" : "/vigneto" });
  };
  return (
    <li className="relative pl-7">
      <span aria-hidden="true" className={cn("absolute left-[3px] top-[1.15rem] size-3 rounded-full ring-4 ring-background", e.flow === "piazza" ? "bg-brand-turquoise" : "bg-lime-400")} />
      <div className={cn("rounded-2xl transition-colors", open ? "bg-card ring-1 ring-brand-turquoise/40" : "bg-card/70")}>
        <button type="button" aria-expanded={open} onClick={onToggle} className="flex w-full items-start gap-3 px-4 py-3 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-2xl">
          <span className="w-11 shrink-0 pt-px text-sm tabular-nums text-muted-foreground" aria-label={`alle ${t}`}>{t}</span>
          <span className="min-w-0 flex-1">
            <span className="block break-words text-[15px] leading-snug">{plainText(e)}</span>
            <span className="mt-0.5 block text-xs text-muted-foreground">{when}</span>
          </span>
          <ChevronDown className={cn("mt-0.5 size-4 shrink-0 text-muted-foreground transition-transform duration-200 motion-reduce:transition-none", open && "rotate-180")} aria-hidden="true" />
        </button>
        {open && (
          <div className="relative min-h-16 px-4 pb-4 pl-[4.25rem] pr-20">
            {/* The bin on the card's right, under its chevron (asked), in proportion with the card. */}
            {!asking && <button type="button" onClick={() => setAsking(true)} aria-label="Elimina l’intervento" title="Elimina l’intervento"
              className="absolute right-3 top-0 grid size-14 place-items-center rounded-2xl bg-destructive/15 text-destructive outline-none hover:bg-destructive/25 focus-visible:ring-2 focus-visible:ring-ring"><Trash2 className="size-7" aria-hidden="true" /></button>}
            {e.place && <p className="text-xs text-muted-foreground [overflow-wrap:anywhere]">{e.place}</p>}
            {by && <p className="mt-0.5 text-xs text-muted-foreground [overflow-wrap:anywhere]">{by.office}{by.role ? ` · ${by.role}` : ""} · Comune di {by.comune}</p>}
            <SourceChip source={e.source} />
            {/* Dettagli and Riprendi in one compact row (asked: less spread out); the bin (top right) asks once in place. */}
            {asking ? (
              <div role="alertdialog" aria-label="Eliminare questo intervento?" className="mt-3 rounded-xl bg-destructive/10 p-3 text-sm sm:max-w-md">
                <p className="font-semibold">Eliminare questo intervento?</p>
                <p className="mt-0.5 text-muted-foreground">Viene eliminato per sempre. Per tenerlo da parte usa l’Archivio.</p>
                <div className="mt-2.5 flex gap-2">
                  <button type="button" onClick={() => setAsking(false)} disabled={deleting} className="h-9 flex-1 rounded-full bg-foreground/[0.08] font-semibold">Annulla</button>
                  <button type="button" disabled={deleting} onClick={async () => { setDeleting(true); const ok = await deleteEntries([e]); setDeleting(false); if (ok) setAsking(false); }}
                    className="inline-flex h-9 flex-1 items-center justify-center gap-1.5 rounded-full bg-destructive font-semibold text-white disabled:opacity-60"><Trash2 className="size-4" aria-hidden="true" />{deleting ? "Elimino…" : "Elimina"}</button>
                </div>
              </div>
            ) : (
              <div className="mt-3 flex items-center gap-2">
              <Link to="/cronologia/$id" params={{ id: e.id }} className="inline-flex h-10 flex-1 items-center sm:flex-none sm:px-6 justify-center rounded-full bg-foreground/[0.08] text-sm font-semibold outline-none hover:bg-foreground/[0.12] focus-visible:ring-2 focus-visible:ring-ring">Dettagli</Link>
              {e.mix && <button type="button" onClick={resume} className="inline-flex h-10 flex-1 items-center sm:flex-none sm:px-6 justify-center rounded-full bg-white text-sm font-semibold text-black outline-none focus-visible:ring-2 focus-visible:ring-ring">Riprendi</button>}
              </div>
            )}
          </div>
        )}
      </div>
    </li>
  );
}

/** "3 interventi · 9 foto", only what there is. */
function dayCount(entries: number, shots: Shot[]): string {
  return [entries ? entriesText(entries) : "", shots.length ? (shots.length === 1 ? "1 foto o video" : `${shots.length} foto e video`) : ""].filter(Boolean).join(" · ");
}

/**
 * A stop of photos and videos on the time line: a hollow dot, the hour of its latest shot, what was shot ("6 foto · 1 video"),
 * its simulation group and zone, and a small mosaic (one big, two small, "+n" on the last); the chevron spreads them all
 * in a grid. A tap on a picture opens the viewer on that moment.
 */
function MomentRow({ m, numbers }: { m: Moment<Shot>; numbers: Map<string, number> }) {
  const [all, setAll] = useState(false);
  const [viewing, setViewing] = useState<number | null>(null);
  // Deleting for good, the whole stop or the ones picked, asked once in place.
  const [selecting, setSelecting] = useState(false);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [ask, setAsk] = useState<Shot[] | null>(null);
  const [busy, setBusy] = useState(false);
  const keyOf = (x: Shot) => `${x.flow}-${x.id}`;
  const flip = (x: Shot) => setPicked((p) => { const n = new Set(p); if (n.has(keyOf(x))) n.delete(keyOf(x)); else n.add(keyOf(x)); return n; });
  const stopSel = () => { setSelecting(false); setPicked(new Set()); setAsk(null); };
  const del = async (items: Shot[]) => {
    setBusy(true);
    try {
      const urban = items.filter((x) => x.flow === "piazza"), vine = items.filter((x) => x.flow === "vigneto");
      if (urban.length) await removeMedia("urban", urban);
      if (vine.length) await removeMedia("vineyard", vine);
      toast.success(items.length === 1 ? (items[0]!.kind === "video" ? "Video eliminato" : "Foto eliminata") : `${items.length} foto e video eliminati`);
      stopSel();
    } catch {
      toast.error("Eliminazione non riuscita: controlla la connessione e riprova");
    } finally { setBusy(false); setAsk(null); }
  };
  const t = new Date(m.at).toLocaleTimeString("it-IT", { hour: "2-digit", minute: "2-digit" });
  const from = new Date(m.first).toLocaleTimeString("it-IT", { hour: "2-digit", minute: "2-digit" });
  const first = m.shots[0]!;
  const n = numbers.get(`${first.flow}-${first.id}`);
  const zones = [...new Set(m.shots.map((x) => zoneOfName(x.name)).filter(Boolean))];
  const sub = [n ? `Gruppo ${n}` : "", zones.length === 1 ? zones[0]! : zones.length > 1 ? `${zones.length} zone` : "", from !== t ? `dalle ${from}` : ""].filter(Boolean).join(" · ");
  const shown = all ? m.shots : m.shots.slice(0, 3);
  const extra = m.shots.length - 3;
  const pic = (x: Shot, i: number, cls: string, more = 0) => selecting ? (
    <button key={x.id} type="button" role="checkbox" aria-checked={picked.has(keyOf(x))} aria-label={`${x.kind === "video" ? "Video" : "Foto"} ${i + 1} di ${m.shots.length}`} onClick={() => flip(x)}
      className={cn("relative block overflow-hidden rounded-xl bg-foreground/[0.08] outline-none transition focus-visible:ring-2 focus-visible:ring-ring", cls, picked.has(keyOf(x)) ? "ring-2 ring-destructive" : "opacity-80")}>
      <ShotMedia s={x} />
      <span className={cn("absolute right-1.5 top-1.5 grid size-6 place-items-center rounded-full border-2", picked.has(keyOf(x)) ? "border-destructive bg-destructive text-white" : "border-white bg-black/35")}>{picked.has(keyOf(x)) && <Check className="size-3.5" strokeWidth={3} aria-hidden="true" />}</span>
    </button>
  ) : (
    <button key={x.id} type="button" onClick={() => setViewing(i)} aria-label={`Apri ${x.kind === "video" ? "il video" : "la foto"} ${i + 1} di ${m.shots.length}`}
      className={cn("relative block overflow-hidden rounded-xl bg-foreground/[0.08] outline-none focus-visible:ring-2 focus-visible:ring-ring", cls)}>
      <ShotMedia s={x} />
      {x.kind === "video" && <span className="absolute inset-0 grid place-items-center"><Play className="size-6 text-white drop-shadow" aria-hidden="true" /></span>}
      {more > 0 ? null : cls.includes("row-span-2") || cls.includes("w-full") ? <KindMark s={x} /> : <KindDot s={x} />}
      {more > 0 && <span className="absolute inset-0 grid place-items-center bg-black/55 text-lg font-semibold text-white">+{more}</span>}
    </button>
  );
  return (
    <li className="relative pl-7">
      <span aria-hidden="true" className={cn("absolute left-[2px] top-[0.95rem] size-3.5 rounded-full border-2 bg-background", first.flow === "piazza" ? "border-brand-turquoise" : "border-lime-400")} />
      <button type="button" aria-expanded={all} onClick={() => { if (all) stopSel(); setAll((v) => !v); }} className="flex w-full items-start gap-3 rounded-2xl px-1 py-2 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring">
        <span className="w-11 shrink-0 pt-px text-sm tabular-nums text-muted-foreground" aria-label={`alle ${t}`}>{t}</span>
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-1.5 text-[15px] leading-snug text-foreground/90"><Camera className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />{tagCountText(m.shots)}</span>
          {sub && <span className="mt-0.5 block text-xs text-muted-foreground">{sub}</span>}
        </span>
        <ChevronDown className={cn("mt-0.5 size-4 shrink-0 text-muted-foreground transition-transform duration-200 motion-reduce:transition-none", all && "rotate-180")} aria-hidden="true" />
      </button>
      <div className="ml-[3.25rem] mt-1 pb-1">
        {all && (
          ask ? (
            <div role="alertdialog" aria-label="Conferma eliminazione" className="mb-2 space-y-2 rounded-2xl bg-destructive/10 p-3 ring-1 ring-destructive/30">
              <p className="text-sm font-semibold">{ask.length === 1 ? (ask[0]!.kind === "video" ? "Eliminare questo video?" : "Eliminare questa foto?") : `Eliminare ${ask.length} foto e video?`}</p>
              <p className="text-xs text-muted-foreground">Vengono eliminati per sempre, anche dalla simulazione. Non si possono recuperare.</p>
              <div className="flex gap-2">
                <button type="button" onClick={() => setAsk(null)} disabled={busy} className="inline-flex h-9 flex-1 items-center justify-center rounded-full bg-foreground/[0.08] text-sm font-semibold outline-none focus-visible:ring-2 focus-visible:ring-ring">Annulla</button>
                <button type="button" onClick={() => void del(ask)} disabled={busy} className="inline-flex h-9 flex-1 items-center justify-center gap-1.5 rounded-full bg-destructive text-sm font-semibold text-white outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60"><Trash2 className="size-4" aria-hidden="true" />{busy ? "Elimino…" : `Elimina ${ask.length}`}</button>
              </div>
            </div>
          ) : (
            <div className="mb-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm font-semibold">
              {selecting ? <>
                <span className="text-muted-foreground">{picked.size ? `${picked.size} scelti` : "Tocca per scegliere"}</span>
                <button type="button" onClick={() => setPicked(picked.size === m.shots.length ? new Set() : new Set(m.shots.map(keyOf)))} className="outline-none focus-visible:underline">{picked.size === m.shots.length ? "Nessuna" : "Tutte"}</button>
                <button type="button" disabled={!picked.size} onClick={() => setAsk(m.shots.filter((x) => picked.has(keyOf(x))))} className="inline-flex items-center gap-1 text-destructive outline-none focus-visible:underline disabled:opacity-40"><Trash2 className="size-4" aria-hidden="true" />Elimina {picked.size || ""}</button>
                <button type="button" onClick={stopSel} className="text-muted-foreground outline-none focus-visible:underline">Annulla</button>
              </> : <>
                <button type="button" onClick={() => setSelecting(true)} className="outline-none focus-visible:underline">Seleziona</button>
                <button type="button" onClick={() => setAsk(m.shots)} className="inline-flex items-center gap-1 text-destructive outline-none focus-visible:underline"><Trash2 className="size-4" aria-hidden="true" />{m.shots.length === 1 ? "Elimina" : `Elimina tutte · ${m.shots.length}`}</button>
              </>}
            </div>
          )
        )}
        {all || m.shots.length === 2 ? (
          <div className={cn("grid gap-1.5", m.shots.length === 2 && !all ? "grid-cols-2 max-w-[15rem]" : "grid-cols-3")}>{shown.map((x, i) => pic(x, i, "aspect-square"))}</div>
        ) : m.shots.length === 1 ? (
          <div className="max-w-[13rem]">{pic(first, 0, "aspect-[4/3] w-full")}</div>
        ) : (
          <div className="grid h-36 grid-cols-[2fr_1fr] grid-rows-2 gap-1.5">
            {pic(shown[0]!, 0, "row-span-2")}
            {pic(shown[1]!, 1, "")}
            {pic(shown[2]!, 2, "", extra > 0 && !all ? extra : 0)}
          </div>
        )}
      </div>
      {viewing !== null && <StoryPlayer shots={m.shots} start={viewing} onClose={() => setViewing(null)} />}
    </li>
  );
}

/**
 * A day of the time line: "Oggi" / "Ieri" / the date, what it holds, a small Archivia (its interventions and its photos),
 * then its interventions and its stops of photos and videos on one line, newest first.
 */
const DAY_GROUP_MS = 24 * 3600_000;

function TimelineDay({ items, moments = [], numbers, archivable = true }: { items: SourcedEntry[]; moments?: Moment<Shot>[]; numbers?: Map<string, number> | undefined; archivable?: boolean }) {
  const [open, setOpen] = useState<string | null>(null);
  const label = dayWord(items[0]?.at ?? moments[0]!.at);
  const shots = moments.flatMap((m) => m.shots);
  const rows = [
    ...items.map((e) => ({ t: Date.parse(e.at), e, m: null as Moment<Shot> | null })),
    ...moments.map((m) => ({ t: m.at, e: null as SourcedEntry | null, m })),
  ].sort((a, b) => b.t - a.t);
  const archive = () => {
    if (items.length) archiveHistory(items.map((e) => e.id));
    if (shots.length) archiveMedia(shots.map((x) => `${x.flow}-${x.id}`));
    toast.success(`${dayCount(items.length, shots)} in Archivio · ${label}`);
  };
  const times = rows.map((r) => r.t).filter((t) => Number.isFinite(t));
  const newest = times.length ? Math.max(...times) : Date.now();
  const oldest = times.length ? Math.min(...times) : newest;
  // Older than 24 hours: the day folds into one dated group, opened by a tap.
  const [expanded, setExpanded] = useState(() => !archivable || Date.now() - newest <= DAY_GROUP_MS);
  const hhmm = (t: number) => new Date(t).toLocaleTimeString("it-IT", { hour: "2-digit", minute: "2-digit" });
  const span = times.length ? (hhmm(oldest) === hhmm(newest) ? hhmm(newest) : `${hhmm(oldest)}–${hhmm(newest)}`) : "";
  if (archivable && !expanded) {
    return (
      <div className="flex items-center gap-2 rounded-2xl bg-foreground/[0.05] px-3 py-3 ring-1 ring-foreground/10">
        <button type="button" aria-expanded={false} onClick={() => setExpanded(true)}
          className="flex min-w-0 flex-1 items-center gap-3 text-left outline-none focus-visible:underline">
          <span className="grid size-9 shrink-0 place-items-center rounded-full bg-foreground/10"><CalendarDays className="size-4" aria-hidden="true" /></span>
          <span className="min-w-0 flex-1">
            <span className="block text-sm font-semibold text-foreground/90">{label}</span>
            <span className="block text-xs text-muted-foreground">{dayCount(items.length, shots)}{span ? ` · ${span}` : ""}</span>
          </span>
          <ChevronDown className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        </button>
        <button type="button" aria-label={`Archivia ${label.toLowerCase()}`} onClick={archive}
          className="inline-flex shrink-0 items-center gap-1 text-xs font-semibold text-muted-foreground outline-none hover:text-foreground focus-visible:underline"><Archive className="size-3.5" aria-hidden="true" />Archivia</button>
      </div>
    );
  }
  return (
    <div className="space-y-2">
      {archivable && <div className="flex items-center gap-3 px-1">
        <h3 className="min-w-0 flex-1 text-sm font-semibold text-foreground/90">{label}<span className="ml-2 font-medium text-muted-foreground">{moments.length ? dayCount(items.length, shots) : items.length}</span></h3>
        {Date.now() - newest > DAY_GROUP_MS && <button type="button" aria-expanded={true} aria-label={`Chiudi ${label.toLowerCase()}`} onClick={() => setExpanded(false)}
          className="inline-flex items-center text-muted-foreground outline-none hover:text-foreground"><ChevronDown className="size-4 rotate-180" aria-hidden="true" /></button>}
        {archivable && <button type="button" aria-label={`Archivia ${label.toLowerCase()}`} onClick={archive}
          className="inline-flex items-center gap-1 text-xs font-semibold text-muted-foreground outline-none hover:text-foreground focus-visible:underline"><Archive className="size-3.5" aria-hidden="true" />Archivia</button>}
      </div>}
      <ol className="timeline-list relative space-y-2 before:absolute before:bottom-3 before:left-[8px] before:top-3 before:w-0.5 before:bg-foreground/10">
        {rows.map((r) => r.e
          ? <TimelineRow key={r.e.id} e={r.e} open={open === r.e.id} onToggle={() => setOpen((o) => (o === r.e!.id ? null : r.e!.id))} />
          : <MomentRow key={r.m!.key} m={r.m!} numbers={numbers ?? new Map()} />)}
      </ol>
    </div>
  );
}

/** What the Cronologia's time line shows: everything, the interventions only, or one label of photos and videos. */
type LineShow = "tutto" | "interventi" | ShotTag;
function TagPills({ shots, entries, value, onChange }: { shots: Shot[]; entries: number; value: LineShow; onChange: (v: LineShow) => void }) {
  const counts = useMemo(() => { const n: Record<ShotTag, number> = { foto: 0, multiplo: 0, ai: 0, ar: 0, video: 0 }; for (const x of shots) n[shotTag(x)]++; return n; }, [shots]);
  const pill = (on: boolean) => `inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full px-3.5 text-sm font-semibold outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-40 ${on ? "bg-foreground text-background" : "bg-foreground/[0.07] text-foreground/85"}`;
  const opts: Array<{ id: LineShow; label: string; n: number }> = [
    { id: "tutto", label: "Tutto", n: entries + shots.length },
    { id: "interventi", label: "Interventi", n: entries },
    ...SHOT_TAGS.map((k) => ({ id: k.id as LineShow, label: k.label, n: counts[k.id] })),
  ];
  return (
    <div role="radiogroup" aria-label="Cosa mostrare nella cronologia" data-guide="history-tags" data-map-gestures className="-mx-1 flex touch-pan-x gap-2 overflow-x-auto px-1 pb-1 [scrollbar-width:none]">
      {opts.map((o) => (
        <button key={o.id} type="button" role="radio" aria-checked={value === o.id} disabled={!o.n && value !== o.id} onClick={() => onChange(o.id)} className={pill(value === o.id)}>
          {o.label}<span className="tabular-nums opacity-70">{o.n}</span>
        </button>
      ))}
    </div>
  );
}


/** The shots of each calendar day, the days newest first and each day's shots in the order they were taken. */
function shotDays(shots: Shot[]): Array<{ key: string; label: string; shots: Shot[] }> {
  const days = new Map<string, Shot[]>();
  for (const x of shots) { if (x.at == null) continue; const k = dayKey(x.at); (days.get(k) ?? days.set(k, []).get(k)!).push(x); }
  return [...days.entries()].sort((a, b) => (a[0] < b[0] ? 1 : -1))
    .map(([key, list]) => { const sorted = [...list].sort((a, b) => (a.at ?? 0) - (b.at ?? 0)); return { key, label: dayWord(sorted[0]!.at!), shots: sorted }; });
}
const photosText = (n: number) => (n === 1 ? "1 foto o video" : `${n} foto e video`);
const MONTHS = ["Gennaio", "Febbraio", "Marzo", "Aprile", "Maggio", "Giugno", "Luglio", "Agosto", "Settembre", "Ottobre", "Novembre", "Dicembre"];

const WEEKDAYS = ["dom", "lun", "mar", "mer", "gio", "ven", "sab"];
/**
 * Calendario (redrawn, asked "non mi piace"): no month grid. A strip of the days that have something, scrolled
 * sideways, oldest on the left and the newest in view. Each day is a pill with its weekday, its number and a small round
 * cover of its latest photo (a turquoise dot for interventions only); the month is written where it starts. The picked
 * day opens under the strip: its photos in a grid (the viewer on a tap) and "Guarda come storia".
 */
function CalendarView({ shots, entries }: { shots: Shot[]; entries: SourcedEntry[] }) {
  const days = useMemo(() => new Map(shotDays(shots).map((d) => [d.key, d])), [shots]);
  const withEntries = useMemo(() => { const n = new Map<string, number>(); for (const e of entries) { const k = dayKey(Date.parse(e.at)); n.set(k, (n.get(k) ?? 0) + 1); } return n; }, [entries]);
  const keys = useMemo(() => [...new Set([...days.keys(), ...withEntries.keys()])].sort(), [days, withEntries]);
  const newest = [...days.keys()][0] ?? keys[keys.length - 1];
  const [picked, setPicked] = useState<string | null>(newest ?? null);
  const [viewing, setViewing] = useState<number | null>(null);
  const [story, setStory] = useState(false);
  const strip = useRef<HTMLDivElement>(null);
  // The picked day in view (at the opening, the newest day at the right end).
  useEffect(() => { strip.current?.querySelector<HTMLElement>("[aria-selected=true]")?.scrollIntoView({ block: "nearest", inline: "center" }); }, [picked, keys.length]);
  const day = picked ? days.get(picked) : undefined;
  const pickedEntries = picked ? withEntries.get(picked) ?? 0 : 0;
  if (!keys.length) return <p className="px-1 py-6 text-center text-sm text-muted-foreground">Niente foto da mostrare con questa etichetta.</p>;
  return (
    <div className="space-y-4" data-guide="history-calendar">
      <div ref={strip} role="listbox" aria-label="Giorni con foto o interventi" className="-mx-1 flex snap-x gap-2 overflow-x-auto px-1 pb-2 pt-6 [scrollbar-width:thin]">
        {keys.map((key, k) => {
          const date = new Date(key), d = days.get(key), ent = withEntries.get(key) ?? 0, on = picked === key;
          const cover = d?.shots[d.shots.length - 1];
          const monthStart = k === 0 || keys[k - 1]!.slice(0, 7) !== key.slice(0, 7);
          return (
            <div key={key} className="relative shrink-0 snap-center">
              {monthStart && <span className="absolute -top-6 left-1 whitespace-nowrap text-xs font-semibold text-muted-foreground">{MONTHS[date.getMonth()]} {date.getFullYear()}</span>}
              <button type="button" role="option" aria-selected={on} onClick={() => { setPicked(key); setViewing(null); }}
                aria-label={`${dayWord(date.getTime())}${d ? `, ${photosText(d.shots.length)}` : ""}${ent ? `, ${entriesText(ent)}` : ""}`}
                className={cn("flex w-16 flex-col items-center gap-1.5 rounded-2xl px-1 pb-2.5 pt-2 outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring",
                  on ? "bg-white text-black" : "bg-foreground/[0.06] text-foreground hover:bg-foreground/[0.1]")}>
                <span className={cn("text-[11px] uppercase tracking-wide", on ? "text-black/60" : "text-muted-foreground")}>{WEEKDAYS[date.getDay()]}</span>
                <span className="text-xl font-bold leading-none tabular-nums">{date.getDate()}</span>
                {cover
                  ? <span className={cn("relative size-9 overflow-hidden rounded-full ring-2", on ? "ring-brand-turquoise" : "ring-foreground/15")}><ShotMedia s={cover} /></span>
                  : <span aria-hidden="true" className="grid size-9 place-items-center"><span className="size-2 rounded-full bg-brand-turquoise" /></span>}
                <span className={cn("text-[10px] font-semibold tabular-nums", on ? "text-black/70" : "text-muted-foreground")}>{d ? d.shots.length : ent ? `${ent} int.` : ""}</span>
              </button>
            </div>
          );
        })}
      </div>
      {picked && (day || pickedEntries > 0) && (
        <div className="space-y-3 rounded-2xl bg-card/70 p-3">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 px-1">
            <h4 className="min-w-0 flex-1 text-sm font-semibold">{dayWord(new Date(picked).getTime())}<span className="ml-2 font-medium text-muted-foreground">{[day ? photosText(day.shots.length) : "", pickedEntries ? entriesText(pickedEntries) : ""].filter(Boolean).join(" · ")}</span></h4>
            {day && <button type="button" onClick={() => setStory(true)} className="inline-flex h-9 items-center gap-1.5 rounded-full bg-white px-3.5 text-sm font-semibold text-black outline-none focus-visible:ring-2 focus-visible:ring-ring"><Play className="size-4" aria-hidden="true" />Guarda come storia</button>}
          </div>
          {day ? (
            <div className="grid grid-cols-3 gap-1.5 sm:grid-cols-4 lg:grid-cols-6">
              {day.shots.map((x, i) => (
                <button key={x.id} type="button" onClick={() => setViewing(i)} aria-label={`Apri ${x.kind === "video" ? "il video" : "la foto"} ${i + 1} di ${day.shots.length}`}
                  className="relative aspect-square overflow-hidden rounded-xl bg-foreground/[0.08] outline-none focus-visible:ring-2 focus-visible:ring-ring">
                  <ShotMedia s={x} />
                  {x.kind === "video" && <span className="absolute inset-0 grid place-items-center"><Play className="size-5 text-white drop-shadow" aria-hidden="true" /></span>}
                  <KindDot s={x} />
                </button>
              ))}
            </div>
          ) : <p className="px-1 text-sm text-muted-foreground">Nessuna foto questo giorno: solo interventi, nella Linea del tempo.</p>}
        </div>
      )}
      {viewing !== null && day && <StoryPlayer shots={day.shots} start={viewing} onClose={() => setViewing(null)} />}
      {story && day && <StoryPlayer shots={day.shots} start={0} onClose={() => setStory(false)} />}
    </div>
  );
}

/** Storie: every day with photos as a cover card; a tap plays that day full screen, then the days before it. */
function StoriesView({ shots }: { shots: Shot[] }) {
  const days = useMemo(() => shotDays(shots), [shots]);
  const [open, setOpen] = useState<number | null>(null);
  if (!days.length) return <p className="px-1 py-6 text-center text-sm text-muted-foreground">Niente foto da mostrare con questa etichetta.</p>;
  return (
    <div className="space-y-3" data-guide="history-stories">
      <button type="button" onClick={() => setOpen(0)} className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-full bg-white text-sm font-semibold text-black outline-none focus-visible:ring-2 focus-visible:ring-ring sm:w-auto sm:px-6"><Play className="size-4" aria-hidden="true" />Guarda tutte le storie · {days.length === 1 ? "1 giorno" : `${days.length} giorni`}</button>
      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-4">
        {days.map((d, k) => {
          const cover = d.shots[d.shots.length - 1]!;
          return (
            <button key={d.key} type="button" onClick={() => setOpen(k)} aria-label={`Storia di ${d.label}, ${photosText(d.shots.length)}`}
              className="relative aspect-[3/4] overflow-hidden rounded-2xl bg-foreground/[0.08] text-left outline-none focus-visible:ring-2 focus-visible:ring-ring">
              <ShotMedia s={cover} />
              <span aria-hidden="true" className="absolute inset-0 bg-gradient-to-b from-black/10 via-transparent to-black/75" />
              <span aria-hidden="true" className="absolute inset-x-2 top-2 flex gap-0.5">{d.shots.slice(0, 12).map((x) => <i key={x.id} className="h-0.5 flex-1 rounded-full bg-white/70" />)}</span>
              <span className="absolute inset-x-2.5 bottom-2.5 text-white">
                <span className="block text-[15px] font-semibold leading-tight">{d.label}</span>
                <span className="block text-xs text-white/80">{tagCountText(d.shots)}</span>
              </span>
            </button>
          );
        })}
      </div>
      {open !== null && <StoryPlayer shots={days.flatMap((x) => x.shots)} start={days.slice(0, open).reduce((t, x) => t + x.shots.length, 0)} onClose={() => setOpen(null)} />}
    </div>
  );
}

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

const LINE_VIEW_KEY = "mdt-history-view-v1";
type LineView = "linea" | "pile" | "calendario" | "storie";
/** Linea del tempo | Pile: photos on the time line among the interventions, or apart as piles (by group or by day). */
function LineViewSwitch({ value, onChange, compact = false }: { value: LineView; onChange: (v: LineView) => void; compact?: boolean }) {
  const opt = (v: LineView, label: string) => (
    <button type="button" role="radio" aria-checked={value === v} onClick={() => onChange(v)}
      className={cn("h-8 flex-1 rounded-full px-2 text-[12.5px] font-semibold outline-none focus-visible:ring-2 focus-visible:ring-ring", value === v ? "bg-secondary text-secondary-foreground" : "text-foreground/75")}>{label}</button>
  );
  return (
    <div role="radiogroup" aria-label="Come vedere la cronologia" data-guide="history-view" className="flex max-w-md gap-1 rounded-full bg-foreground/[0.06] p-1">
      {opt("linea", "Linea")}{!compact && opt("pile", "Pile")}{opt("calendario", "Calendario")}{opt("storie", "Storie")}
    </div>
  );
}

function EntryRow({ e }: { e: SourcedEntry }) {
  const t = time(e);
  const by = byOf(e);
  return (
    <div className="flex gap-3 py-3">
      <span className="w-12 shrink-0 text-sm tabular-nums text-muted-foreground" aria-label={`alle ${t}`}>{t}</span>
      <div className="min-w-0 flex-1">
        <p className="break-words text-[15px] leading-snug">{e.text}</p>
        <WhenLine e={e} />
        <p className="mt-0.5 truncate text-xs text-muted-foreground">{e.flow === "piazza" ? "Piazza" : "Vigneto"}{e.place ? ` · ${e.place}` : ""}</p>
        {by && <p className="mt-0.5 text-xs text-muted-foreground [overflow-wrap:anywhere]">{by.office}{by.role ? ` · ${by.role}` : ""} · Comune di {by.comune}</p>}
        <SourceChip source={e.source} />
      </div>
      <Link to="/cronologia/$id" params={{ id: e.id }} aria-label={`Apri: ${e.text}`}
        className="inline-flex h-9 shrink-0 items-center gap-1.5 self-center rounded-full bg-foreground/[0.08] pl-3.5 pr-3 text-sm font-semibold outline-none hover:bg-foreground/[0.12] focus-visible:ring-2 focus-visible:ring-ring">
        Apri<ArrowRight className="size-4" aria-hidden="true" />
      </Link>
    </div>
  );
}

/**
 * Benvenuto: one tab per day, closed, with its date (gg/mm/aaaa), how many interventions, how many in the piazza and
 * in the vineyard and the span of hours; a tap opens that day's interventions under it.
 */
function DayTab({ label, items, moments = [], numbers }: { label: string; items: SourcedEntry[]; moments?: Moment<Shot>[]; numbers?: Map<string, number> }) {
  const [open, setOpen] = useState(false);
  const piazza = items.filter((e) => e.flow === "piazza").length, vigneto = items.length - piazza;
  const times = [...items.map((e) => Date.parse(e.at)), ...moments.flatMap((m) => [m.at, m.first])].sort((a, b) => a - b);
  const hm = (t: number) => new Date(t).toLocaleTimeString("it-IT", { hour: "2-digit", minute: "2-digit" });
  const first = hm(times[0]!), last = hm(times[times.length - 1]!);
  const shots = moments.flatMap((m) => m.shots);
  const parts = [items.length ? entriesText(items.length) : "", piazza && vigneto ? `Piazza ${piazza} · Vigneto ${vigneto}` : "", shots.length ? tagCountText(shots) : ""].filter(Boolean).join(" · ");
  return (
    <DashCard className="py-1 sm:py-1">
      <button type="button" aria-expanded={open} onClick={() => setOpen((o) => !o)}
        className="flex w-full items-center gap-3 rounded-2xl py-3 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring">
        <CalendarDays className="size-5 shrink-0 text-muted-foreground" aria-hidden="true" />
        <span className="min-w-0 flex-1">
          <span className="block text-[15px] font-semibold tabular-nums">{label}</span>
          <span className="block text-xs text-muted-foreground">{parts} · {first === last ? first : `${first}–${last}`}</span>
        </span>
        <ChevronDown className={`size-5 shrink-0 text-muted-foreground transition-transform duration-200 motion-reduce:transition-none ${open ? "rotate-180" : ""}`} aria-hidden="true" />
      </button>
      {open && <div className="border-t border-foreground/10 pb-2 pt-3"><TimelineDay items={items} moments={moments} numbers={numbers} archivable={false} /></div>}
    </DashCard>
  );
}

const entriesText = (n: number) => (n === 1 ? "1 intervento" : `${n} interventi`);

/** The interventions as a table for the phone (CSV, ; separated, opens in a spreadsheet), saved in Download. */
function saveEntries(items: SourcedEntry[], marks: Record<string, string>, name: string) {
  const cell = (v: string) => `"${v.replace(/"/g, '""')}"`;
  const rows = [["Data", "Ora", "Progetto", "Luogo", "Intervento", "Stagione e ora simulate", "Salvato", "Archiviato il"]];
  for (const e of sortNewest(items)) {
    const w = whenOf(e);
    rows.push([dayOf(e.at), time(e), e.flow === "piazza" ? "Piazza" : "Vigneto", e.place, e.text, w ? `${SEASON_LABEL[w.season]}, ore ${whenClock(w)}` : "", e.source === "account" ? "Account" : "Dispositivo", marks[e.id] ? dayOf(marks[e.id]!) : ""]);
  }
  const blob = new Blob(["\ufeff" + rows.map((r) => r.map(cell).join(";")).join("\r\n")], { type: "text/csv" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a"); a.href = url; a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}
const sortNewest = (items: SourcedEntry[]) => [...items].sort((a, b) => Date.parse(b.at) - Date.parse(a.at));

/** A red action that asks once in place before deleting for good. */
function ConfirmDelete({ label, title, body, run, compact = false }: { label: string; title: string; body: string; run: () => Promise<boolean>; compact?: boolean }) {
  const [ask, setAsk] = useState(false);
  const [busy, setBusy] = useState(false);
  const go = async () => { setBusy(true); try { if (await run()) setAsk(false); } finally { setBusy(false); } };
  if (ask) return (
    <div role="alertdialog" aria-label={title} className="w-full basis-full rounded-2xl bg-destructive/10 p-3.5 text-sm">
      <p className="font-semibold">{title}</p>
      <p className="mt-0.5 text-muted-foreground">{body} Non si possono recuperare.</p>
      <div className="mt-3 flex gap-2">
        <button type="button" onClick={() => setAsk(false)} disabled={busy} className="h-10 flex-1 rounded-full bg-foreground/[0.08] font-semibold">Annulla</button>
        <button type="button" onClick={() => void go()} disabled={busy} className="inline-flex h-10 flex-1 items-center justify-center gap-1.5 rounded-full bg-destructive font-semibold text-white disabled:opacity-60"><Trash2 className="size-4" aria-hidden="true" />{busy ? "Elimino…" : "Elimina"}</button>
      </div>
    </div>
  );
  return compact
    ? <button type="button" onClick={() => setAsk(true)} className="inline-flex items-center gap-1 text-sm font-semibold text-destructive outline-none focus-visible:underline"><Trash2 className="size-4" aria-hidden="true" />{label}</button>
    : <button type="button" onClick={() => setAsk(true)} className="inline-flex h-10 w-full items-center justify-center gap-2 rounded-full bg-destructive/15 text-sm font-semibold text-destructive outline-none focus-visible:ring-2 focus-visible:ring-ring"><Trash2 className="size-4" aria-hidden="true" />{label}</button>;
}

const deleteEntries = async (items: SourcedEntry[]) => {
  const ok = await removeHistory(items.map((e) => e.id));
  if (ok) toast.success(items.length === 1 ? "Intervento eliminato" : `${items.length} interventi eliminati`);
  else toast.error("Eliminati da questo dispositivo, non dal tuo account: controlla la connessione e riprova");
  return ok;
};

/** Every intervention shown archived in one go, after one confirm in place; nothing is deleted. */
function ArchiveAllEntries({ items }: { items: SourcedEntry[] }) {
  const [ask, setAsk] = useState(false);
  if (items.length < 2) return null;
  const days = groupByDay(items).length;
  return ask ? (
    <div role="alertdialog" aria-label="Archiviare tutti gli interventi?" className="w-full rounded-2xl bg-foreground/[0.06] p-3.5 text-left text-sm">
      <p className="font-semibold">Archiviare tutti gli interventi?</p>
      <p className="mt-0.5 text-muted-foreground">{entriesText(items.length)} di {days === 1 ? "1 giorno" : `${days} giorni`} vanno nell’Archivio. Non si cancella niente: li puoi ripristinare quando vuoi.</p>
      <div className="mt-3 flex gap-2">
        <button type="button" onClick={() => setAsk(false)} className="h-10 flex-1 rounded-full bg-foreground/[0.08] font-semibold">Annulla</button>
        <button type="button" onClick={() => { archiveHistory(items.map((e) => e.id)); setAsk(false); toast.success(`Archiviati: ${entriesText(items.length)}`, { description: "Li ritrovi nell’Archivio degli interventi, divisi per giorno." }); }}
          className="inline-flex h-10 flex-1 items-center justify-center gap-1.5 rounded-full bg-white font-semibold text-black"><Archive className="size-4" aria-hidden="true" />Archivia {items.length}</button>
      </div>
    </div>
  ) : (
    <button type="button" onClick={() => setAsk(true)} className="inline-flex h-10 items-center gap-1.5 rounded-full px-4 text-sm font-semibold text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring">
      <Archive className="size-4" aria-hidden="true" />Archivia tutti · {items.length}
    </button>
  );
}

/** One archived day opened: its interventions, with Ripristina, Salva, Elimina and a selection, like a photo folder. */
function ArchivedDay({ label, items, onClose }: { label: string; items: SourcedEntry[]; onClose: () => void }) {
  const marks = useHistoryArchive();
  const [selecting, setSelecting] = useState(false);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const chosen = items.filter((e) => picked.has(e.id));
  const stop = () => { setSelecting(false); setPicked(new Set()); };
  const restore = (list: SourcedEntry[]) => {
    restoreHistory(list.map((e) => e.id));
    toast.success(`${entriesText(list.length)} di nuovo nella cronologia`);
    if (list.length === items.length) onClose(); else stop();
  };
  const all = picked.size === items.length;
  return (
    <div className="pile-open space-y-2 rounded-2xl bg-foreground/[0.05] p-3">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 px-1">
        <h4 className="min-w-0 basis-full text-sm font-semibold tabular-nums">{label}<span className="ml-2 font-medium text-muted-foreground">{selecting ? (picked.size ? `${picked.size} scelti` : "Tocca per scegliere") : [entriesText(items.length), archivedOn(items.map((e) => marks[e.id]), "archiviati")].filter(Boolean).join(" · ")}</span></h4>
        {selecting ? <>
          <button type="button" onClick={() => setPicked(all ? new Set() : new Set(items.map((e) => e.id)))} className="text-sm font-semibold outline-none focus-visible:underline">{all ? "Nessuno" : "Tutti"}</button>
          <button type="button" onClick={stop} className="text-sm font-semibold text-muted-foreground outline-none focus-visible:underline">Annulla</button>
        </> : <>
          <button type="button" onClick={() => restore(items)} className="inline-flex items-center gap-1 text-sm font-semibold outline-none focus-visible:underline"><ArchiveRestore className="size-4" aria-hidden="true" />Ripristina</button>
          <button type="button" onClick={() => { saveEntries(items, marks, `archivio-interventi-${label.replace(/\//g, "-")}.csv`); toast.success("Tabella salvata in Download"); }} className="inline-flex items-center gap-1 text-sm font-semibold outline-none focus-visible:underline"><Download className="size-4" aria-hidden="true" />Salva</button>
          <ConfirmDelete compact label="Elimina" title={`Eliminare gli interventi del ${label}?`} body={`${entriesText(items.length)} archiviati vengono eliminati per sempre.`} run={async () => { const ok = await deleteEntries(items); if (ok) onClose(); return ok; }} />
          <button type="button" onClick={() => setSelecting(true)} className="text-sm font-semibold outline-none focus-visible:underline">Seleziona</button>
          <button type="button" onClick={onClose} className="text-sm font-semibold text-muted-foreground outline-none focus-visible:underline">Chiudi</button>
        </>}
      </div>
      <div className="divide-y divide-foreground/10 rounded-xl bg-foreground/[0.03] px-3">
        {items.map((e) => selecting ? (
          <button key={e.id} type="button" role="checkbox" aria-checked={picked.has(e.id)} onClick={() => setPicked((p) => { const n = new Set(p); if (n.has(e.id)) n.delete(e.id); else n.add(e.id); return n; })}
            className="flex w-full items-center gap-3 py-3 text-left outline-none focus-visible:bg-foreground/[0.06]">
            <span className={`grid size-6 shrink-0 place-items-center rounded-full border-2 ${picked.has(e.id) ? "border-destructive bg-destructive text-white" : "border-foreground/40"}`}>{picked.has(e.id) && <Check className="size-3.5" strokeWidth={3} aria-hidden="true" />}</span>
            <span className="w-12 shrink-0 text-sm tabular-nums text-muted-foreground">{time(e)}</span>
            <span className="min-w-0 flex-1 break-words text-[15px] leading-snug">{e.text}</span>
          </button>
        ) : <EntryRow key={e.id} e={e} />)}
      </div>
      {selecting && (
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={() => restore(chosen)} disabled={!picked.size} className="inline-flex h-11 flex-1 items-center justify-center gap-2 rounded-full bg-foreground/10 text-sm font-semibold disabled:opacity-40"><ArchiveRestore className="size-4" aria-hidden="true" />Ripristina{picked.size ? ` ${picked.size}` : ""}</button>
          {picked.size > 0
            ? <div className="flex-1"><ConfirmDelete label={`Elimina ${picked.size}`} title={chosen.length === 1 ? "Eliminare questo intervento?" : `Eliminare ${chosen.length} interventi?`} body="Vengono eliminati per sempre." run={async () => { const ok = await deleteEntries(chosen); if (ok) { if (chosen.length === items.length) onClose(); else stop(); } return ok; }} /></div>
            : <button type="button" disabled className="inline-flex h-11 flex-1 items-center justify-center gap-2 rounded-full bg-destructive/15 text-sm font-semibold text-destructive opacity-40"><Trash2 className="size-4" aria-hidden="true" />Elimina</button>}
        </div>
      )}
    </div>
  );
}

/**
 * The interventions' archive, built like the photos' one: folded "n giorni · n interventi", open a "Vai al giorno"
 * field, Ripristina tutto, Salva sul telefono (a table), Elimina tutto l'archivio, then folders by day under month
 * headings (each with the date it was archived), opening into ArchivedDay.
 */
function HistoryArchiveBlock({ items, defaultOpen = false }: { items: SourcedEntry[]; defaultOpen?: boolean }) {
  const { signedIn } = useSignedIn();
  const marks = useHistoryArchive();
  const [open, setOpen] = useState(defaultOpen);
  const [day, setDay] = useState("");
  const [shown, setShown] = useState<string | null>(null);
  const days = useMemo(() => groupByDay(items), [items]);
  const isoOf = (at: string) => { const d = new Date(at); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
  const list = day ? days.filter((g) => isoOf(g.items[0]!.at) === day) : days;
  const months: Array<{ name: string; days: typeof days }> = [];
  for (const g of list) {
    const name = new Date(g.items[0]!.at).toLocaleDateString("it-IT", { month: "long", year: "numeric" });
    const last = months[months.length - 1];
    if (last?.name === name) last.days.push(g); else months.push({ name, days: [g] });
  }
  const current = days.find((g) => g.key === shown) ?? null;
  return (
    <div className="rounded-2xl bg-foreground/[0.04]">
      <button type="button" aria-expanded={open} onClick={() => setOpen((o) => !o)} className="flex w-full items-center gap-3 rounded-2xl px-4 py-3.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring">
        <ArchiveIcon kind="interventi" />
        <span className="min-w-0 flex-1"><span className="block text-[15px] font-semibold">Archivio interventi</span><span className="block text-xs text-muted-foreground">{days.length === 1 ? "1 giorno" : `${days.length} giorni`} · {entriesText(items.length)} · {signedIn ? "nell’account" : "su questo dispositivo"}</span><span className="block text-xs tabular-nums text-muted-foreground">{archivedOn(items.map((e) => marks[e.id]), "Archiviati")}</span></span>
        <ChevronDown className={`size-5 shrink-0 text-muted-foreground transition-transform ${open ? "rotate-180" : ""}`} aria-hidden="true" />
      </button>
      {open && (
        <div className="space-y-3 px-3 pb-3">
          <label className="flex items-center gap-2 rounded-xl bg-foreground/[0.06] px-3 py-2 text-sm">
            <CalendarDays className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
            <span className="shrink-0 text-muted-foreground">Vai al giorno</span>
            <input type="date" lang="it" aria-label="Giorno gg/mm/aaaa" value={day} onChange={(e) => { setDay(e.target.value); setShown(null); }} className="min-w-0 flex-1 bg-transparent text-right font-semibold tabular-nums outline-none [color-scheme:dark]" />
            {day && <button type="button" onClick={() => setDay("")} className="shrink-0 text-xs font-semibold text-muted-foreground">Tutti</button>}
          </label>
          {list.length === 0 && <p className="px-1 text-sm text-muted-foreground">Nessun intervento in archivio per quel giorno.</p>}
          {!day && <>
            <button type="button" onClick={() => { restoreHistory(items.map((e) => e.id)); toast.success("Archivio ripristinato: interventi di nuovo nella cronologia"); }}
              className="inline-flex h-10 w-full items-center justify-center gap-2 rounded-full bg-foreground/10 text-sm font-semibold outline-none focus-visible:ring-2 focus-visible:ring-ring">
              <ArchiveRestore className="size-4" aria-hidden="true" />Ripristina tutto · {entriesText(items.length)}
            </button>
            <button type="button" onClick={() => { saveEntries(items, marks, `archivio-interventi-${new Date().toISOString().slice(0, 10)}.csv`); toast.success(`Tabella salvata in Download · ${entriesText(items.length)}`); }}
              className="inline-flex h-10 w-full items-center justify-center gap-2 rounded-full bg-foreground/10 text-sm font-semibold outline-none focus-visible:ring-2 focus-visible:ring-ring">
              <Download className="size-4" aria-hidden="true" />Salva sul telefono · {entriesText(items.length)}
            </button>
            <ConfirmDelete label={`Elimina tutto l’archivio · ${items.length}`} title="Eliminare tutto l’archivio degli interventi?" body={`${entriesText(items.length)} archiviati vengono eliminati per sempre${signedIn ? ", anche dal tuo account" : ""}.`} run={() => deleteEntries(items)} />
          </>}
          {months.map((m) => (
            <div key={m.name}>
              <p className="mb-1.5 px-1 text-xs font-semibold uppercase tracking-[0.08em] text-muted-foreground">{m.name}</p>
              <div className="overflow-hidden rounded-xl bg-foreground/[0.05]">
                {m.days.map((g) => (
                  <Fragment key={g.key}>
                  <button type="button" aria-expanded={shown === g.key} onClick={() => setShown(shown === g.key ? null : g.key)}
                    className="flex w-full items-center gap-3 border-b border-foreground/[0.06] px-3 py-2.5 text-left outline-none last:border-0 focus-visible:bg-foreground/[0.06]">
                    <FolderClosed className="size-5 shrink-0 text-violet-600 dark:text-violet-300" aria-hidden="true" />
                    <span className="min-w-0 flex-1"><span className="block text-[15px] font-semibold tabular-nums">{g.label}</span><span className="block text-xs tabular-nums text-muted-foreground">{archivedOn(g.items.map((e) => marks[e.id]), "Archiviato")}</span></span>
                    <span className="text-right text-xs text-muted-foreground">{entriesText(g.items.length)}</span>
                    <ChevronDown className={`size-4 shrink-0 text-muted-foreground transition-transform ${shown === g.key ? "rotate-180" : ""}`} aria-hidden="true" />
                  </button>
                  {/* The day opens right under its own folder, not at the end of the list. */}
                  {current?.key === g.key && <div className="border-b border-foreground/[0.06] p-2 last:border-0"><ArchivedDay key={current.key} label={current.label} items={current.items} onClose={() => setShown(null)} /></div>}
                  </Fragment>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/**
 * The archive alone, on its own page (/archivio, from Benvenuto's "Archivio · … · tocca per recuperarle"): only the
 * archived photos and videos, already open, never the interventions. Identified, only that profile's project.
 */
export function ArchiveOnly() {
  const proId = useProId();
  const flow: HistoryFlow | undefined = proId ? (proId.kind === "funzionario" ? "piazza" : "vigneto") : undefined;
  const urban = useLabMedia("urban"), vineyard = useLabMedia("vineyard");
  const archive = useMediaArchive();
  useEffect(() => { void currentMedia("urban"); void currentMedia("vineyard"); }, []);
  // The account's files could not be read: said plainly with the reason and a retry, never an empty silence.
  const urbanError = useMediaListError("urban"), vineError = useMediaListError("vineyard");
  const [retrying, setRetrying] = useState(false);
  const retryMedia = async () => { setRetrying(true); try { await Promise.all([refreshMedia("urban"), refreshMedia("vineyard")]); } finally { setRetrying(false); } };
  const inFlow = (f: HistoryFlow) => !flow || f === flow;
  const shots = useMemo<Shot[]>(() => [
    ...urban.map((m): Shot => ({ ...m, flow: "piazza", at: mediaTime(m) })),
    ...vineyard.map((m): Shot => ({ ...m, flow: "vigneto", at: mediaTime(m) })),
  ].filter((s) => inFlow(s.flow) && archive[`${s.flow}-${s.id}`]).sort((a, b) => (b.at ?? 0) - (a.at ?? 0)), [urban, vineyard, archive, flow]); // eslint-disable-line react-hooks/exhaustive-deps
  const keys = Object.keys(archive).filter((k) => inFlow(k.startsWith("vigneto-") ? "vigneto" : "piazza"));
  const { entries: history } = useHistory();
  const hArch = useHistoryArchive();
  const archivedEntries = history.filter((e) => inFlow(e.flow) && hArch[e.id]);
  if (keys.length === 0 && archivedEntries.length === 0) return (
    <div className="flex flex-col items-center gap-3 rounded-2xl bg-foreground/[0.04] px-6 py-10 text-center">
      <Archive className="size-8 text-muted-foreground" aria-hidden="true" />
      <p className="font-semibold">L’archivio è vuoto</p>
      <p className="text-sm text-muted-foreground">Gli interventi, le foto e i video che archivi dalla cronologia finiscono qui, divisi per giorno.</p>
    </div>
  );
  const is431 = (e: string | null) => Boolean(e && (e.includes("431") || /header/i.test(e)));
  const hasUrbanError = urbanError && !is431(urbanError);
  const hasVineError = vineError && !is431(vineError);
  return (
    <div className="space-y-3">
      {(hasUrbanError || hasVineError) && keys.length > 0 && (
        <div role="alert" className="flex items-center gap-3 rounded-2xl bg-amber-500/10 px-4 py-3 text-sm ring-1 ring-amber-500/30">
          <span className="flex-1">Non riesco a leggere le foto e i video del tuo account</span>
          <button type="button" onClick={() => void retryMedia()} disabled={retrying} className="h-9 shrink-0 rounded-full bg-foreground/10 px-3 text-sm font-semibold disabled:opacity-60">{retrying ? "Riprovo…" : "Riprova"}</button>
        </div>
      )}
      {archivedEntries.length > 0 && <HistoryArchiveBlock items={archivedEntries} defaultOpen />}
      {keys.length > 0 && <ArchiveBlock shots={shots} keys={keys} defaultOpen />}
    </div>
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

type Filter = "tutti" | HistoryFlow;
const FILTERS = [
  { id: "tutti", label: "Tutti", icon: History },
  { id: "piazza", label: "Piazza", icon: Building2 },
  { id: "vigneto", label: "Vigneto", icon: Grape },
] as const;
const OF: Record<HistoryFlow, string> = { piazza: "della piazza", vigneto: "del vigneto" };
/** On Benvenuto: the latest interventions and photos only; the Cronologia page shows them all. */
const COMPACT_DAYS = 5, COMPACT_SHOTS = 12;

/**
 * The history of the interventions (and the photos and videos of the simulations), shared by Benvenuto (compact: the
 * latest few, then "Apri la cronologia") and the Cronologia page (all of it, filtered by place, with "Cancella cronologia").
 * Each entry offers "Apri", which opens it on its own page to read (/cronologia/$id). Signed in it lives in the account, otherwise on this device.
 */
/**
 * The Cronologia page, redrawn (asked: simpler and more intuitive). One list of days, newest first, a card per day:
 * its interventions as plain rows with Riprendi, Dettagli and the bin always in view, and under them a strip of the
 * day's photos and videos (a tap opens the viewer, "Storia" plays the whole day). On top, one row of filters: Tutto,
 * Interventi and each kind of photo. The archives stay at the foot, closed.
 */
function InterventionLine({ e }: { e: SourcedEntry }) {
  const navigate = useNavigate();
  const w = whenOf(e);
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const resume = () => {
    if (!e.mix) return;
    reopenHistory(e.mix, w);
    openSimTab(e.flow === "piazza" ? "urban" : "vineyard", "simula");
    toast.success("Intervento ripreso nella simulazione", { description: plainText(e) });
    void navigate({ to: e.flow === "piazza" ? "/urbano" : "/vigneto" });
  };
  return (
    <li className="py-3 first:pt-1 last:pb-1">
      <div className="flex items-start gap-3">
        <span className="w-12 shrink-0 pt-0.5 text-sm font-semibold tabular-nums text-muted-foreground">{time(e)}</span>
        <span className="min-w-0 flex-1">
          <span className="block break-words text-[15px] font-medium leading-snug">{plainText(e)}</span>
          <span className="mt-0.5 block text-xs text-muted-foreground">{w ? `${SEASON_LABEL[w.season]}, ${whenClock(w)}` : "Stagione e ora non registrate"}</span>
        </span>
      </div>
      {asking ? (
        <div role="alertdialog" aria-label="Eliminare questo intervento?" className="ml-[3.75rem] mt-2.5 rounded-xl bg-destructive/10 p-3 text-sm sm:max-w-md">
          <p className="font-semibold">Eliminare questo intervento?</p>
          <p className="mt-0.5 text-muted-foreground">Viene eliminato per sempre.</p>
          <div className="mt-2.5 flex gap-2">
            <button type="button" onClick={() => setAsking(false)} disabled={busy} className="h-10 flex-1 rounded-full bg-foreground/[0.08] font-semibold">Annulla</button>
            <button type="button" disabled={busy} onClick={async () => { setBusy(true); const ok = await deleteEntries([e]); setBusy(false); if (ok) setAsking(false); }}
              className="inline-flex h-10 flex-1 items-center justify-center gap-1.5 rounded-full bg-destructive font-semibold text-white disabled:opacity-60"><Trash2 className="size-4" aria-hidden="true" />{busy ? "Elimino…" : "Elimina"}</button>
          </div>
        </div>
      ) : (
        <div className="ml-[3.75rem] mt-2.5 flex items-center gap-2">
          {e.mix && <button type="button" onClick={resume} className="inline-flex h-10 items-center gap-1.5 rounded-full bg-white px-4 text-sm font-semibold text-black outline-none focus-visible:ring-2 focus-visible:ring-ring"><Play className="size-4" aria-hidden="true" />Riprendi</button>}
          <Link to="/cronologia/$id" params={{ id: e.id }} className="inline-flex h-10 items-center rounded-full bg-foreground/[0.08] px-4 text-sm font-semibold outline-none hover:bg-foreground/[0.12] focus-visible:ring-2 focus-visible:ring-ring">Dettagli</Link>
          <button type="button" onClick={() => setAsking(true)} aria-label="Elimina l’intervento" title="Elimina l’intervento"
            className="ml-auto grid size-11 shrink-0 place-items-center rounded-full bg-destructive/15 text-destructive outline-none hover:bg-destructive/25 focus-visible:ring-2 focus-visible:ring-ring"><Trash2 className="size-5" aria-hidden="true" /></button>
        </div>
      )}
    </li>
  );
}

/** How many photos a day card shows before the "+n" tile (two rows of four on phones, one row of eight wider). */
const PREVIEW = 8;
function DayCard({ dayKeyOf, items, shots }: { dayKeyOf: string; items: SourcedEntry[]; shots: Shot[] }) {
  const [viewing, setViewing] = useState<number | null>(null);
  const [allShown, setAllShown] = useState(false);
  const at = new Date(dayKeyOf).getTime();
  const counts = [items.length ? entriesText(items.length) : "", shots.length ? photosText(shots.length) : ""].filter(Boolean).join(" · ");
  return (
    <section className="min-w-0 rounded-3xl bg-card/80 p-4 ring-1 ring-foreground/10 sm:p-5" aria-label={dayWord(at)}>
      <header className="mb-1 flex items-baseline justify-between gap-3">
        <h4 className="text-lg font-semibold capitalize">{dayWord(at)}</h4>
        <span className="shrink-0 text-xs text-muted-foreground">{counts}</span>
      </header>
      {items.length > 0 && <ul className="divide-y divide-foreground/10">{items.map((e) => <InterventionLine key={e.id} e={e} />)}</ul>}
      {shots.length > 0 && (
        <div className={cn("space-y-2", items.length > 0 && "mt-3 border-t border-foreground/10 pt-3")}>
          <div className="flex items-center justify-between">
            <span className="text-sm font-semibold">Foto e video</span>
            <button type="button" onClick={() => setViewing(0)} className="inline-flex h-9 items-center gap-1.5 rounded-full bg-foreground/[0.08] px-3.5 text-sm font-semibold outline-none hover:bg-foreground/[0.12] focus-visible:ring-2 focus-visible:ring-ring"><Play className="size-4" aria-hidden="true" />Storia</button>
          </div>
          {/* A grid, not a strip (asked: a day can have a hundred and more): the first ones, then a tile "+n" that opens
              them all in place; "Mostra meno" folds them again. */}
          <div className="grid grid-cols-4 gap-1.5 sm:grid-cols-8">
            {(allShown ? shots : shots.slice(0, PREVIEW - (shots.length > PREVIEW ? 1 : 0))).map((x, i) => (
              <button key={`${x.flow}-${x.id}`} type="button" onClick={() => setViewing(i)} aria-label={`Apri ${x.kind === "video" ? "il video" : "la foto"} ${i + 1} di ${shots.length}`}
                className="relative aspect-square overflow-hidden rounded-xl bg-foreground/[0.08] outline-none focus-visible:ring-2 focus-visible:ring-ring">
                <ShotMedia s={x} />
                {x.kind === "video" && <span className="absolute inset-0 grid place-items-center"><Play className="size-6 text-white drop-shadow" aria-hidden="true" /></span>}
                <KindDot s={x} />
              </button>
            ))}
            {!allShown && shots.length > PREVIEW && (
              <button type="button" onClick={() => setAllShown(true)} aria-label={`Mostra tutte le ${shots.length} foto e video`}
                className="relative grid aspect-square place-items-center overflow-hidden rounded-xl bg-foreground/[0.08] text-center outline-none hover:bg-foreground/[0.12] focus-visible:ring-2 focus-visible:ring-ring">
                <span><span className="block text-xl font-bold tabular-nums">+{shots.length - (PREVIEW - 1)}</span><span className="block text-[11px] text-muted-foreground">Mostra tutte</span></span>
              </button>
            )}
          </div>
          {allShown && shots.length > PREVIEW && <button type="button" onClick={() => setAllShown(false)} className="text-sm font-semibold text-muted-foreground outline-none hover:text-foreground focus-visible:underline">Mostra meno</button>}
        </div>
      )}
      {viewing !== null && <StoryPlayer shots={shots} start={viewing} onClose={() => setViewing(null)} />}
    </section>
  );
}

function DaysView({ entries, shots, show, limit }: { entries: SourcedEntry[]; shots: Shot[]; show: LineShow; limit?: number }) {
  const days = useMemo(() => {
    const map = new Map<string, { items: SourcedEntry[]; shots: Shot[] }>();
    const day = (k: string) => { let d = map.get(k); if (!d) { d = { items: [], shots: [] }; map.set(k, d); } return d; };
    if (show === "tutto" || show === "interventi") for (const e of sortNewest(entries)) day(dayKey(Date.parse(e.at))).items.push(e);
    if (show !== "interventi") for (const x of [...(show === "tutto" ? shots : shots.filter((y) => shotTag(y) === show))].sort((a, b) => (a.at ?? 0) - (b.at ?? 0))) day(dayKey(x.at ?? 0)).shots.push(x);
    const all = [...map.entries()].sort((a, b) => (a[0] < b[0] ? 1 : -1));
    return limit ? all.slice(0, limit) : all;
  }, [entries, shots, show, limit]);
  if (!days.length) return <p className="px-1 py-6 text-center text-sm text-muted-foreground">Niente da mostrare con questo filtro.</p>;
  return <div className="history-days grid grid-cols-[minmax(0,1fr)] gap-4">{days.map(([k, d]) => <DayCard key={k} dayKeyOf={k} items={d.items} shots={d.shots} />)}</div>;
}

export function HistoryBlock({ compact = false, flow: asked }: { compact?: boolean; flow?: HistoryFlow }) {
  const { entries: all, otherOffices, offices, where, loading, failed, reload } = useHistory();
  const officeScope = useOfficeScope();
  // Identified, the history is that profile's project only: the piazza for the municipal officer, the vineyard for the agronomist.
  const proId = useProId();
  // With no profile (a guest), the branch of the simulation last opened: never the two mixed.
  const [last, setLast] = useState<HistoryFlow>("piazza");
  useEffect(() => { setLast(getLastSection()); }, []);
  const flow: HistoryFlow = asked ?? (proId ? (proId.kind === "funzionario" ? "piazza" : "vigneto") : last);
  const [chosen, setFilter] = useState<Filter>("tutti");
  const filter = (flow ?? chosen) as Filter;
  // Only the full page without a profile has the filter to swipe: otherwise the swipe listens to a ref that stays empty.
  const area = useRef<HTMLDivElement>(null), none = useRef<HTMLDivElement>(null);
  const swipe = useTabSwipe(FILTERS.map((f) => f.id), filter, setFilter, compact || flow ? none : area);
  const [confirm, setConfirm] = useState(false);
  const [clearing, setClearing] = useState(false);
  // On the Cronologia page the photos and videos can be seen one kind at a time.
  const [shotFilter, setShotFilter] = useState<ShotKind | "tutti">("tutti");
  // Per gruppo by default (the simulation's groups, whole even when loaded over several days), kept on this device.
  const [pileView, setPileView] = useState<PileView>("gruppo");
  useEffect(() => { try { if (localStorage.getItem(PILE_VIEW_KEY) === "giorno") setPileView("giorno"); } catch { /* default */ } }, []);
  const choosePileView = (v: PileView) => { setPileView(v); try { localStorage.setItem(PILE_VIEW_KEY, v); } catch { /* this time only */ } };
  // Linea del tempo (photos among the interventions, by label) or Pile di foto, kept on this device.
  const [lineView, setLineView] = useState<LineView>("linea");
  useEffect(() => { try { const v = localStorage.getItem(LINE_VIEW_KEY); if (v === "pile" || v === "calendario" || v === "storie") setLineView(v); } catch { /* default */ } }, []);
  const chooseLineView = (v: LineView) => { setLineView(v); try { localStorage.setItem(LINE_VIEW_KEY, v); } catch { /* this time only */ } };
  const [show, setShow] = useState<LineShow>("tutto");
  const numbers = useGroupNumbers();
  useEffect(() => { setConfirm(false); }, [filter]);
  const urban = useLabMedia("urban"), vineyard = useLabMedia("vineyard");
  const archive = useMediaArchive();
  const hArch = useHistoryArchive();
  useEffect(() => { void currentMedia("urban"); void currentMedia("vineyard"); }, []);
  // The account's files could not be read: said plainly with the reason and a retry, never an empty silence.
  const urbanError = useMediaListError("urban"), vineError = useMediaListError("vineyard");
  const is431 = (e: string | null) => Boolean(e && (e.includes("431") || /header/i.test(e)));
  const hasUrbanError = urbanError && !is431(urbanError);
  const hasVineError = vineError && !is431(vineError);
  const [retrying, setRetrying] = useState(false);
  const retryMedia = async () => { setRetrying(true); try { await Promise.all([refreshMedia("urban"), refreshMedia("vineyard")]); } finally { setRetrying(false); } };
  const allShots = useMemo<Shot[]>(() => [
    ...urban.map((m): Shot => ({ ...m, flow: "piazza", at: mediaTime(m) })),
    ...vineyard.map((m): Shot => ({ ...m, flow: "vigneto", at: mediaTime(m) })),
  ].sort((a, b) => (b.at ?? 0) - (a.at ?? 0)), [urban, vineyard]);
  // One project only with a profile (or on the dashboard); otherwise everything on Benvenuto and the filter tab on the Cronologia page.
  const shownIn = (f: Filter) => (fl: HistoryFlow) => (flow ? fl === flow : compact || f === "tutti" || f === fl);
  // Archived interventions leave the day cards for their own archive.
  const entries = all.filter((e) => shownIn(filter)(e.flow) && !hArch[e.id]);
  // The photos and interventions of one filter tab: the open one, and the one peeking beside it while swiping.
  const list = (f: Filter) => {
    const shown = shownIn(f);
    const inTabAll = all.filter((e) => shown(e.flow));
    const inTab = inTabAll.filter((e) => !hArch[e.id]);
    const archivedEntries = inTabAll.filter((e) => hArch[e.id]);
    const inFlow = allShots.filter((s) => shown(s.flow));
    const shots = inFlow.filter((s) => !archive[`${s.flow}-${s.id}`]);
    const archivedAll = inFlow.filter((s) => archive[`${s.flow}-${s.id}`]);
    const archivedShots = compact ? [] : archivedAll;
    // Every archived key of this tab, even for files not loaded (yet) on this device, so the archive can always be restored.
    const archKeys = Object.keys(archive).filter((k) => shown(k.startsWith("vigneto-") ? "vigneto" : "piazza"));
    const groups = compact ? groupByDay(inTab).slice(0, COMPACT_DAYS) : groupByDay(inTab);
    const ofKind = compact || shotFilter === "tutti" ? shots : shots.filter((s) => shotKind(s) === shotFilter);
    const visibleShots = compact ? shots.slice(0, COMPACT_SHOTS) : ofKind;
    const activeError = (flow !== "vigneto" && hasUrbanError) ? urbanError : (flow !== "piazza" && hasVineError) ? vineError : null;
    // Calendario and Storie: the photos alone (filtered by label), by day; Benvenuto and the dashboard have them too (no Pile there).
    const photoMode = lineView === "calendario" || lineView === "storie";
    const line = compact ? !photoMode : lineView === "linea";
    const tagged = show === "interventi" ? [] : show === "tutto" ? shots : shots.filter((x) => shotTag(x) === show);
    // The time line: interventions and stops of photos by day, filtered by label.
    const lineShots = !line || show === "interventi" ? [] : show === "tutto" ? shots : shots.filter((x) => shotTag(x) === show);
    const lineEntries = line && (show === "tutto" || show === "interventi") ? inTab : [];
    const lineDays = (() => {
      if (!line) return [];
      const days = new Map<string, { items: SourcedEntry[]; moments: Moment<Shot>[] }>();
      const day = (k: string) => { let d = days.get(k); if (!d) { d = { items: [], moments: [] }; days.set(k, d); } return d; };
      for (const e of sortNewest(lineEntries)) day(dayKey(Date.parse(e.at))).items.push(e);
      for (const m of momentsOf(lineShots)) day(dayKey(m.at)).moments.push(m);
      return [...days.entries()].sort((a, b) => (a[0] < b[0] ? 1 : -1)).map(([key, d]) => ({ key, ...d }));
    })();
    if (!compact) return (
      <>
        {(shots.length > 0 || inTab.length > 0) && <TagPills shots={shots} entries={inTab.length} value={show} onChange={setShow} />}
        {activeError && (
          <div role="alert" className="flex items-center gap-3 rounded-2xl bg-amber-500/10 px-4 py-3 text-sm ring-1 ring-amber-500/30">
            <span className="flex-1">Non riesco a leggere le foto e i video del tuo account<span className="block text-xs text-muted-foreground">{activeError} · riprovo da solo tra poco</span></span>
            <button type="button" onClick={() => void retryMedia()} disabled={retrying} className="h-9 shrink-0 rounded-full bg-foreground/10 px-3 text-sm font-semibold disabled:opacity-60">{retrying ? "Riprovo…" : "Riprova"}</button>
          </div>
        )}
        {shots.length === 0 && inTab.length === 0 ? (
          <DashCard className="flex flex-col items-center gap-2 py-8 text-center">
            <History className="size-7 text-muted-foreground" aria-hidden="true" />
            <p className="text-[15px] font-medium">{loading ? "Carico la cronologia…" : archivedEntries.length ? "Gli interventi sono tutti nell’archivio" : "Ancora nessun intervento"}</p>
            {!loading && !archivedEntries.length && <p className="max-w-xs text-sm text-muted-foreground">Quando cambi alberi, aiuole, ombra o irrigazione nella simulazione, ogni modifica viene salvata in automatico e la trovi qui, con foto e video.</p>}
          </DashCard>
        ) : <DaysView entries={inTab} shots={shots} show={show} />}
        {/* Everything at once, at the foot: archive (kept, can be brought back) or delete for good. */}
        {shots.length > 1 && show !== "interventi" && (
          <div className="grid gap-2 sm:grid-cols-2">
            <ArchiveAll shots={show === "tutto" ? shots : shots.filter((x) => shotTag(x) === show)} kind="tutti" />
            <DeleteAllShots shots={show === "tutto" ? shots : shots.filter((x) => shotTag(x) === show)} />
          </div>
        )}
        {archKeys.length > 0 && <ArchiveBlock shots={archivedShots} keys={archKeys} />}
        {archivedEntries.length > 0 && <HistoryArchiveBlock items={archivedEntries} />}
      </>
    );
    // Benvenuto and the dashboard: the same day cards, only the latest days, then "Apri la cronologia" (below).
    if (compact) return (
      <>
        {(shots.length > 0 || inTab.length > 0) && <TagPills shots={shots} entries={inTab.length} value={show} onChange={setShow} />}
        {shots.length === 0 && inTab.length === 0 ? (
          <DashCard className="flex flex-col items-center gap-2 py-8 text-center">
            <History className="size-7 text-muted-foreground" aria-hidden="true" />
            <p className="text-[15px] font-medium">{loading ? "Carico la cronologia…" : "Ancora nessun intervento"}</p>
          </DashCard>
        ) : <DaysView entries={inTab} shots={shots} show={show} limit={3} />}
        {archivedEntries.length > 0 && (
          <Link to="/archivio" onClick={() => rememberBack("/archivio")} className="flex items-center gap-3 rounded-2xl bg-foreground/[0.04] px-4 py-3 outline-none focus-visible:ring-2 focus-visible:ring-ring">
            <ArchiveIcon kind="interventi" small />
            <span className="flex-1 text-sm"><span className="font-semibold">Archivio interventi</span><span className="text-muted-foreground"> · {entriesText(archivedEntries.length)} · tocca per recuperarli</span></span>
            <ArrowRight className="size-4 text-muted-foreground" aria-hidden="true" />
          </Link>
        )}
        {archKeys.length > 0 && (
          <Link to="/archivio" onClick={() => rememberBack("/archivio")} className="flex items-center gap-3 rounded-2xl bg-foreground/[0.04] px-4 py-3 outline-none focus-visible:ring-2 focus-visible:ring-ring">
            <ArchiveIcon kind="foto" small />
            <span className="flex-1 text-sm"><span className="font-semibold">Archivio foto e video</span><span className="text-muted-foreground"> · {archivedAll.length ? countText(archivedAll) : `${archKeys.length} file`} · tocca per recuperarle</span></span>
            <ArrowRight className="size-4 text-muted-foreground" aria-hidden="true" />
          </Link>
        )}
      </>
    );
    return (
      <>
        {(shots.length > 0 || inTab.length > 0) && (
          <div className="space-y-2">
            {shots.length > 0 && <LineViewSwitch value={compact && lineView === "pile" ? "linea" : lineView} onChange={chooseLineView} compact={compact} />}
            {(line || photoMode) && shots.length > 0 && <TagPills shots={shots} entries={inTab.length} value={show} onChange={setShow} />}
          </div>
        )}
        {activeError && (
          <div role="alert" className="flex items-center gap-3 rounded-2xl bg-amber-500/10 px-4 py-3 text-sm ring-1 ring-amber-500/30">
            <span className="flex-1">Non riesco a leggere le foto e i video del tuo account<span className="block text-xs text-muted-foreground">{activeError} · riprovo da solo tra poco</span></span>
            <button type="button" onClick={() => void retryMedia()} disabled={retrying} className="h-9 shrink-0 rounded-full bg-foreground/10 px-3 text-sm font-semibold disabled:opacity-60">{retrying ? "Riprovo…" : "Riprova"}</button>
          </div>
        )}
        {shots.length > 0 && !line && !photoMode && (
          <div className="space-y-2">
            <h3 className="px-1 text-sm font-medium text-muted-foreground">Foto e video{compact && shots.length > visibleShots.length ? ` · ultimi ${visibleShots.length} di ${shots.length}` : ` · ${countText(shots)}`}</h3>
            {!compact && <KindPills shots={shots} value={shotFilter} onChange={setShotFilter} />}
            {!compact && <PileViewSwitch value={pileView} onChange={choosePileView} />}
            {!compact && <ArchiveAll shots={visibleShots} kind={shotFilter} />}
            {!compact && <DeleteAllShots shots={visibleShots} />}
            <PhotoPiles shots={visibleShots} by={compact ? "giorno" : pileView} />
          </div>
        )}
        {!compact && archKeys.length > 0 && <ArchiveBlock shots={archivedShots} keys={archKeys} />}
        {!compact && archivedEntries.length > 0 && <HistoryArchiveBlock items={archivedEntries} />}
        {compact && archivedEntries.length > 0 && (
          <Link to="/archivio" onClick={() => rememberBack("/archivio")} className="flex items-center gap-3 rounded-2xl bg-foreground/[0.04] px-4 py-3 outline-none focus-visible:ring-2 focus-visible:ring-ring">
            <ArchiveIcon kind="interventi" small />
            <span className="flex-1 text-sm"><span className="font-semibold">Archivio interventi</span><span className="text-muted-foreground"> · {entriesText(archivedEntries.length)} · tocca per recuperarli</span></span>
            <ArrowRight className="size-4 text-muted-foreground" aria-hidden="true" />
          </Link>
        )}
        {compact && archKeys.length > 0 && (
          <Link to="/archivio" onClick={() => rememberBack("/archivio")} className="flex items-center gap-3 rounded-2xl bg-foreground/[0.04] px-4 py-3 outline-none focus-visible:ring-2 focus-visible:ring-ring">
            <ArchiveIcon kind="foto" small />
            <span className="flex-1 text-sm"><span className="font-semibold">Archivio foto e video</span><span className="text-muted-foreground"> · {archivedAll.length ? countText(archivedAll) : `${archKeys.length} file`} · tocca per recuperarle</span></span>
            <ArrowRight className="size-4 text-muted-foreground" aria-hidden="true" />
          </Link>
        )}
        {photoMode && !compact && tagged.length > 0 && <DeleteAllShots shots={tagged} />}
        {photoMode && (lineView === "calendario"
          ? <CalendarView shots={tagged} entries={show === "tutto" || show === "interventi" ? inTab : []} />
          : <StoriesView shots={tagged} />)}
        {line ? (lineDays.length > 0 ? compact ? lineDays.slice(0, COMPACT_DAYS).map((d) => {
          const [y, mo, da] = d.key.split("-");
          return <DayTab key={d.key} label={`${da}/${mo}/${y}`} items={d.items} moments={d.moments} numbers={numbers} />;
        }) : (
          <div className="space-y-5 lg:grid lg:grid-cols-2 lg:items-start lg:gap-6 lg:space-y-0">{lineDays.map((d) => <TimelineDay key={d.key} items={d.items} moments={d.moments} numbers={numbers} />)}</div>
        ) : show !== "tutto" ? (
          <p className="px-1 py-6 text-center text-sm text-muted-foreground">Niente da mostrare con questa etichetta.</p>
        ) : null) : null}
        {photoMode ? null : line && lineDays.length > 0 ? null : line && show !== "tutto" ? null : groups.length === 0 ? visibleShots.length > 0 ? null : (
          <DashCard className="flex flex-col items-center gap-2 py-8 text-center">
            <History className="size-7 text-muted-foreground" aria-hidden="true" />
            <p className="text-[15px] font-medium">{loading ? "Carico la cronologia…" : archivedEntries.length ? "Gli interventi sono tutti nell’archivio" : f === "tutti" ? "Ancora nessun intervento" : `Ancora nessun intervento ${f === "piazza" ? "nella piazza" : "nel vigneto"}`}</p>
            {!loading && !archivedEntries.length && <p className="max-w-xs text-sm text-muted-foreground">Quando cambi alberi, aiuole, ombra o irrigazione nella simulazione, ogni modifica viene salvata in automatico e la trovi qui, con foto e video.</p>}
          </DashCard>
        ) : compact ? groups.map((g) => <DayTab key={g.key} label={g.label} items={g.items} />) : (
          // Wide tablets and desktops: the days two by two.
          <div className="space-y-5 lg:grid lg:grid-cols-2 lg:items-start lg:gap-6 lg:space-y-0">{groups.map((g) => <TimelineDay key={g.key} items={g.items} />)}</div>
        )}
      </>
    );
  };
  const more = compact && (entries.length > 0 || allShots.length > COMPACT_SHOTS);
  const clear = async () => {
    setClearing(true);
    // The archive is kept: with archived entries in this tab only the others go.
    // Only the shown entries go when the archive or other offices' entries are kept.
    const keepArchive = all.some((e) => shownIn(filter)(e.flow) && hArch[e.id]) || (officeScope !== "all" && otherOffices > 0);
    const ok = keepArchive ? await removeHistory(entries.map((e) => e.id)) : await clearHistory(filter === "tutti" ? undefined : filter);
    setClearing(false);
    setConfirm(false);
    reload();
    if (ok) toast.success(filter === "tutti" ? "Cronologia cancellata" : `Cronologia ${OF[filter]} cancellata`);
    else toast.error("Cancellata da questo dispositivo, non dal tuo account: riprova più tardi");
  };
  return (
    <DashSection title={flow ? `Cronologia ${flow === "piazza" ? "della piazza" : "del vigneto"}` : compact ? "Cronologia" : "Tutti gli interventi"} hint={where === "account" ? (all.some((e) => e.source === "device") ? "Account e questo dispositivo" : "Salvata nel tuo account") : "Salvata su questo dispositivo"}>
      <div ref={area} className="space-y-3">
      {!compact && !flow && <TabRow label="Luogo" items={FILTERS} value={filter} onChange={(v) => setFilter(v as Filter)} />}
      {/* A municipal officer: the interventions of the office in use, or of every office of the account. */}
      {proId?.kind === "funzionario" && flow !== "vigneto" && <OfficeScopePills value={officeScope} office={proId.office} offices={offices} />}
      {/* Tutti · Piazza · Vigneto turn with a sideways swipe on the list, like the tutorial's screens. */}
      <div ref={swipe.ref} style={swipe.style} className="relative space-y-3">
      {failed && <DashCard><p className="text-sm text-muted-foreground">Non riesco a leggere la cronologia del tuo account. Vedi solo quella di questo dispositivo.</p></DashCard>}
      {list(filter)}
      {more && (
        <Link to="/cronologia" data-guide="open-history" onClick={() => rememberBack("/cronologia")} className="flex h-12 items-center justify-center gap-2 rounded-full bg-foreground text-sm font-semibold text-background outline-none focus-visible:ring-2 focus-visible:ring-ring">
          Apri la cronologia{entries.length > 0 ? ` · ${entries.length} ${entries.length === 1 ? "intervento" : "interventi"}` : ""}<ArrowRight className="size-4" aria-hidden="true" />
        </Link>
      )}
      {!compact && entries.length > 0 && (
        // Only where this tab lists interventions, and it empties just those (all of them on Tutti).
        // Asks once in place (no browser dialog): the account's history is gone for good.
        <div className="flex flex-wrap items-center justify-center gap-2 pt-2" role={confirm ? "alertdialog" : undefined} aria-label={confirm ? "Cancellare la cronologia?" : undefined}>
          {confirm ? (
            <>
              <span className="w-full text-center text-sm text-muted-foreground">{`Cancello ${filter === "tutti" ? "tutta la cronologia" : `la cronologia ${OF[filter]}`}${where === "account" ? ", anche dal tuo account" : " di questo dispositivo"}?`}</span>
              <button type="button" onClick={() => setConfirm(false)} disabled={clearing} className="inline-flex h-10 items-center rounded-full bg-foreground/[0.08] px-4 text-sm font-semibold outline-none focus-visible:ring-2 focus-visible:ring-ring">Annulla</button>
              <button type="button" onClick={() => void clear()} disabled={clearing} className="inline-flex h-10 items-center gap-1.5 rounded-full bg-danger px-4 text-sm font-semibold text-danger-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60">
                <Trash2 className="size-4" aria-hidden="true" />{clearing ? "Cancello…" : "Cancella"}
              </button>
            </>
          ) : (
            <>
            <ArchiveAllEntries items={entries} />
            <button type="button" data-guide="clear-history" onClick={() => setConfirm(true)} className="inline-flex h-10 items-center gap-1.5 rounded-full px-4 text-sm font-semibold text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring">
              <Trash2 className="size-4" aria-hidden="true" />{filter === "tutti" ? "Cancella cronologia" : "Cancella"}
            </button>
            </>
          )}
        </div>
      )}
      {swipe.peek && <div aria-hidden="true" className="!mt-0 space-y-3" style={peekStyle(swipe.peekSide, swipe.peekTop)}>{list(swipe.peek)}</div>}
      </div>
      </div>
    </DashSection>
  );
}
