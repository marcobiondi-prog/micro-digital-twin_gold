import { useEffect, useState, useSyncExternalStore } from "react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { adoptAsNewProject, deleteOwnProject, forgetProject, openOwnProject, openSharedProject } from "@/lib/project-sync";
import { focusProjectArea } from "@/lib/gps-hold";
import { applyProjectState, getLab, setLabReadOnly, setUrban, setVineyard, type LabState } from "@/models/lab-store";
import { urbanSummary, vineyardSummary } from "@/models/history-summary";
import type { ProjectKind } from "@/models/project-state";

/**
 * Progetti condivisi: leaving a project and asking to come back (supabase/migrations/20261127020000_project_rejoin.sql).
 * "Esci dal progetto" calls leave_project (the member removed and remembered with their role), and this device forgets
 * the project (forgetProject) but keeps which one was left (localStorage mdt-left-projects-v1, per account and kind) so
 * the map can offer "Chiedi di rientrare": request_rejoin sends a request the owner sees in the app (useJoinRequests),
 * accepting or denying it (answer_join_request); accepted, the project opens again on the requester's device.
 */
const db = () => supabase as unknown as { from: (t: string) => any; rpc: (f: string, a: Record<string, unknown>) => any }; // eslint-disable-line @typescript-eslint/no-explicit-any
export type LeftProject = { id: string; name: string; owner: string; asked?: string | null; status?: "pending" | "denied" | null };
const KEY = "mdt-left-projects-v1";
type Store = Record<string, Partial<Record<ProjectKind, LeftProject>>>;
const read = (): Store => { try { return (JSON.parse(localStorage.getItem(KEY) ?? "{}") as Store) ?? {}; } catch { return {}; } };
const subs = new Set<() => void>();
let snap = "";
function write(s: Store) { try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* full */ } snap = JSON.stringify(s); subs.forEach((f) => f()); }
function setLeft(user: string, kind: ProjectKind, v: LeftProject | null) {
  const s = read();
  s[user] = { ...s[user] };
  if (v) s[user]![kind] = v; else delete s[user]![kind];
  write(s);
}
// The signed-in account, kept once known: the hooks below start from it, so on a remount (back to the sheet) they do
// not answer "no sheet" for a moment — the map's GPS then took the place to the phone (asked: the position changed).
let knownUser: string | null = null;
async function me(): Promise<string | null> { const { data } = await supabase.auth.getSession(); knownUser = data.session?.user.id ?? null; return knownUser; }

/** Esci dal progetto: removed from it, remembered as left, and this device back to an empty simulation of that kind. */
export async function leaveSharedProject(kind: ProjectKind, projectId: string, info: { name: string; owner: string }) {
  const user = await me();
  if (!user) return;
  const { error } = await db().rpc("leave_project", { p: projectId });
  if (error) throw new Error(error.message ?? "errore");
  setLeft(user, kind, { id: projectId, name: info.name, owner: info.owner, asked: null, status: null });
  await forgetProject(kind);
}

/**
 * The projects the account left, read back from the account (project_left, left_project_info, the pending request)
 * for each kind this device has none for: the leave was remembered only on the device, and a new device, a cleared
 * app or another sign-in lost it, and with it Chiedi di rientrare and Ritrova l'area di lavoro.
 */
const restoring = new Set<string>();
async function restoreLeft(user: string) {
  if (restoring.has(user)) return;
  restoring.add(user);
  try {
    const { data } = await db().from("project_left").select("project_id, left_at").eq("user_id", user).order("left_at", { ascending: false });
    for (const row of (data ?? []) as Array<{ project_id: string }>) {
      const { data: info } = await db().rpc("left_project_info", { p: row.project_id });
      const i = (Array.isArray(info) ? info[0] : info) as { name?: string; kind?: string; owner_name?: string } | null;
      const kind = i?.kind === "vigneto" ? "vigneto" : i?.kind === "piazza" ? "piazza" : null;
      if (!kind || read()[user]?.[kind]) continue;
      const { data: req } = await db().from("project_join_requests").select("id, status").eq("project_id", row.project_id).eq("user_id", user).order("created_at", { ascending: false }).limit(1);
      const last = ((req ?? []) as Array<{ id: string; status: string }>)[0];
      const pending = last?.status === "pending";
      setLeft(user, kind, { id: row.project_id, name: i?.name || "Progetto", owner: (i?.owner_name || "l’admin").split(/\s+|@/)[0]!, asked: pending ? last!.id : null, status: pending ? "pending" : last?.status === "denied" ? "denied" : null });
    }
  } catch { /* offline: tried again next time */ }
  finally { restoring.delete(user); }
}

/** The project of this kind the account left, with the state of its request to come back. */
export function useLeftProject(kind: ProjectKind): { left: LeftProject | null; user: string | null } {
  const [user, setUser] = useState<string | null>(knownUser);
  useEffect(() => {
    void me().then(setUser);
    const { data } = supabase.auth.onAuthStateChange(() => void me().then(setUser));
    return () => data.subscription.unsubscribe();
  }, []);
  // The account remembers which projects it left (project_left): read back when this device has lost it.
  useEffect(() => { if (user) void restoreLeft(user); }, [user]);
  useSyncExternalStore((f) => { subs.add(f); return () => { subs.delete(f); }; }, () => snap || (snap = JSON.stringify(read())), () => "");
  return { left: user ? read()[user]?.[kind] ?? null : null, user };
}

/** Chiedi di rientrare: one request at a time, the owner answers in the app. */
export async function askToRejoin(kind: ProjectKind): Promise<void> {
  const user = await me();
  const left = user ? read()[user]?.[kind] : null;
  if (!user || !left) return;
  const { data, error } = await db().rpc("request_rejoin", { p: left.id });
  if (error) {
    // Already back in (accepted meanwhile) or the project is gone.
    if (/already member/.test(error.message ?? "")) { await comeBack(user, kind, left); return; }
    throw new Error(error.message ?? "errore");
  }
  setLeft(user, kind, { ...left, asked: data as string, status: "pending" });
}

/** Revoca: the pending request withdrawn; the owner's notice goes away. If it was accepted meanwhile, back in the project. */
export async function cancelRejoin(kind: ProjectKind): Promise<void> {
  const user = await me();
  const left = user ? read()[user]?.[kind] : null;
  if (!user || !left?.asked) return;
  const { error } = await db().rpc("cancel_join_request", { req: left.asked });
  if (error) throw new Error(error.message ?? "errore");
  const { data } = await db().from("project_join_requests").select("status").eq("id", left.asked).maybeSingle();
  if ((data as { status?: string } | null)?.status === "accepted") { await comeBack(user, kind, left); return; }
  setLeft(user, kind, { ...left, asked: null, status: null });
}

/**
 * The copy laid like tracing paper ("carta lucida", asked): which kind carries a copy of a left project, whose and its
 * area's ring. While it is there the copy's area cannot be changed (no Modifica, no Cancella) and the 2D map shows it
 * as a sheet of vellum over the place. Kept on this device per account.
 */
export type Tracing = { project: string; owner: string; name: string; ring: Array<[number, number]>; copy?: string | null; empty?: boolean };
const TRACE_KEY = "mdt-tracing-v1";
type TraceStore = Record<string, Partial<Record<ProjectKind, Tracing>>>;
const readTrace = (): TraceStore => { try { return (JSON.parse(localStorage.getItem(TRACE_KEY) ?? "{}") as TraceStore) ?? {}; } catch { return {}; } };
let traceSnap = "";
const traceSubs = new Set<() => void>();
function setTracing(user: string, kind: ProjectKind, v: Tracing | null) {
  const s = readTrace(); s[user] = { ...s[user] };
  if (v) s[user]![kind] = v; else delete s[user]![kind];
  try { localStorage.setItem(TRACE_KEY, JSON.stringify(s)); } catch { /* full */ }
  traceSnap = JSON.stringify(s); traceSubs.forEach((f) => f());
}
/** The tracing-paper copy this account has of a left project, for that kind (read outside React, e.g. by the history). */
export const tracingOf = (user: string, kind: ProjectKind): Tracing | null => readTrace()[user]?.[kind] ?? null;
export function useTracing(kind: ProjectKind): Tracing | null {
  const [user, setUser] = useState<string | null>(knownUser);
  useEffect(() => { void me().then(setUser); }, []);
  useSyncExternalStore((f) => { traceSubs.add(f); return () => { traceSubs.delete(f); }; }, () => traceSnap || (traceSnap = JSON.stringify(readTrace())), () => "");
  return user ? readTrace()[user]?.[kind] ?? null : null;
}
/** Togli il foglio: the copy goes (an empty simulation of that kind) and the GPS follows the phone again. */
export async function removeTracing(kind: ProjectKind): Promise<void> {
  const user = await me();
  if (!user) return;
  const copy = readTrace()[user]?.[kind]?.copy;
  setTracing(user, kind, null);
  // The copy leaves the account too, or the next sync (the latest project of that kind) would bring it back.
  if (copy) await deleteOwnProject(copy).catch(() => undefined);
  await forgetProject(kind);
}

/**
 * Under the tracing-paper copy, the admin's project as it is now (asked: "in sovrapposizione al progetto principale, in
 * modo da vedere sempre le modifiche"): read again every 20 s while the page is in view (left_project_info), its area's
 * ring and its interventions in plain words. Never written into the copy.
 */
export type OriginalProject = { ring: Array<[number, number]>; summary: string; at: number; state: Record<string, unknown> };
export function useOriginalProject(kind: ProjectKind, tracing: { project: string } | null): OriginalProject | null {
  const [orig, setOrig] = useState<OriginalProject | null>(null);
  const project = tracing?.project ?? null;
  useEffect(() => {
    setOrig(null);
    if (!project) return;
    let live = true;
    const pull = async () => {
      if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
      const { data, error } = await db().rpc("left_project_info", { p: project });
      const row = (Array.isArray(data) ? data[0] : data) as { state?: Record<string, unknown> | null } | null;
      if (!live || error || !row?.state) return;
      const area = row.state["area"] as { ring?: Array<[number, number]> } | null | undefined;
      let summary = "";
      try { summary = kind === "piazza" ? urbanSummary(row.state as unknown as LabState["urban"]) : vineyardSummary(row.state as unknown as LabState["vineyard"]); } catch { /* an older state */ }
      setOrig({ ring: Array.isArray(area?.ring) ? area!.ring : [], summary, at: Date.now(), state: row.state });
    };
    void pull();
    const id = window.setInterval(() => { void pull(); }, 20000);
    const onShow = () => { if (document.visibilityState === "visible") void pull(); };
    document.addEventListener("visibilitychange", onShow);
    return () => { live = false; window.clearInterval(id); document.removeEventListener("visibilitychange", onShow); };
  }, [kind, project]);
  return orig;
}

/**
 * Ritrova l'area di lavoro (asked, as "Una copia tua"): out of a project, its whole simulation (place, area and
 * interventions, left_project_info) is copied into one's own work, to read and change. It is a copy: the changes stay
 * in this account (its own project) and the admin's project is not touched; coming back (Chiedi di rientrare) opens
 * the admin's again. The GPS is paused on the place and the map opens there.
 */
function emptySheet(kind: ProjectKind, st: Record<string, unknown>): Record<string, unknown> {
  const area = st["area"] as Record<string, unknown> | null | undefined;
  const cleanArea = area ? { ...area, edits: {} } : area;
  if (kind === "piazza") return { ...st, trees: 0, permeable: 0, shade: 0, misters: 0, sprinklers: 0, treeCells: null, permeableCells: null, shadeCells: null, area: cleanArea };
  const zones = Array.isArray(st["zones"]) ? (st["zones"] as Array<Record<string, unknown>>).map((z) => ({ ...z, irrigation: 0, shade: 0, windbreak: 0 })) : st["zones"];
  return { ...st, zones, irrigation: 0, shade: 0, windbreak: 0, area: cleanArea };
}

/**
 * A sheet made before it started empty still holds the admin's interventions copied in: emptied once (as an edit, so
 * the copy project saved on the account is emptied too), since the guest only draws on the sheet, never on the admin's.
 */
export async function emptyOldSheet(kind: ProjectKind): Promise<void> {
  const user = await me();
  const t = user ? readTrace()[user]?.[kind] : null;
  if (!user || !t || t.empty) return;
  const lab = getLab();
  if (kind === "piazza") {
    const a = lab.urban.area;
    setUrban({ trees: 0, permeable: 0, shade: 0, misters: 0, sprinklers: 0, treeCells: null, permeableCells: null, shadeCells: null, ...(a ? { area: { ...a, edits: {} } } : {}) });
  } else {
    const a = lab.vineyard.area;
    setVineyard((v) => ({ zones: v.zones.map((z) => ({ ...z, irrigation: 0, shade: 0, windbreak: 0 })), irrigation: 0, shade: 0, windbreak: 0, ...(a ? { area: { ...a, edits: {} } } : {}) }));
  }
  setTracing(user, kind, { ...t, empty: true });
}

/**
 * Nuovo progetto (the "+" beside sharing, asked): out of a project a guest can still start one of their own. The
 * kind's work is emptied (forgetProject), a new project of the account is saved and taken as the one in use, and it is
 * remembered as "fresh" so the map's commands come back on it (SimMap guestLock). A sheet in use is put aside (its copy
 * stays a project of the account). The project left is still remembered: Chiedi di rientrare keeps working.
 */
const FRESH_KEY = "mdt-fresh-own-v1";
type FreshStore = Record<string, Partial<Record<ProjectKind, string>>>;
const readFresh = (): FreshStore => { try { return (JSON.parse(localStorage.getItem(FRESH_KEY) ?? "{}") as FreshStore) ?? {}; } catch { return {}; } };
let freshSnap = "";
const freshSubs = new Set<() => void>();
export async function startNewProject(kind: ProjectKind): Promise<string | null> {
  const user = await me();
  if (!user) return null;
  if (readTrace()[user]?.[kind]) setTracing(user, kind, null);
  await forgetProject(kind);
  const id = await adoptAsNewProject(kind);
  if (!id) return null;
  const f = readFresh(); f[user] = { ...f[user], [kind]: id };
  try { localStorage.setItem(FRESH_KEY, JSON.stringify(f)); } catch { /* full */ }
  freshSnap = JSON.stringify(f); freshSubs.forEach((x) => x());
  return id;
}
/** The project this account started with Nuovo progetto for that kind, if any. */
export function useFreshProject(kind: ProjectKind): string | null {
  const [user, setUser] = useState<string | null>(knownUser);
  useEffect(() => { void me().then(setUser); }, []);
  useSyncExternalStore((f) => { freshSubs.add(f); return () => { freshSubs.delete(f); }; }, () => freshSnap || (freshSnap = JSON.stringify(readFresh())), () => "");
  return user ? readFresh()[user]?.[kind] ?? null : null;
}

/**
 * Vai al foglio lucido (asked: back to the sheet one made): the sheet's own copy project is taken again as the one in
 * use — another project may have been opened since (Nuovo progetto, a sync) — and the map frames its area. A copy that
 * is gone is made again from the admin's project (findLeftArea).
 */
export async function openTracing(kind: ProjectKind): Promise<boolean> {
  const user = await me();
  const t = user ? readTrace()[user]?.[kind] : null;
  if (!user || !t) return false;
  setLabReadOnly(kind, false);
  if (!t.copy || !(await openOwnProject(kind, t.copy).catch(() => false))) return findLeftArea(kind);
  // The sheet stands on the project's place and area (asked: "non ritrova più il lucido"): a copy whose place was moved
  // away (the GPS, Torna all'ultima posizione) gets the admin's place and area back, keeping its own interventions.
  const lab = getLab(), slice = kind === "piazza" ? lab.urban : lab.vineyard;
  const ring = slice.area?.ring ?? [];
  const same = ring.length === t.ring.length && ring.every((p, i) => Math.abs(p[0] - t.ring[i]![0]) < 1e-7 && Math.abs(p[1] - t.ring[i]![1]) < 1e-7);
  if (!same) {
    const { data } = await db().rpc("left_project_info", { p: t.project });
    const row = (Array.isArray(data) ? data[0] : data) as { state?: Record<string, unknown> | null } | null;
    const loc = row?.state?.["location"] as LabState["urban"]["location"] | undefined, area = row?.state?.["area"] as LabState["urban"]["area"] | undefined;
    if (loc && area) {
      const keep = { ...area, edits: slice.area?.edits ?? {} };
      if (kind === "piazza") setUrban({ location: loc, area: keep }); else setVineyard({ location: loc, area: keep });
    }
  }
  focusProjectArea();
  return true;
}

export async function findLeftArea(kind: ProjectKind): Promise<boolean> {
  const user = await me();
  const left = user ? read()[user]?.[kind] : null;
  if (!left) return false;
  const { data, error } = await db().rpc("left_project_info", { p: left.id });
  const row = (Array.isArray(data) ? data[0] : data) as { state?: Record<string, unknown> | null; location?: { lat?: number; lng?: number } | null } | null;
  const loc = (row?.state?.["location"] ?? row?.location) as { lat?: number; lng?: number } | null | undefined;
  if (error || !row?.state || typeof loc?.lat !== "number" || typeof loc?.lng !== "number") return false;
  setLabReadOnly(kind, false);
  // The sheet starts empty (asked): place, area and its zones come from the project, its interventions do not (they
  // are seen under the sheet, read live), and nothing is suggested nor put in by itself.
  applyProjectState(kind, emptySheet(kind, row.state));
  const area = row.state["area"] as { ring?: Array<[number, number]> } | null | undefined;
  setTracing(user!, kind, { project: left.id, owner: left.owner, name: left.name, ring: Array.isArray(area?.ring) ? area!.ring : [], empty: true });
  focusProjectArea();
  // Saved at once as this account's own NEW project and taken as the one in use, so no later sync puts the account's
  // older project (one's own place) back over it.
  const copy = await adoptAsNewProject(kind);
  const t = readTrace()[user!]?.[kind];
  if (t) setTracing(user!, kind, { ...t, copy });
  return true;
}

async function comeBack(user: string, kind: ProjectKind, left: LeftProject) {
  setLeft(user, kind, null);
  await openSharedProject(kind, left.id);
  toast.success(`Sei di nuovo nel progetto di ${left.owner}`, { id: `mdt-rejoined-${left.id}`, description: `${left.name}: ${left.owner} ha accettato la tua richiesta.` });
}

type Req = { id: string; project_id: string; user_id: string; name: string; email: string; avatar: string | null; status: "pending" | "accepted" | "denied" | "cancelled" };

/**
 * Mounted once (ShareControl): the requester waits for the answer (realtime, and every 15 s), the owner sees each new
 * request as a lasting notice with Accetta / Nega (no sound: that is kept for one's own reconnection).
 */
export function useRejoinRequests(user: string | null) {
  useEffect(() => {
    if (!user) return;
    let alive = true;
    const shown = new Set<string>();
    const check = async () => {
      if (!alive || document.visibilityState !== "visible") return;
      const { data } = await db().from("project_join_requests").select("id, project_id, user_id, name, email, avatar, status").order("created_at", { ascending: false }).limit(40);
      const rows = (data ?? []) as Req[];
      // As requester: the answer to my requests.
      const mine = read()[user] ?? {};
      for (const kind of ["piazza", "vigneto"] as ProjectKind[]) {
        const left = mine[kind];
        if (!left?.asked) continue;
        const r = rows.find((x) => x.id === left.asked);
        if (r?.status === "accepted") await comeBack(user, kind, left);
        else if (r?.status === "denied" && left.status !== "denied") {
          setLeft(user, kind, { ...left, status: "denied" });
          toast(`${left.owner} non ti ha fatto rientrare`, { id: `mdt-denied-${left.id}`, description: `La richiesta per ${left.name} è stata negata. Puoi chiedere di nuovo più tardi.` });
        }
      }
      // As owner: requests to answer.
      for (const r of rows) {
        // Withdrawn (Revoca) or answered elsewhere: its notice goes away.
        if (r.status !== "pending" && shown.has(r.id)) { shown.delete(r.id); if (r.status === "cancelled") toast.dismiss(`mdt-join-${r.id}`); continue; }
        if (r.status !== "pending" || r.user_id === user || shown.has(r.id)) continue;
        shown.add(r.id);
        const who = r.name || r.email || "Un collaboratore";
        const answer = async (accept: boolean) => {
          const { error } = await db().rpc("answer_join_request", { req: r.id, accept });
          if (error) { toast.error("Risposta non inviata", { description: error.message }); return; }
          toast.success(accept ? `${who} è di nuovo nel progetto` : `Richiesta di ${who} negata`, { id: `mdt-join-${r.id}` });
        };
        toast(`${who} chiede di rientrare nel progetto`, {
          id: `mdt-join-${r.id}`, duration: Infinity,
          description: `${r.email ? `${r.email} · ` : ""}Accetti?`,
          action: { label: "Accetta", onClick: () => void answer(true) },
          cancel: { label: "Nega", onClick: () => void answer(false) },
        });
      }
    };
    void check();
    const id = window.setInterval(() => void check(), 15_000);
    const ch = supabase.channel(`mdt-join-${user}`).on("postgres_changes" as never, { event: "*", schema: "public", table: "project_join_requests" } as never, () => void check()).subscribe();
    const back = () => void check();
    document.addEventListener("visibilitychange", back);
    return () => { alive = false; window.clearInterval(id); void supabase.removeChannel(ch); document.removeEventListener("visibilitychange", back); };
  }, [user]);
}
