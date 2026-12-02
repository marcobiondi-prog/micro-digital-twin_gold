import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import { toast } from "sonner";
import { ChevronDown, Archive, ArchiveRestore, ArrowRight, Check, History, Images, ListChecks, Copy, MoreHorizontal, Play, RotateCcw, Trash2, Users, X } from "lucide-react";
import { rememberBack } from "@/lib/back-to";
import { supabase } from "@/integrations/supabase/client";
import { getLastSection } from "@/lib/last-section";
import { useProId } from "@/lib/use-pro-id";
import { cn } from "@/lib/utils";
import { removeHistory, reopenHistory, useHistory, useOfficeScope } from "@/lib/use-history";
import { archiveHistory, restoreHistory, useHistoryArchive } from "@/models/history-archive";
import { archiveMedia, restoreMedia, useMediaArchive } from "@/models/media-archive";
import { currentMedia, removeMedia, useLabMedia } from "@/models/lab-media-store";
import { mediaTime } from "@/models/media-time";
import { SEASON_LABEL } from "@/models/season-climate";
import { SHOT_TAGS, shotTag, type ShotTag } from "@/models/shot-kind";
import { dayKey } from "@/models/shot-moments";
import { whenClock, whenOf, type HistoryFlow, type SourcedEntry } from "@/models/intervention-history";
import { openSimTab } from "@/views/v8/console";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { KindDot, OfficeScopePills, ShotMedia, StoryPlayer, dayWord, plainText, type Shot } from "@/views/v10/HistoryBlock";

/**
 * Cronologia and Archivio, redrawn from scratch (asked: simpler and more intuitive).
 *
 * One page, two tabs: Interventi and Foto e video, never mixed. The Archivio is the same page with the archived ones
 * (Ripristina instead of Archivia). Each intervention is a row: time, what was done, season and hour, Riprendi and a ⋯
 * menu (Dettagli, Archivia, Elimina). The photos are a gallery by day; a tap opens the viewer, "Storia" plays the day,
 * "Seleziona" chooses several to archive or delete together. Benvenuto and the dashboard show a short summary.
 */
type Tab = "interventi" | "foto";
const entriesText = (n: number) => (n === 1 ? "1 intervento" : `${n} interventi`);
const shotsText = (n: number) => (n === 1 ? "1 foto o video" : `${n} foto e video`);
const timeOf = (iso: string) => new Date(iso).toLocaleTimeString("it-IT", { hour: "2-digit", minute: "2-digit" });
const keyOf = (s: Shot) => `${s.flow}-${s.id}`;
/** Who an intervention was made with (a shared project), if anyone: their first names. */
/** A colleague's intervention (made by someone else in a shared project): their first name. */
const authorOf = (e: SourcedEntry, me: string | null): string | null => { const c = (e.mix as { coop?: { uid?: string; by?: string } | null } | null | undefined)?.coop; return c?.uid && me && c.uid !== me ? c.by || "Collaboratore" : null; };
/** An intervention made on the personal copy of a left project (Carta lucida): whose project it came from. */
const copyOf = (e: SourcedEntry): { owner: string; name: string } | null => (e.mix as { copy?: { owner: string; name: string } | null } | null | undefined)?.copy ?? null;
const coopOf = (e: SourcedEntry): string[] | null => { const w = (e.mix as { coop?: { with?: string[] } | null } | null | undefined)?.coop?.with; return w && w.length ? w : null; };
/** The photos of a day shown before "Mostra tutte" (about two rows on a computer). */
const DAY_PREVIEW = 20;

/** The signed-in account's id (to tell one's own interventions from a colleague's). */
let myIdCache: string | null = null;
function useMyId(): string | null {
  const [id, setId] = useState<string | null>(myIdCache);
  useEffect(() => { void supabase.auth.getSession().then(({ data }) => { myIdCache = data.session?.user.id ?? null; setId(myIdCache); }); }, []);
  return id;
}

/** Everything the two pages and the summary read: the project's interventions and photos, live and archived. */
function useChronicle(asked?: HistoryFlow) {
  const { entries: all, offices, where, loading, failed } = useHistory();
  const proId = useProId();
  const [last, setLast] = useState<HistoryFlow>("piazza");
  useEffect(() => { setLast(getLastSection()); }, []);
  const flow: HistoryFlow = asked ?? (proId ? (proId.kind === "funzionario" ? "piazza" : "vigneto") : last);
  const urban = useLabMedia("urban"), vineyard = useLabMedia("vineyard");
  useEffect(() => { void currentMedia("urban"); void currentMedia("vineyard"); }, []);
  const mArch = useMediaArchive(), hArch = useHistoryArchive();
  return useMemo(() => {
    const mine = all.filter((e) => e.flow === flow);
    const media = flow === "piazza" ? urban : vineyard;
    const shots: Shot[] = media.map((m): Shot => ({ ...m, flow, at: mediaTime(m) })).sort((a, b) => (b.at ?? 0) - (a.at ?? 0));
    return {
      flow, proId, offices, where, loading, failed,
      entries: mine.filter((e) => !hArch[e.id]).sort((a, b) => Date.parse(b.at) - Date.parse(a.at)),
      archivedEntries: mine.filter((e) => hArch[e.id]).sort((a, b) => Date.parse(b.at) - Date.parse(a.at)),
      shots: shots.filter((s) => !mArch[keyOf(s)]),
      archivedShots: shots.filter((s) => mArch[keyOf(s)]),
    };
  }, [all, flow, proId, offices, where, loading, failed, urban, vineyard, mArch, hArch]);
}

/** One confirm for every deletion, the same everywhere: what goes, that it cannot come back, and the archive as the safe way. */
function ConfirmDelete({ open, what, onCancel, onConfirm }: { open: boolean; what: string; onCancel: () => void; onConfirm: () => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o && !busy) onCancel(); }}>
      <DialogContent className="max-w-sm gap-3 rounded-3xl border-foreground/15 bg-card p-6">
        <DialogTitle>Eliminare {what}?</DialogTitle>
        <DialogDescription>Viene eliminato per sempre, anche dal tuo account. Per tenerlo da parte usa Archivia.</DialogDescription>
        <div className="mt-2 flex gap-2">
          <button type="button" onClick={onCancel} disabled={busy} className="h-11 flex-1 rounded-full bg-foreground/[0.08] text-sm font-semibold">Annulla</button>
          <button type="button" disabled={busy} onClick={async () => { setBusy(true); try { await onConfirm(); } finally { setBusy(false); } }}
            className="inline-flex h-11 flex-1 items-center justify-center gap-1.5 rounded-full bg-destructive text-sm font-semibold text-white disabled:opacity-60"><Trash2 className="size-4" aria-hidden="true" />{busy ? "Elimino…" : "Elimina"}</button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

async function deleteEntries(items: SourcedEntry[]) {
  const ok = await removeHistory(items.map((e) => e.id));
  if (ok) toast.success(items.length === 1 ? "Intervento eliminato" : `${items.length} interventi eliminati`);
  else toast.error("Eliminati da questo dispositivo, non dal tuo account: controlla la connessione e riprova");
}
async function deleteShots(shots: Shot[]) {
  try {
    const urban = shots.filter((s) => s.flow === "piazza"), vine = shots.filter((s) => s.flow === "vigneto");
    if (urban.length) await removeMedia("urban", urban);
    if (vine.length) await removeMedia("vineyard", vine);
    toast.success(shots.length === 1 ? "Eliminato" : `Eliminati: ${shotsText(shots.length)}`);
  } catch { toast.error("Eliminazione non riuscita: controlla la connessione e riprova"); }
}

/** One intervention: time, what was done, season and hour; Riprendi (or Ripristina in the archive) and the ⋯ menu. */
function InterventionRow({ e, archived }: { e: SourcedEntry; archived: boolean }) {
  const navigate = useNavigate();
  const w = whenOf(e);
  // A colleague's intervention in a shared project: said whose, and only its author can delete it.
  const author = authorOf(e, useMyId());
  const [ask, setAsk] = useState(false);
  const resume = () => {
    if (!e.mix) return;
    reopenHistory(e.mix, w);
    openSimTab(e.flow === "piazza" ? "urban" : "vineyard", "simula");
    toast.success("Intervento ripreso nella simulazione", { description: plainText(e) });
    void navigate({ to: e.flow === "piazza" ? "/urbano" : "/vigneto" });
  };
  return (
    <li className="flex items-center gap-3 px-4 py-3.5 sm:gap-4">
      <span className="w-12 shrink-0 self-start pt-0.5 text-sm font-semibold tabular-nums text-muted-foreground">{timeOf(e.at)}</span>
      <Link to="/cronologia/$id" params={{ id: e.id }} className="min-w-0 flex-1 rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-ring">
        <span className="block break-words text-[15px] font-medium leading-snug">{plainText(e)}</span>
        <span className="mt-0.5 block text-xs text-muted-foreground">{w ? `${SEASON_LABEL[w.season]} · ${whenClock(w)}` : "Stagione e ora non registrate"}</span>
        {copyOf(e) && <span className="mt-1.5 mr-1.5 inline-flex max-w-full items-center gap-1 rounded-full bg-white/10 px-2 py-0.5 text-[11px] font-semibold text-foreground/85 ring-1 ring-white/20"><Copy className="size-3 shrink-0" aria-hidden="true" /><span className="truncate">Copia progetto personale · da {copyOf(e)!.owner}</span></span>}
        {coopOf(e) && <span className="mt-1.5 inline-flex max-w-full items-center gap-1 rounded-full bg-sky-400/15 px-2 py-0.5 text-[11px] font-semibold text-sky-300"><Users className="size-3 shrink-0" aria-hidden="true" /><span className="truncate">{author ? `In cooperativa · di ${author}` : `In cooperativa · con ${coopOf(e)!.join(", ")}`}</span></span>}
      </Link>
      {archived
        ? <button type="button" onClick={() => { restoreHistory([e.id]); toast.success("Intervento ripristinato"); }} className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-full bg-white px-4 text-sm font-semibold text-black outline-none focus-visible:ring-2 focus-visible:ring-ring"><ArchiveRestore className="size-4" aria-hidden="true" /><span className="max-sm:sr-only">Ripristina</span></button>
        : e.mix && <button type="button" onClick={resume} className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-full bg-white px-4 text-sm font-semibold text-black outline-none focus-visible:ring-2 focus-visible:ring-ring"><RotateCcw className="size-4" aria-hidden="true" /><span className="max-sm:sr-only">Riprendi</span></button>}
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button type="button" aria-label="Altre azioni" className="grid size-10 shrink-0 place-items-center rounded-full bg-foreground/[0.07] outline-none hover:bg-foreground/[0.12] focus-visible:ring-2 focus-visible:ring-ring"><MoreHorizontal className="size-5" aria-hidden="true" /></button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="min-w-44">
          <DropdownMenuItem onSelect={() => void navigate({ to: "/cronologia/$id", params: { id: e.id } })}><ArrowRight className="size-4" />Dettagli</DropdownMenuItem>
          {archived
            ? <DropdownMenuItem onSelect={() => { restoreHistory([e.id]); toast.success("Intervento ripristinato"); }}><ArchiveRestore className="size-4" />Ripristina</DropdownMenuItem>
            : <DropdownMenuItem onSelect={() => { archiveHistory([e.id]); toast.success("Intervento archiviato", { description: "Lo ritrovi nell’Archivio." }); }}><Archive className="size-4" />Archivia</DropdownMenuItem>}
          {!author && <DropdownMenuSeparator />}
          {!author && <DropdownMenuItem onSelect={() => setAsk(true)} className="text-destructive focus:text-destructive"><Trash2 className="size-4" />Elimina</DropdownMenuItem>}
        </DropdownMenuContent>
      </DropdownMenu>
      <ConfirmDelete open={ask} what="questo intervento" onCancel={() => setAsk(false)} onConfirm={async () => { await deleteEntries([e]); setAsk(false); }} />
    </li>
  );
}

/**
 * A day's interventions older than 24 hours, folded into one thread: when (first and last time), how many, where
 * (piazza / vigneto), whether some were in cooperation or on the sheet, and the latest in words; tapping opens them.
 */
function InterventionThread({ list, archived }: { list: SourcedEntry[]; archived: boolean }) {
  const [open, setOpen] = useState(false);
  const times = list.map((e) => Date.parse(e.at)).sort((a, b) => a - b);
  const span = times.length > 1 ? `${timeOf(new Date(times[0]!).toISOString())}–${timeOf(new Date(times[times.length - 1]!).toISOString())}` : timeOf(new Date(times[0]!).toISOString());
  const piazza = list.filter((e) => e.flow === "piazza").length, vigneto = list.length - piazza;
  const where = [piazza && `Piazza ${piazza}`, vigneto && `Vigneto ${vigneto}`].filter(Boolean).join(" · ");
  const coop = list.some((e) => coopOf(e)), copy = list.some((e) => copyOf(e));
  const latest = [...list].sort((a, b) => Date.parse(b.at) - Date.parse(a.at))[0]!;
  // Elimina il thread (asked): every intervention of it this account made; a colleague's stays (only its author deletes it).
  const me = useMyId();
  const mine = list.filter((e) => !authorOf(e, me));
  const [ask, setAsk] = useState(false);
  return (
    <div className="overflow-hidden rounded-3xl bg-card/80 ring-1 ring-foreground/10">
      <div className="flex items-center">
      <button type="button" aria-expanded={open} onClick={() => setOpen((o) => !o)} className="flex min-w-0 flex-1 items-center gap-3 py-3.5 pl-4 pr-2 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring">
        <span className="grid size-10 shrink-0 place-items-center rounded-full bg-foreground/[0.08] text-sm font-bold tabular-nums">{list.length}</span>
        <span className="min-w-0 flex-1">
          <span className="block text-[15px] font-semibold">{entriesText(list.length)} · {span}</span>
          <span className="block truncate text-xs text-muted-foreground">{where}{coop ? " · in cooperativa" : ""}{copy ? " · foglio lucido" : ""}</span>
          <span className="mt-0.5 block truncate text-sm text-muted-foreground">Ultimo: {plainText(latest)}</span>
        </span>
        <ChevronDown className={cn("size-5 shrink-0 text-muted-foreground transition-transform", open && "rotate-180")} aria-hidden="true" />
      </button>
      {mine.length > 0 && <button type="button" onClick={() => setAsk(true)} aria-label={`Elimina ${mine.length === list.length ? "il gruppo" : `i tuoi ${mine.length} interventi del gruppo`}`} className="mr-3 grid size-10 shrink-0 place-items-center rounded-full bg-destructive/15 text-destructive outline-none hover:bg-destructive/25 focus-visible:ring-2 focus-visible:ring-ring"><Trash2 className="size-4" aria-hidden="true" /></button>}
      </div>
      <ConfirmDelete open={ask} what={mine.length === list.length ? `questo gruppo (${entriesText(list.length)})` : `i tuoi ${entriesText(mine.length)} di questo gruppo (quelli dei collaboratori restano)`} onCancel={() => setAsk(false)} onConfirm={async () => { await deleteEntries(mine); setAsk(false); }} />
      {open && <ul className="divide-y divide-foreground/10 border-t border-foreground/10">{list.map((e) => <InterventionRow key={e.id} e={e} archived={archived} />)}</ul>}
    </div>
  );
}

/** The interventions by day: a plain heading per day and its rows in one card. */
function InterventionList({ entries: every, archived }: { entries: SourcedEntry[]; archived: boolean }) {
  // Tutti · In cooperativa (made in a project shared with others) · Solo miei.
  const [who, setWho] = useState<"tutti" | "coop" | "copia" | "miei">("tutti");
  const coopN = every.filter((e) => coopOf(e)).length, copyN = every.filter((e) => copyOf(e)).length;
  const entries = who === "tutti" ? every : every.filter((e) => (who === "coop" ? !!coopOf(e) : who === "copia" ? !!copyOf(e) : !coopOf(e) && !copyOf(e)));
  const chip = (on: boolean) => cn("inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full px-3.5 text-sm font-semibold outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-40", on ? "bg-foreground text-background" : "bg-foreground/[0.07] text-foreground/85 hover:bg-foreground/[0.12]");
  const days = useMemo(() => {
    const m = new Map<string, SourcedEntry[]>();
    for (const e of entries) { const k = dayKey(Date.parse(e.at)); m.set(k, [...(m.get(k) ?? []), e]); }
    return [...m.entries()];
  }, [entries]);
  return (
    <div className="space-y-5">
    <div role="radiogroup" aria-label="Filtra gli interventi" className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1 [scrollbar-width:none]">
      <button type="button" role="radio" aria-checked={who === "tutti"} onClick={() => setWho("tutti")} className={chip(who === "tutti")}>Tutti <span className="tabular-nums opacity-70">{every.length}</span></button>
      <button type="button" role="radio" aria-checked={who === "coop"} disabled={!coopN && who !== "coop"} onClick={() => setWho("coop")} className={chip(who === "coop")}><Users className="size-4" aria-hidden="true" />In cooperativa <span className="tabular-nums opacity-70">{coopN}</span></button>
      {copyN > 0 && <button type="button" role="radio" aria-checked={who === "copia"} onClick={() => setWho("copia")} className={chip(who === "copia")}><Copy className="size-4" aria-hidden="true" />Copia personale <span className="tabular-nums opacity-70">{copyN}</span></button>}
      <button type="button" role="radio" aria-checked={who === "miei"} onClick={() => setWho("miei")} className={chip(who === "miei")}>Solo miei <span className="tabular-nums opacity-70">{every.filter((e) => !coopOf(e) && !copyOf(e)).length}</span></button>
    </div>
    {!entries.length && <p className="py-6 text-center text-sm text-muted-foreground">Nessun intervento con questo filtro.</p>}
    <div className="chronicle-days grid gap-6">
      {days.map(([k, list]) => {
        // Past 24 hours the interventions of a day fold into one thread (asked): a summary line that opens the list.
        const recent = list.filter((e) => Date.now() - Date.parse(e.at) < 86_400_000), older = list.filter((e) => Date.now() - Date.parse(e.at) >= 86_400_000);
        return (
          <section key={k} className="min-w-0 space-y-2" aria-label={dayWord(k)}>
            <h3 className="flex items-baseline justify-between px-1"><span className="text-base font-semibold">{dayWord(k)}</span><span className="text-xs text-muted-foreground">{entriesText(list.length)}</span></h3>
            {recent.length > 0 && <ul className="divide-y divide-foreground/10 overflow-hidden rounded-3xl bg-card/80 ring-1 ring-foreground/10">{recent.map((e) => <InterventionRow key={e.id} e={e} archived={archived} />)}</ul>}
            {older.length > 0 && <InterventionThread list={older} archived={archived} />}
          </section>
        );
      })}
    </div>
    </div>
  );
}

/** The gallery by day: heading with Storia and the count, square tiles, long days folded; Seleziona for several at once. */
function Gallery({ shots, archived }: { shots: Shot[]; archived: boolean }) {
  const [tag, setTag] = useState<ShotTag | "tutto">("tutto");
  const [selecting, setSelecting] = useState(false);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [viewer, setViewer] = useState<{ list: Shot[]; start: number } | null>(null);
  const [ask, setAsk] = useState(false);
  const counts = useMemo(() => { const n: Record<string, number> = {}; for (const s of shots) n[shotTag(s)] = (n[shotTag(s)] ?? 0) + 1; return n; }, [shots]);
  const shown = tag === "tutto" ? shots : shots.filter((s) => shotTag(s) === tag);
  const days = useMemo(() => {
    const m = new Map<string, Shot[]>();
    for (const s of shown) { const k = dayKey(s.at ?? 0); m.set(k, [...(m.get(k) ?? []), s]); }
    return [...m.entries()].map(([k, l]) => [k, [...l].sort((a, b) => (a.at ?? 0) - (b.at ?? 0))] as const);
  }, [shown]);
  const chosen = shown.filter((s) => picked.has(keyOf(s)));
  const stop = () => { setSelecting(false); setPicked(new Set()); };
  const toggle = (s: Shot) => setPicked((p) => { const n = new Set(p); if (n.has(keyOf(s))) n.delete(keyOf(s)); else n.add(keyOf(s)); return n; });
  const chip = (on: boolean) => cn("inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full px-3.5 text-sm font-semibold outline-none focus-visible:ring-2 focus-visible:ring-ring", on ? "bg-foreground text-background" : "bg-foreground/[0.07] text-foreground/85 hover:bg-foreground/[0.12]");
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-2">
        <div role="radiogroup" aria-label="Tipo di foto" className="-mx-1 flex min-w-0 flex-1 gap-2 overflow-x-auto px-1 pb-1 [scrollbar-width:none]">
          <button type="button" role="radio" aria-checked={tag === "tutto"} onClick={() => setTag("tutto")} className={chip(tag === "tutto")}>Tutte <span className="tabular-nums opacity-70">{shots.length}</span></button>
          {SHOT_TAGS.filter((k) => counts[k.id]).map((k) => (
            <button key={k.id} type="button" role="radio" aria-checked={tag === k.id} onClick={() => setTag(k.id)} className={chip(tag === k.id)}>{k.label} <span className="tabular-nums opacity-70">{counts[k.id]}</span></button>
          ))}
        </div>
        {shown.length > 0 && (selecting
          ? <button type="button" onClick={stop} className={chip(true)}><X className="size-4" aria-hidden="true" />Fine</button>
          : <button type="button" onClick={() => setSelecting(true)} className={chip(false)}><ListChecks className="size-4" aria-hidden="true" />Seleziona</button>)}
      </div>
      {days.map(([k, list]) => {
        const all = open.has(k) || selecting, visible = all ? list : list.slice(0, DAY_PREVIEW);
        return (
          <section key={k} className="space-y-2" aria-label={dayWord(k)}>
            <div className="flex items-center justify-between gap-3 px-1">
              <h3 className="text-base font-semibold">{dayWord(k)} <span className="ml-1 text-xs font-normal text-muted-foreground">{shotsText(list.length)}</span></h3>
              {selecting
                ? <button type="button" onClick={() => setPicked((p) => { const n = new Set(p); const every = list.every((s) => n.has(keyOf(s))); list.forEach((s) => (every ? n.delete(keyOf(s)) : n.add(keyOf(s)))); return n; })} className="text-sm font-semibold outline-none focus-visible:underline">{list.every((s) => picked.has(keyOf(s))) ? "Nessuna" : "Tutte del giorno"}</button>
                : <button type="button" onClick={() => setViewer({ list, start: 0 })} className="inline-flex h-9 items-center gap-1.5 rounded-full bg-foreground/[0.07] px-3.5 text-sm font-semibold outline-none hover:bg-foreground/[0.12] focus-visible:ring-2 focus-visible:ring-ring"><Play className="size-4" aria-hidden="true" />Storia</button>}
            </div>
            <div className="grid grid-cols-3 gap-1 sm:grid-cols-5 lg:grid-cols-8 xl:grid-cols-10 2xl:grid-cols-12">
              {visible.map((s, i) => {
                const on = picked.has(keyOf(s));
                return (
                  <button key={keyOf(s)} type="button" onClick={() => (selecting ? toggle(s) : setViewer({ list, start: i }))} aria-pressed={selecting ? on : undefined}
                    aria-label={`${selecting ? (on ? "Togli" : "Scegli") : "Apri"} ${s.kind === "video" ? "il video" : "la foto"} ${i + 1} di ${list.length}`}
                    className={cn("relative aspect-square overflow-hidden rounded-lg bg-foreground/[0.08] outline-none focus-visible:ring-2 focus-visible:ring-ring", on && "ring-[3px] ring-brand-turquoise")}>
                    <ShotMedia s={s} />
                    {s.kind === "video" && !selecting && <span className="absolute inset-0 grid place-items-center"><Play className="size-6 text-white drop-shadow" aria-hidden="true" /></span>}
                    {!selecting && <KindDot s={s} />}
                    {selecting && <span className={cn("absolute right-1.5 top-1.5 grid size-6 place-items-center rounded-full ring-2 ring-white", on ? "bg-brand-turquoise text-black" : "bg-black/40")}>{on && <Check className="size-4" strokeWidth={3} aria-hidden="true" />}</span>}
                  </button>
                );
              })}
            </div>
            {!all && list.length > DAY_PREVIEW && (
              <button type="button" onClick={() => setOpen((o) => new Set(o).add(k))} className="flex h-10 w-full items-center justify-center rounded-full bg-foreground/[0.06] text-sm font-semibold outline-none hover:bg-foreground/[0.1] focus-visible:ring-2 focus-visible:ring-ring">Mostra tutte · {list.length}</button>
            )}
          </section>
        );
      })}
      {!shown.length && <p className="py-8 text-center text-sm text-muted-foreground">Niente da mostrare.</p>}
      {/* Several chosen: one bar at the foot of the screen with what can be done with them. */}
      {selecting && (
        <div className="sticky bottom-[calc(6rem+env(safe-area-inset-bottom))] z-20 mx-auto flex w-full max-w-xl items-center gap-2 rounded-full bg-card/95 p-2 pl-5 shadow-[0_10px_40px_rgb(0_0_0/0.45)] ring-1 ring-foreground/15 backdrop-blur md:bottom-6">
          <span className="min-w-0 flex-1 truncate text-sm font-semibold">{chosen.length ? `${chosen.length} scelte` : "Tocca le foto"}</span>
          {archived
            ? <button type="button" disabled={!chosen.length} onClick={() => { restoreMedia(chosen.map(keyOf)); toast.success(`Ripristinate: ${shotsText(chosen.length)}`); stop(); }} className="inline-flex h-10 items-center gap-1.5 rounded-full bg-white px-4 text-sm font-semibold text-black disabled:opacity-40"><ArchiveRestore className="size-4" aria-hidden="true" />Ripristina</button>
            : <button type="button" disabled={!chosen.length} onClick={() => { archiveMedia(chosen.map(keyOf)); toast.success(`Archiviate: ${shotsText(chosen.length)}`, { description: "Le ritrovi nell’Archivio." }); stop(); }} className="inline-flex h-10 items-center gap-1.5 rounded-full bg-white px-4 text-sm font-semibold text-black disabled:opacity-40"><Archive className="size-4" aria-hidden="true" />Archivia</button>}
          <button type="button" disabled={!chosen.length} onClick={() => setAsk(true)} aria-label="Elimina le scelte" className="grid size-10 place-items-center rounded-full bg-destructive/15 text-destructive disabled:opacity-40"><Trash2 className="size-5" aria-hidden="true" /></button>
        </div>
      )}
      <ConfirmDelete open={ask} what={chosen.length === 1 ? "questa foto" : `${chosen.length} foto e video`} onCancel={() => setAsk(false)} onConfirm={async () => { await deleteShots(chosen); setAsk(false); stop(); }} />
      {viewer && <StoryPlayer shots={viewer.list} start={viewer.start} onClose={() => setViewer(null)} />}
    </div>
  );
}

/** The Cronologia page (archived = false) or the Archivio page (archived = true). */
export function Chronicle({ archived = false }: { archived?: boolean }) {
  const c = useChronicle();
  const officeScope = useOfficeScope();
  const entries = archived ? c.archivedEntries : c.entries;
  const shots = archived ? c.archivedShots : c.shots;
  const [tab, setTab] = useState<Tab>("interventi");
  // Nothing among the interventions but photos there: open on the photos.
  useEffect(() => { if (!entries.length && shots.length) setTab("foto"); }, [entries.length, shots.length]);
  const otherArchive = archived ? c.entries.length + c.shots.length : c.archivedEntries.length + c.archivedShots.length;
  const seg = (on: boolean) => cn("inline-flex h-11 flex-1 items-center justify-center gap-2 rounded-full px-4 text-sm font-semibold outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring sm:flex-none sm:px-6", on ? "bg-white text-black" : "text-foreground/80 hover:text-foreground");
  return (
    <div className="space-y-5">
      {c.proId?.kind === "funzionario" && c.flow === "piazza" && !archived && <OfficeScopePills value={officeScope} office={c.proId.office} offices={c.offices} />}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div role="tablist" aria-label={archived ? "Archivio" : "Cronologia"} className="flex w-full rounded-full bg-foreground/[0.07] p-1 sm:w-auto">
          <button type="button" role="tab" aria-selected={tab === "interventi"} onClick={() => setTab("interventi")} className={seg(tab === "interventi")}><History className="size-4" aria-hidden="true" />Interventi <span className="tabular-nums opacity-60">{entries.length}</span></button>
          <button type="button" role="tab" aria-selected={tab === "foto"} onClick={() => setTab("foto")} className={seg(tab === "foto")}><Images className="size-4" aria-hidden="true" />Foto e video <span className="tabular-nums opacity-60">{shots.length}</span></button>
        </div>
        <span className="text-xs text-muted-foreground">{c.where === "account" ? "Salvata nel tuo account" : "Salvata su questo dispositivo"}</span>
      </div>
      {c.failed && <p className="rounded-2xl bg-amber-500/10 px-4 py-3 text-sm ring-1 ring-amber-500/30">Non riesco a leggere la cronologia del tuo account: vedi solo quella di questo dispositivo.</p>}
      {tab === "interventi"
        ? entries.length
          ? <InterventionList entries={entries} archived={archived} />
          : <Empty archived={archived} loading={c.loading} what="interventi" />
        : shots.length
          ? <Gallery shots={shots} archived={archived} />
          : <Empty archived={archived} loading={false} what="foto" />}
      <Link to={archived ? "/cronologia" : "/archivio"} onClick={() => rememberBack(archived ? "/cronologia" : "/archivio")}
        className="flex items-center gap-3 rounded-2xl bg-foreground/[0.05] px-4 py-3.5 outline-none hover:bg-foreground/[0.08] focus-visible:ring-2 focus-visible:ring-ring">
        {archived ? <History className="size-5 text-muted-foreground" aria-hidden="true" /> : <Archive className="size-5 text-muted-foreground" aria-hidden="true" />}
        <span className="flex-1 text-sm"><span className="font-semibold">{archived ? "Torna alla cronologia" : "Archivio"}</span><span className="text-muted-foreground"> · {otherArchive ? `${otherArchive} elementi` : "vuoto"}</span></span>
        <ArrowRight className="size-4 text-muted-foreground" aria-hidden="true" />
      </Link>
    </div>
  );
}

function Empty({ archived, loading, what }: { archived: boolean; loading: boolean; what: "interventi" | "foto" }) {
  return (
    <div className="flex flex-col items-center gap-2 rounded-3xl bg-card/70 px-6 py-10 text-center ring-1 ring-foreground/10">
      {what === "interventi" ? <History className="size-7 text-muted-foreground" aria-hidden="true" /> : <Images className="size-7 text-muted-foreground" aria-hidden="true" />}
      <p className="text-[15px] font-medium">{loading ? "Carico la cronologia…" : archived ? (what === "interventi" ? "Nessun intervento archiviato" : "Nessuna foto archiviata") : what === "interventi" ? "Ancora nessun intervento" : "Ancora nessuna foto o video"}</p>
      {!loading && !archived && <p className="max-w-xs text-sm text-muted-foreground">{what === "interventi" ? "Ogni modifica che fai nella simulazione viene salvata qui in automatico." : "Le foto e i video che carichi o scatti nella simulazione compaiono qui, divisi per giorno."}</p>}
    </div>
  );
}

/** Benvenuto and the dashboard: the latest interventions and photos, then "Apri la cronologia". */
export function ChronicleSummary({ flow }: { flow?: HistoryFlow }) {
  const c = useChronicle(flow);
  const latest = c.entries.slice(0, 4), photos = c.shots.slice(0, 6);
  const [viewer, setViewer] = useState<number | null>(null);
  const open = (
    <Link to="/cronologia" data-guide="open-history" onClick={() => rememberBack("/cronologia")}
      className="inline-flex h-10 shrink-0 items-center justify-center gap-1.5 rounded-full bg-foreground px-4 text-sm font-semibold text-background outline-none focus-visible:ring-2 focus-visible:ring-ring max-sm:h-12 max-sm:w-full">
      Apri la cronologia{c.entries.length ? ` · ${entriesText(c.entries.length)}` : ""}<ArrowRight className="size-4" aria-hidden="true" />
    </Link>
  );
  return (
    <section className="space-y-3" aria-label="Cronologia">
      {/* Title and "Apri la cronologia" on one line (on phones the button goes to the foot, full width). */}
      <div className="flex items-center justify-between gap-3 px-1">
        <h2 className="text-lg font-semibold">Cronologia {c.flow === "piazza" ? "della piazza" : "del vigneto"}</h2>
        <span className="max-sm:hidden">{open}</span>
      </div>
      {!latest.length && !photos.length
        ? <p className="rounded-3xl bg-card/70 px-4 py-6 text-center text-sm text-muted-foreground ring-1 ring-foreground/10">{c.loading ? "Carico la cronologia…" : "Ancora nessun intervento: ogni modifica nella simulazione viene salvata qui."}</p>
        : (
          // Wide screens: the latest interventions and the latest photos side by side, each in its own card, so neither
          // stretches across the whole screen (asked for 2K and more).
          <div className={cn("grid gap-3", latest.length > 0 && photos.length > 0 && "lg:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]")}>
            {latest.length > 0 && (
              <div className="min-w-0 rounded-3xl bg-card/80 ring-1 ring-foreground/10">
                <p className="px-4 pt-3.5 text-sm font-semibold text-muted-foreground">Ultimi interventi</p>
                <ul className="divide-y divide-foreground/10">{latest.map((e) => <InterventionRow key={e.id} e={e} archived={false} />)}</ul>
              </div>
            )}
            {photos.length > 0 && (
              <div className="min-w-0 rounded-3xl bg-card/80 p-4 pt-3.5 ring-1 ring-foreground/10">
                <p className="mb-2.5 flex items-baseline justify-between text-sm font-semibold text-muted-foreground">Ultime foto e video<span className="text-xs font-normal">{shotsText(c.shots.length)}</span></p>
                <div className="grid grid-cols-3 gap-1.5 max-lg:grid-cols-6 max-sm:grid-cols-3">
                  {photos.map((s, i) => (
                    <button key={keyOf(s)} type="button" onClick={() => setViewer(i)} aria-label={`Apri ${s.kind === "video" ? "il video" : "la foto"} ${i + 1}`} className="relative aspect-square overflow-hidden rounded-xl bg-foreground/[0.08] outline-none focus-visible:ring-2 focus-visible:ring-ring">
                      <ShotMedia s={s} />
                      {s.kind === "video" && <span className="absolute inset-0 grid place-items-center"><Play className="size-5 text-white drop-shadow" aria-hidden="true" /></span>}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      <div className="sm:hidden">{open}</div>
      {viewer !== null && <StoryPlayer shots={photos} start={viewer} onClose={() => setViewer(null)} />}
    </section>
  );
}
