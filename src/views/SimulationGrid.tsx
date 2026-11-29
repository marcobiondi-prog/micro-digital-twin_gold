import { FormEvent, Suspense, lazy, useEffect, useRef, useState } from "react";
import { appAllowed, guardUse, useAppAllowed } from "@/lib/app-permissions";
import { setLivePos } from "@/lib/live-position";
import { sharedNow } from "@/lib/project-sync";
import { useTracing } from "@/lib/project-rejoin";
import { EXPLORE_MAP_EVENT, FOCUS_AREA_EVENT, FOLLOW_GPS_EVENT, GPS_PAUSE_KEY, askGpsFollow, gpsFollowWanted, gpsStateChanged, stopExploring } from "@/lib/gps-hold";
import { useServerFn } from "@tanstack/react-start";
import { CloudSun, LoaderCircle, LocateFixed, Lock, Satellite, MapPin, Search, Undo2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { setUrban, setVineyard, useLab } from "@/models/lab-store";
import { toast } from "sonner";
import { drawnAreaFor } from "@/models/drawn-area";
import { lastPlace } from "@/models/place-memory";
import { getGooglePlace, reverseGoogleLocation, searchGoogleLocation, suggestGoogleLocations, type LocationSuggestion, type SearchedLocation } from "@/controllers/geo.functions";
import { searchOsmLocation, reverseOsmLocation, suggestOsmLocations } from "@/controllers/osm-geo.functions";
import { photonSuggestions, photonUrl, type OsmSuggestion } from "@/models/osm-suggest";

import { useSignedIn as useSignedInState } from "@/lib/use-signed-in";
import { useGuest, useProId } from "@/lib/use-pro-id";

export const COLS = 9;
export const ROWS = 6;
const CELLS = Array.from({ length: COLS * ROWS }, (_, index) => index);
export const TREE_POSITIONS = [10, 16, 21, 31, 38, 44, 5, 25, 49, 2, 19, 35, 52, 12, 28, 42, 7, 47, 18, 34, 51, 14, 30, 40, 4, 23, 37, 50, 0, 53];
export const PERMEABLE_POSITIONS = [20, 21, 29, 30, 38, 39, 45, 46, 47, 37, 28, 36, 48, 19, 27, 49, 11, 18, 40, 50, 10, 22, 31, 41, 51, 9, 23, 32, 42, 52, 1, 12, 24, 33, 43, 53, 0, 13, 25, 34, 44, 2, 14, 26, 35, 3, 15, 4, 16, 5, 17, 6, 7, 8];
export const SHADE_POSITIONS = [10, 11, 12, 18, 19, 20, 26, 27, 28, 9, 17, 21, 29, 35, 36, 37, 38, 44, 45, 46, 47, 53, 8, 16, 22, 30, 34, 39, 43, 48, 52, 7, 15, 23, 31, 33, 40, 42, 49, 51, 6, 14, 24, 32, 41, 50, 5, 13, 25, 4, 3, 2, 1, 0];

export function splitLocation(label: string) { const parts = label.includes(" · ") ? label.split(" · ") : label.split(", "); const clean = parts.map((part) => part.trim()).filter(Boolean); return { name: clean[0] ?? label, sub: clean.slice(1).join(" · ") }; }

const GOOGLE_RETRY_MS = 5 * 60_000;
let googleRetryAt = 0;
const osmCache = new Map<string, OsmSuggestion[]>();

/** The phone has gone to another place (not a few steps round the same piazza): the simulation's place moves there. */
const PLACE_STEP_M = 150;
/**
 * How precise the fix was that set each place (by its coordinates), kept for the whole session: before, each opening of
 * the map started from "unknown" and the next fix, a little sharper, moved the place by some tens of metres — standing
 * still, the GPS changed place again and again, each time saving and rebuilding the map.
 */
const placeAccuracy = new Map<string, number>();
const accKey = (p: { lat: number; lng: number }) => `${p.lat.toFixed(5)},${p.lng.toFixed(5)}`;
const GPS_KEY = "mdt-gps-v1";
// On by default: the map finds the phone's position as soon as it opens; "off" only once turned off (or refused).
function readGps() { try { return typeof localStorage !== "undefined" && localStorage.getItem(GPS_KEY) !== "off"; } catch { return false; } }
function saveGps(on: boolean) { try { localStorage.setItem(GPS_KEY, on ? "on" : "off"); } catch { /* storage unavailable */ } gpsStateChanged(); }
/** A place chosen by hand while the GPS is on pauses the following (kept across openings) until "Seguimi di nuovo". */
function readGpsPaused() { try { return typeof localStorage !== "undefined" && localStorage.getItem(GPS_PAUSE_KEY) === "1"; } catch { return false; } }
/**
 * While an area or a zone is being drawn (or the elements arranged) on the map the GPS holds still: it keeps running but
 * moves neither the live position nor the place, so the map and the pins stay where one is drawing.
 */
let gpsHold = false;
export function setGpsHold(on: boolean) { gpsHold = on; }
/** The GPS is on and following the phone (not paused on a place chosen by hand): the map's pin then stands on the fix itself. */
export function gpsFollowing() { return readGps() && !readGpsPaused(); }
function saveGpsPaused(on: boolean) { try { if (on) localStorage.setItem(GPS_PAUSE_KEY, "1"); else localStorage.removeItem(GPS_PAUSE_KEY); } catch { /* storage unavailable */ } gpsStateChanged(); }
function metresBetween(a: { lat: number; lng: number }, b: { lat: number; lng: number }) {
  const r = Math.PI / 180, x = (b.lng - a.lng) * r * Math.cos(((a.lat + b.lat) / 2) * r), y = (b.lat - a.lat) * r;
  return Math.hypot(x, y) * 6371000;
}

function LocationSearch({ initial, onSelect, bare = false, previous = null, keepPlace = false, shared = false, traced = false }: { initial: SearchedLocation; onSelect: (location: SearchedLocation) => void; bare?: boolean; previous?: SearchedLocation | null; keepPlace?: boolean; shared?: boolean; traced?: boolean }) {
  const searchLocation = useServerFn(searchGoogleLocation);
  const [query, setQuery] = useState("");
  const reverseGoogle = useServerFn(reverseGoogleLocation);
  const searchOsm = useServerFn(searchOsmLocation);
  const suggestOsm = useServerFn(suggestOsmLocations);
  const [osmPlaces, setOsmPlaces] = useState<Record<string, SearchedLocation>>({});
  const reverseOsm = useServerFn(reverseOsmLocation);
  const suggest = useServerFn(suggestGoogleLocations);
  const placeDetails = useServerFn(getGooglePlace);
  const [suggestions, setSuggestions] = useState<LocationSuggestion[]>([]);
  const [noSuggestions, setNoSuggestions] = useState(false);
  const [token, setToken] = useState(() => (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : String(Date.now())));
  useEffect(() => {
    const text = query.trim();
    if (text.length < 2) { setSuggestions([]); setNoSuggestions(false); return; }
    let stale = false;
    const timer = window.setTimeout(async () => {
      const show = (items: OsmSuggestion[]) => {
        setOsmPlaces((places) => ({ ...places, ...Object.fromEntries(items.map((s) => [s.placeId, { label: s.label, lat: s.lat, lng: s.lng }])) }));
        setSuggestions(items.map(({ placeId, text }) => ({ placeId, text })));
        setNoSuggestions(!items.length);
      };
      const cached = osmCache.get(text);
      // Google Places and Photon from the device start together, so a refused Google key costs no extra wait.
      // Hosting IPs are often refused by Photon, so its server function is only the last resort.
      const device = cached ? Promise.resolve(cached) : fetch(photonUrl(text), { signal: AbortSignal.timeout(5000) }).then((r) => (r.ok ? r.json() : null)).then((body) => photonSuggestions(body, text)).catch(() => [] as OsmSuggestion[]);
      if (Date.now() >= googleRetryAt) {
        const google = await suggest({ data: { query: text, sessionToken: token } }).catch(() => null);
        if (stale) return;
        if (google?.suggestions.length) { setSuggestions(google.suggestions); setNoSuggestions(false); return; }
        // A refused key (error) keeps failing: skip Google for a few minutes instead of waiting on it each keystroke.
        if (!google || google.error) googleRetryAt = Date.now() + GOOGLE_RETRY_MS;
      }
      let osm = await device;
      if (!osm.length && !stale) osm = (await suggestOsm({ data: { query: text } }).catch(() => null))?.suggestions ?? [];
      if (stale) return;
      if (osm.length) osmCache.set(text, osm);
      show(osm);
    }, 200);
    return () => { stale = true; window.clearTimeout(timer); };
  }, [query, token, suggest, suggestOsm]);
  const pick = async (item: LocationSuggestion) => {
    setSuggestions([]);
    const osm = osmPlaces[item.placeId];
    pauseFollow();
    if (osm) { onSelect(osm); setQuery(""); return; }
    setLoading(true); setError(null);
    try { const result = await placeDetails({ data: { placeId: item.placeId, sessionToken: token } }); if (result.location) { onSelect(result.location); setQuery(""); } else setError(result.error ?? "Zona non trovata."); }
    catch { setError("Dettagli della zona non disponibili."); } finally { setLoading(false); setToken(String(Date.now()) + Math.random().toString(36).slice(2)); }
  };
  const [locating, setLocating] = useState(false);
  // GPS always on: once turned on it stays on (on this device, across openings) and keeps following the phone —
  // the place moves with it when it has gone more than 15 m — until tapped off.
  const [gps, setGps] = useState(false);
  // While the GPS is on, a place chosen by hand (search or suggestion) stays chosen: the GPS keeps running but stops
  // moving the place until "Seguimi di nuovo" (or a tap on the GPS button) brings it back to the phone's position.
  const [paused, setPaused] = useState(false);
  const pausedRef = useRef(false); pausedRef.current = paused;
  const lastFix = useRef<{ lat: number; lng: number } | null>(null);
  const lastAcc = useRef(9999);
  const [fixAcc, setFixAcc] = useState<number | null>(null);
  // How precise the fix that set the place was (metres).
  const appliedAcc = useRef(Infinity);
  const pauseFollow = () => { if (gpsRef.current) { setPaused(true); saveGpsPaused(true); } };
  const gpsRef = useRef(false); gpsRef.current = gps;
  // Bumped to start the GPS watch again (a fresh first fix), e.g. after leaving a shared project.
  const [watchRound, setWatchRound] = useState(0);
  // Paused because the map was moved by hand (its own line under the search).
  const [exploring, setExploring] = useState(false);
  useEffect(() => { if (!paused) setExploring(false); }, [paused]);
  // A colleague changed the shared project: the GPS stops moving the map and the place, which stay on the project's area.
  useEffect(() => {
    const hold = () => { if (gpsRef.current) setPaused(true); };
    window.addEventListener(FOCUS_AREA_EVENT, hold);
    // Signed out, off the project: the GPS follows the phone again and puts the place where the person really is.
    const follow = () => { setPaused(false); if (gpsRef.current) { setLocating(true); setWatchRound((n) => n + 1); } };
    window.addEventListener(FOLLOW_GPS_EVENT, follow);
    // The map moved by hand while following (asked "deve essere disattivato così che possa esplorare la mappa"): the GPS
    // stays on but stops following, until "Seguimi di nuovo" or a tap on the GPS button.
    const explore = () => { if (gpsRef.current && !pausedRef.current) { setExploring(true); setPaused(true); saveGpsPaused(true); } };
    window.addEventListener(EXPLORE_MAP_EVENT, explore);
    return () => { window.removeEventListener(FOCUS_AREA_EVENT, hold); window.removeEventListener(FOLLOW_GPS_EVENT, follow); window.removeEventListener(EXPLORE_MAP_EVENT, explore); };
  }, []);
  // Read after mounting, so the server's page and the first render agree.
  // Every opening switches the GPS on and follows the phone, except where there is work to keep: a place with an area
  // drawn stays put (the GPS on but paused, "Seguimi di nuovo" to follow), so opening the map never takes the
  // simulation away from the piazza or vineyard being designed.
  const keepRef = useRef(keepPlace); keepRef.current = keepPlace;
  const sharedRef = useRef(shared); sharedRef.current = shared;
  useEffect(() => { if (readGps() && appAllowed("posizione")) { const keep = keepRef.current && !(sharedRef.current && gpsFollowWanted()); saveGpsPaused(keep); setLocating(true); setGps(true); setPaused(keep); } }, []);
  // Position revoked inside the app (Account → Autorizzazioni): the GPS goes off at once.
  const positionAllowed = useAppAllowed("posizione");
  useEffect(() => {
    if (positionAllowed) return;
    setGps((on) => {
      if (on) toast("GPS spento", { description: "Hai revocato la posizione nell’app: la mappa non segue più dove sei.", id: "gps-state" });
      return false;
    });
    setLocating(false);
  }, [positionAllowed]);
  const placeRef = useRef(initial); placeRef.current = initial;
  const selectRef = useRef(onSelect); selectRef.current = onSelect;
  // On the tracing-paper copy the place is the project's and is never moved by the GPS (asked): turning the GPS on
  // only brings the map to where one really is (SimMap follows the live fix), the copy stays on the project.
  const tracedRef = useRef(traced); tracedRef.current = traced;
  const selectHere = (loc: SearchedLocation) => { if (!tracedRef.current) { selectRef.current(loc); return; } setLivePos({ lat: loc.lat, lng: loc.lng, acc: lastAcc.current || 50, at: Date.now() }); };
  useEffect(() => {
    if (!gps) return;
    if (typeof navigator === "undefined" || !("geolocation" in navigator)) { setError("Il dispositivo non supporta la geolocalizzazione."); setGps(false); saveGps(false); return; }
    let busy = false, live = true;
    const lastGeocoded = { lat: 0, lng: 0 };
    const id = navigator.geolocation.watchPosition(async ({ coords }) => {
      const here = { lat: coords.latitude, lng: coords.longitude };
      // The first fix of each switch-on is said once: the GPS is on and following.
      if (!lastFix.current) toast.success("GPS attivo", { description: pausedRef.current && sharedRef.current ? "Progetto condiviso: la mappa resta sull’area del progetto, gli altri vedono dove sei." : pausedRef.current ? "Hai scelto tu la zona: il GPS resta acceso ma non la sposta." : "La mappa ti segue passo passo in tempo reale.", id: "gps-state" });
      lastFix.current = here; lastAcc.current = coords.accuracy || 9999; setFixAcc(Math.round(coords.accuracy || 0) || null);
      setLocating(false);
      setError(null); // a fix came: any earlier "not available" is over
      const acc = coords.accuracy || 9999, moved = metresBetween(placeRef.current, here);
      // Where the phone is, always (also paused or drawing): the colleagues of a shared project see this person there.
      // The map's own pin and camera use it only while following (SimMap gpsFollowing).
      setLivePos({ lat: here.lat, lng: here.lng, acc, at: Date.now() });
      if (pausedRef.current || gpsHold) return;
      // A project shared with this account: the GPS shows where the phone is but never moves the project's place.
      if (sharedRef.current) return;

      // Every fix moves only the live position (the map's pin and camera follow it, nothing is saved, nothing rebuilt),
      // like a car's navigation map. The simulation's place moves only on the first fix, or once the phone has really
      // gone somewhere else (PLACE_STEP_M, and more than twice the fix's error): then it is a new place, with its own
      // interventions, saved and named.
      if (!placeRef.current.pending && moved < Math.max(PLACE_STEP_M, acc * 2)) return;

      placeAccuracy.set(accKey(here), acc);
      appliedAcc.current = acc;
      const updated: SearchedLocation = {
        ...placeRef.current,
        // A place set from no place yet reads as the position until the reverse lookup names it (it stayed "Nessun
        // luogo scelto" when the lookup did not answer).
        ...(placeRef.current.pending ? { label: `La mia posizione (${here.lat.toFixed(5)}, ${here.lng.toFixed(5)})` } : {}),
        lat: here.lat,
        lng: here.lng,
        pending: false,
      };
      selectHere(updated);

      // Decoupled reverse geocoding in background: refine place name only after significant movement (> 25m) or initial fix
      const geocodedMoved = metresBetween(lastGeocoded, here);
      if (!busy && (lastGeocoded.lat === 0 || geocodedMoved > 25)) {
        busy = true;
        lastGeocoded.lat = here.lat;
        lastGeocoded.lng = here.lng;
        void (async () => {
          try {
            const result = await reverseGoogle({ data: here }).catch(() => null);
            if (live && result?.location) {
              selectHere({ ...result.location, lat: here.lat, lng: here.lng });
              return;
            }
            const osm = await reverseOsm({ data: here }).catch(() => null);
            if (live && osm?.location) {
              selectHere({ ...osm.location, lat: here.lat, lng: here.lng });
            }
          } catch {
            /* ignore */
          } finally {
            busy = false;
          }
        })();
      }
    }, (geoError) => {
      setLocating(false);
      if (geoError.code === 1) { setGps(false); saveGps(false); setError("Permesso di posizione negato. Abilitalo nelle impostazioni del browser."); }
      else if (!lastFix.current && placeRef.current.pending) setError("Sto ancora cercando la posizione: il GPS resta attivo e riprova da solo.");
    }, { enableHighAccuracy: true, timeout: 8000, maximumAge: 0 });
    return () => { live = false; lastFix.current = null; appliedAcc.current = Infinity; setLivePos(null); navigator.geolocation.clearWatch(id); };
  }, [gps, reverseGoogle, reverseOsm, watchRound]);
  // Ricalibra: a fresh fix asked now (no cached position), the place put exactly there whatever the distance, and the
  // GPS following again. Also what "Seguimi di nuovo" does.
  const [calibrating, setCalibrating] = useState(false);
  const recalibrate = () => { stopExploring();
    if (!guardUse("posizione")) return;
    if (typeof navigator === "undefined" || !("geolocation" in navigator)) return;
    setPaused(false); saveGpsPaused(false); askGpsFollow();
    if (!gpsRef.current) { setGps(true); saveGps(true); }
    setCalibrating(true); setError(null);
    // Whichever comes first: a fresh fix, or after 6 s the newest fix the watch already has (some phones answer a
    // second request only once they move).
    let applied = false;
    const apply = (here: { lat: number; lng: number }, acc: number) => {
      if (applied) return; applied = true; window.clearTimeout(fallbackTimer);
      lastFix.current = here; lastAcc.current = acc; setFixAcc(Math.round(acc) || null);
      const done = (loc: SearchedLocation) => {
        placeAccuracy.set(accKey(loc), acc); selectHere({ ...loc, lat: here.lat, lng: here.lng }); setCalibrating(false);
        toast.success("Posizione ricalibrata", { description: `Precisione ±${Math.max(1, Math.round(acc))} m.${acc > 50 ? " Al chiuso il GPS è meno preciso: all’aperto torna più esatto." : ""}`, id: "gps-state" });
      };
      const fallback = { label: `La mia posizione (${here.lat.toFixed(4)}, ${here.lng.toFixed(4)})`, ...here };
      void reverseGoogle({ data: here }).then((r) => r?.location ? done(r.location) : reverseOsm({ data: here }).then((o) => done(o?.location ? { ...o.location, ...here } : fallback), () => done(fallback)), () => reverseOsm({ data: here }).then((o) => done(o?.location ? { ...o.location, ...here } : fallback), () => done(fallback)));
    };
    const fallbackTimer = window.setTimeout(() => { if (lastFix.current) apply(lastFix.current, lastAcc.current); }, 6000);
    navigator.geolocation.getCurrentPosition(({ coords }) => apply({ lat: coords.latitude, lng: coords.longitude }, coords.accuracy || 9999), (e) => {
      if (applied) return;
      setCalibrating(false);
      // No fresh fix in time: the last one of the watch, if any.
      if (lastFix.current && e.code !== 1) { apply(lastFix.current, lastAcc.current); return; }
      setError(e.code === 1 ? "Permesso di posizione negato. Abilitalo nelle impostazioni del browser." : "Posizione non trovata ora: riprova all’aperto o vicino a una finestra.");
    }, { enableHighAccuracy: true, timeout: 20000, maximumAge: 0 });
  };
  const resume = recalibrate;
  const locate = () => {
    if (gps && paused) { resume(); return; }
    if (gps) {
      setLocating(true); askGpsFollow();
      if (typeof navigator !== "undefined" && "geolocation" in navigator) {
        navigator.geolocation.getCurrentPosition(
          async ({ coords }) => {
            const here = { lat: coords.latitude, lng: coords.longitude };
            lastFix.current = here;
            setLocating(false);
            const fallback = { label: `La mia posizione (${here.lat.toFixed(5)}, ${here.lng.toFixed(5)})`, ...here };
            toast.success("Posizione GPS aggiornata", { description: `${here.lat.toFixed(5)}, ${here.lng.toFixed(5)} (±${Math.round(coords.accuracy)} m)`, id: "gps-state" });
            const result = await reverseGoogle({ data: here }).catch(() => null);
            if (result?.location) selectHere(result.location);
            else {
              const osm = await reverseOsm({ data: here }).catch(() => null);
              selectHere(osm?.location ?? fallback);
            }
          },
          () => {
            setGps(false); saveGps(false); setPaused(false); saveGpsPaused(false); setLocating(false);
            toast("GPS spento", { description: "La mappa non segue più la tua posizione. Toccalo di nuovo per riaccenderlo.", id: "gps-state" });
          },
          { enableHighAccuracy: true, timeout: 8000, maximumAge: 0 },
        );
      } else {
        setGps(false); saveGps(false); setPaused(false); saveGpsPaused(false); setLocating(false);
      }
      return;
    }
    if (!guardUse("posizione")) return;
    // Turned back on (asked): it follows the phone at once, to where it really is — a pause left by the project's area
    // or by exploring the map is dropped.
    stopExploring(); setPaused(false); saveGpsPaused(false); askGpsFollow();
    setError(null); setLocating(true); setGps(true); saveGps(true);
    if (typeof navigator !== "undefined" && "geolocation" in navigator) {
      navigator.geolocation.getCurrentPosition(
        async ({ coords }) => {
          const here = { lat: coords.latitude, lng: coords.longitude };
          lastFix.current = here;
          setLocating(false);
          const fallback = { label: `La mia posizione (${here.lat.toFixed(5)}, ${here.lng.toFixed(5)})`, ...here };
          const result = await reverseGoogle({ data: here }).catch(() => null);
          if (result?.location) selectHere(result.location);
          else {
            const osm = await reverseOsm({ data: here }).catch(() => null);
            selectHere(osm?.location ?? fallback);
          }
        },
        () => undefined,
        { enableHighAccuracy: true, timeout: 8000, maximumAge: 0 },
      );
    }
  };
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (query.trim().length < 3 || loading) return;
    setLoading(true); setError(null);
    try {
      const result = await searchLocation({ data: { query } }).catch(() => ({ location: undefined, error: undefined }));
      // When Google refuses or fails, OpenStreetMap still finds the place; Google's reason stays visible only if OSM fails too.
      const found = result.location ? result : await searchOsm({ data: { query } }).catch(() => ({ location: undefined, error: undefined }));
      if (found.location) { pauseFollow(); onSelect(found.location); setQuery(""); } else setError(result.error ?? found.error ?? "Zona non trovata.");
    } catch (searchError) { console.error(searchError); setError("Ricerca della zona non disponibile. Riprova tra poco."); } finally { setLoading(false); }
  };
  return <div className="location-search min-w-0 md:col-span-full"><form onSubmit={submit} className="grid grid-cols-[minmax(0,1fr)_auto_auto] gap-2" role="search"><div className="relative min-w-0"><Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" /><Input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Cerca una località" aria-label="Cerca una località" className="h-11 rounded-lg bg-lab-surface pl-9 pr-3 font-mono" autoComplete="off" aria-autocomplete="list" aria-controls="location-suggestions" />{suggestions.length > 0 && <ul id="location-suggestions" role="listbox" className="absolute inset-x-0 top-12 z-50 overflow-hidden rounded-lg border bg-popover text-popover-foreground shadow-lg">{suggestions.map((item) => <li key={item.placeId} role="option" aria-selected={false}><Button variant="ghost" type="button" onClick={() => pick(item)} className="flex h-auto min-h-11 w-full items-center justify-start gap-2 rounded-none px-3 py-2 text-left text-sm"><MapPin className="size-4 shrink-0 text-primary" /><span className="min-w-0 whitespace-normal break-words">{item.text}</span></Button></li>)}</ul>}</div><Button type="submit" size="icon" disabled={loading || query.trim().length < 3} aria-label="Cerca zona" className="size-11 shrink-0 rounded-lg">{loading ? <LoaderCircle className="animate-spin" /> : <Search />}</Button><Button type="button" variant="secondary" onClick={locate} aria-pressed={gps} aria-label={gps ? (paused ? "GPS in pausa sulla zona scelta: tocca per farti seguire di nuovo" : "GPS attivo: tocca per spegnerlo") : "Usa la mia posizione e tieni attivo il GPS"} className={`h-11 shrink-0 rounded-lg px-3 ${gps ? (paused ? "bg-transparent text-brand-turquoise ring-2 ring-inset ring-brand-turquoise hover:bg-brand-turquoise/10" : "bg-brand-turquoise text-black hover:bg-brand-turquoise/90") : ""}`}>{locating ? <LoaderCircle className="animate-spin" /> : gps ? <Satellite /> : <LocateFixed />}<span className="hidden sm:inline">{gps ? (paused ? "GPS in pausa" : "GPS attivo") : "La mia posizione"}</span></Button></form>{previous && <button type="button" onClick={() => { pauseFollow(); onSelect(previous); toast.success("Sei tornato all’ultima posizione", { description: `${splitLocation(previous.label).name}: con i suoi interventi e l’area disegnata.` }); }} className="mt-2 flex w-full min-w-0 items-center gap-2 rounded-lg bg-foreground/[0.06] px-3 py-2 text-left text-sm transition-colors hover:bg-foreground/[0.1]"><Undo2 className="size-4 shrink-0 text-brand-turquoise" aria-hidden="true" /><span className="min-w-0 flex-1 truncate"><span className="text-muted-foreground">Torna all’ultima posizione · </span><span className="font-semibold">{splitLocation(previous.label).name}</span></span></button>}{gps && !paused && <div className="mt-2 flex items-center gap-2 rounded-lg bg-foreground/[0.06] px-3 py-2 text-xs"><Satellite className="size-3.5 shrink-0 text-brand-turquoise" aria-hidden="true" /><span className="min-w-0 flex-1 text-muted-foreground">{fixAcc ? `GPS attivo · precisione ±${fixAcc} m` : "GPS attivo · cerco la posizione…"}</span><button type="button" onClick={recalibrate} disabled={calibrating} className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-brand-turquoise px-3 py-1.5 font-semibold text-black disabled:opacity-60">{calibrating ? <LoaderCircle className="size-3.5 animate-spin" aria-hidden="true" /> : <LocateFixed className="size-3.5" aria-hidden="true" />}Ricalibra</button></div>}{gps && paused && <div role="status" className="mt-2 flex items-center gap-2 rounded-lg bg-brand-turquoise/10 px-3 py-2 text-xs"><span className="min-w-0 flex-1">{exploring ? "Stai esplorando la mappa: il GPS resta acceso ma non la sposta." : shared ? "Progetto condiviso: la mappa resta sulla sua area. Il GPS mostra agli altri dove sei, senza spostarla." : "Hai scelto tu la zona: il GPS resta acceso ma non la sposta."}</span><button type="button" onClick={resume} className="shrink-0 rounded-full bg-brand-turquoise px-3 py-1.5 font-semibold text-black">Seguimi di nuovo</button></div>}{!bare && <div className="mt-3 grid min-w-0 gap-3 sm:grid-cols-[minmax(7rem,12rem)_minmax(0,1fr)] sm:items-center md:grid-cols-1 md:items-start lg:grid-cols-[minmax(7rem,12rem)_minmax(0,1fr)] lg:items-center"><div className="flex min-w-0 items-start gap-1.5 text-xs text-muted-foreground"><MapPin className="mt-0.5 size-3.5 shrink-0 text-primary" /><div className="min-w-0"><span className="block break-words font-medium text-foreground">{splitLocation(initial.label).name}</span>{splitLocation(initial.label).sub && <span className="block break-words">{splitLocation(initial.label).sub}</span>}<span className="mt-1 block font-mono text-[10px]">{initial.lat.toFixed(4)}, {initial.lng.toFixed(4)}</span></div></div><LocationMapPreview location={initial} /></div>}{noSuggestions && !error && query.trim().length >= 2 && <p role="status" className="mt-2 text-xs text-muted-foreground">Nessun suggerimento: premi Cerca per trovare la zona.</p>}{error && <p role="alert" className="mt-2 text-xs text-danger">{error}</p>}</div>;
}

const MAP_RESIZE_MS = 300;
const LocationMap3D = lazy(() => import("@/views/LocationMap3D").then((m) => ({ default: m.LocationMap3D })));

/** Premium = signed in (registration required), as for the AI camera. */
function useSignedIn() {
  return useSignedInState().signedIn;
}

function LocationMapPreview({ location }: { location: SearchedLocation }) {
  // With a browser key (Maps Embed API, referrer-restricted) use the official embed;
  // otherwise Google's keyless classic embed, so the preview is always Google Maps.
  const key = import.meta.env.VITE_GOOGLE_MAPS_BROWSER_KEY;
  // The photorealistic 3D view is Premium: everyone sees the 2D/3D switch, only signed-in non-guest users open 3D.
  const guest = useGuest() && useProId() === null;
  const premium = useSignedIn() && !guest;
  const has3d = Boolean(key) && premium;
  const [lockedHint, setLockedHint] = useState(false);
  const [view, setView] = useState<"2d" | "3d">("2d");
  // 3D grows the panel for a better view; 2D shrinks it back first, then swaps to the embed.
  const [expanded, setExpanded] = useState(false);
  const panel = useRef<HTMLDivElement>(null);
  const collapseTimer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(collapseTimer.current), []);
  // Signing out while in 3D goes back to the 2D map.
  useEffect(() => { if (!has3d) { setView("2d"); setExpanded(false); } }, [has3d]);
  const reducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const choose = (next: "2d" | "3d") => {
    window.clearTimeout(collapseTimer.current);
    if (next === "3d") {
      setView("3d");
      requestAnimationFrame(() => setExpanded(true));
      window.setTimeout(() => panel.current?.scrollIntoView({ block: "nearest", behavior: reducedMotion() ? "auto" : "smooth" }), reducedMotion() ? 0 : MAP_RESIZE_MS);
    } else {
      setExpanded(false);
      collapseTimer.current = window.setTimeout(() => setView("2d"), reducedMotion() ? 0 : MAP_RESIZE_MS);
    }
  };
  const coordinates = `${location.lat},${location.lng}`;
  // The 2D preview is the keyless embed, so it never shows an error when the key does not allow this address.
  const src = `https://maps.google.com/maps?q=${encodeURIComponent(coordinates)}&z=16&hl=it&output=embed`;
  const mapsUrl = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(coordinates)}`;
  // The photorealistic 3D view needs the browser key (Maps JavaScript API + Map Tiles API): without it only 2D is offered.
  const toggle = key && <div className="flex gap-1 rounded-full border-[1.5px] border-solid border-foreground/25 bg-muted p-1" role="group" aria-label="Vista della mappa">{(["2d", "3d"] as const).map((v) => {
    const locked = v === "3d" && !premium;
    return <Button key={v} type="button" size="sm" variant={view === v && !locked ? "default" : "ghost"} aria-pressed={view === v && !locked}
      aria-label={locked ? "3D, riservata agli utenti Premium: accedi per usarla" : undefined}
      onClick={() => { if (locked) setLockedHint(true); else { setLockedHint(false); choose(v); } }}
      className="h-8 min-w-11 gap-1 rounded-full px-3.5 text-xs font-semibold">{locked && <Lock className="size-3" aria-hidden="true" />}{v === "2d" ? "2D" : "3D"}</Button>;
  })}</div>;
  const hint = lockedHint && !premium && <p role="status" className="border-t border-border/60 bg-background/95 px-2 py-1.5 text-xs text-muted-foreground">La vista 3D è riservata agli utenti Premium: accedi o registrati dal menu account.</p>;
  const footer = <span className="flex items-center justify-between gap-2 border-t border-border/60 bg-background/95 px-2 py-1.5 text-xs font-medium text-foreground">{toggle || <span />}<a href={mapsUrl} target="_blank" rel="noreferrer" aria-label={`Apri ${location.label} sulla mappa`} className="inline-flex items-center gap-1">Apri la mappa<MapPin className="size-3 shrink-0 text-primary" aria-hidden="true" /></a></span>;
  if (view === "3d" && has3d && key) return <div ref={panel} className="flex min-w-0 flex-col overflow-hidden rounded-md border bg-lab-surface">
    <div className={cn("w-full transition-[height] duration-300 ease-out motion-reduce:transition-none", expanded ? "h-72 sm:h-80 lg:h-96" : "h-36 sm:h-40")}>
      <Suspense fallback={<div className="h-full w-full bg-lab-surface" />}><LocationMap3D lat={location.lat} lng={location.lng} label={splitLocation(location.label).name} apiKey={key} /></Suspense>
    </div>
    {footer}
  </div>;
  return <div className="flex min-w-0 flex-col overflow-hidden rounded-md border bg-lab-surface">
    <a href={mapsUrl} target="_blank" rel="noreferrer" aria-label={`Apri ${location.label} sulla mappa`} tabIndex={-1} className="block">
      <iframe key={coordinates} title={`Mappa di ${location.label}`} src={src} loading="lazy" referrerPolicy="strict-origin-when-cross-origin" className="pointer-events-none block h-36 w-full border-0 sm:h-40" />
    </a>
    {footer}
    {hint}
  </div>;
}

/** Signed-in only: imports current Open-Meteo values as the shared baseline of all three scenarios. */
export function ImportWeatherButton({ onImport }: { onImport?: (() => Promise<void>) | undefined }) {
  const signedIn = useSignedIn();
  const [busy, setBusy] = useState(false);
  if (!onImport || !signedIn) return null;
  return <Button type="button" size="sm" variant="secondary" disabled={busy} className="w-full rounded-full" onClick={async () => { setBusy(true); try { await onImport(); } finally { setBusy(false); } }}>{busy ? <LoaderCircle className="animate-spin" /> : <CloudSun />}{busy ? "Importazione…" : "Importa dal meteo reale"}</Button>;
}

/** Ricerca località e mappa in una scheda propria, per le simulazioni che non usano la griglia classica. */
/** Just the search (field, search, my position) for a flow's place: the Mappa page shows the place itself. */
export function PlaceSearch({ kind, locked = false }: { kind: "urban" | "vineyard"; locked?: boolean }) {
  const lab = useLab();
  const location: SearchedLocation = kind === "urban" ? lab.urban.location : lab.vineyard.location;
  // The last place left (models/place-memory): one tap brings it back, with its simulation and drawn area.
  const previous = lastPlace<unknown>(kind === "urban" ? lab.urban.places : lab.vineyard.places, location);
  // A place with an area drawn is kept when the map opens: the GPS does not move it by itself.
  // So is a project shared with this account: the map stays on the project's area, wherever the phone is.
  const traced = !!useTracing(kind === "urban" ? "piazza" : "vigneto") || locked;
  const shared = sharedNow(kind === "urban" ? "piazza" : "vigneto") || traced;
  const keepPlace = !!drawnAreaFor(kind === "urban" ? lab.urban.area : lab.vineyard.area, location) || shared;
  return <LocationSearch bare initial={location} previous={previous} keepPlace={keepPlace} shared={shared} traced={traced} onSelect={(next) => { if (locked || traced) { toast(traced && !locked ? "Foglio lucido" : "Progetto dell’admin", { description: traced && !locked ? "Il foglio lucido resta sull’area del progetto: per un altro luogo crea un nuovo progetto con «+»." : "Il luogo del progetto lo cambia l’admin: tu puoi solo guardarlo." }); return; } if (kind === "urban") setUrban({ location: next }); else setVineyard({ location: next }); }} />;
}
