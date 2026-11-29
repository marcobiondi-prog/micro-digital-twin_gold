/**
 * Progetti condivisi: bring the map back to the project's area. A colleague's change to a shared project (lib/project-sync)
 * calls focusProjectArea: the map's GPS is put on pause on the project's place (it keeps sending where the person is, but
 * no longer moves the map nor the place) and the 2D map frames the area of intervention again.
 */
export const GPS_PAUSE_KEY = "mdt-gps-paused-v1";
export const FOCUS_AREA_EVENT = "mdt-focus-area";
/**
 * The GPS turned on (or Ricalibra / Seguimi di nuovo) by the person: the map then follows the phone to where it really
 * is, also over a place with an area drawn or a tracing-paper copy (asked), until the map is held on the project again
 * (focusProjectArea, holdOnProject) or explored by hand.
 */
let askedNow = false;
export const gpsAsked = () => askedNow;
export function askGpsFollow() { askedNow = true; exploringNow = false; gpsStateChanged(); }
/** The GPS turned on or off, paused or following again: the map (SimMap) reads it again at once. */
export const GPS_STATE_EVENT = "mdt-gps-state";
export function gpsStateChanged() { if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent(GPS_STATE_EVENT)); }

/** Whether the GPS was last asked to follow the phone (followGpsAgain) rather than to hold the project's area. */
let followWanted = false;
export const gpsFollowWanted = () => followWanted;
/**
 * Carta lucida: objects moved on the copy (asked: the map must not move away): the GPS pauses on the project like
 * focusProjectArea, but the 2D map is not framed again (detail.frame false), so the view stays where it is.
 */
export function holdOnProject() {
  followWanted = false; exploringNow = false; askedNow = false;
  try { if (localStorage.getItem(GPS_PAUSE_KEY) === "1") return; localStorage.setItem(GPS_PAUSE_KEY, "1"); } catch { /* storage unavailable */ }
  gpsStateChanged();
  if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent(FOCUS_AREA_EVENT, { detail: { frame: false } }));
}
export function focusProjectArea() {
  followWanted = false; exploringNow = false; askedNow = false;
  try { localStorage.setItem(GPS_PAUSE_KEY, "1"); } catch { /* storage unavailable */ }
  gpsStateChanged();
  if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent(FOCUS_AREA_EVENT));
}

/** The GPS follows the phone again (signed out, off the project): the pause dropped and the map's search told. */
export const FOLLOW_GPS_EVENT = "mdt-gps-follow";
export function followGpsAgain() {
  followWanted = true; exploringNow = false;
  try { localStorage.removeItem(GPS_PAUSE_KEY); } catch { /* storage unavailable */ }
  gpsStateChanged();
  if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent(FOLLOW_GPS_EVENT));
}

/** The person moved the map by hand (a drag, a pinch, a wheel): the GPS stops following so the map can be explored. */
export const EXPLORE_MAP_EVENT = "mdt-map-explore";
let exploringNow = false;
/** Exploring by hand right now (until the GPS follows again or the project's area is brought back). */
export const isExploring = () => exploringNow;
export const stopExploring = () => { exploringNow = false; };
export function exploringMap() { exploringNow = true; askedNow = false; if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent(EXPLORE_MAP_EVENT)); }
