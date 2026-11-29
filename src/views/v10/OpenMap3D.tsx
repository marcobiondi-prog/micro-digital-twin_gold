import { exploringMap } from "@/lib/gps-hold";
import { useEffect, useRef, useState } from "react";
import { useModels3D } from "@/lib/use-ios-3d";
import { Crosshair, LoaderCircle } from "lucide-react";
import "maplibre-gl/dist/maplibre-gl.css";
import type { Ring } from "@/models/place-area";
import { addAreaLayers, addSimLayers, personElement, placePinElement, setAreaData, setFadedOriginal, setSimData, SIM_TREES_3D, type SimLayout, MAP_LOCALE } from "@/views/v10/map-area";
import type { GeoJSONSource, Map as MlMap } from "maplibre-gl";
import { useSimWhen } from "@/models/sim-when";
import { sunAt } from "@/models/sun-shadow";
import type { SimThreeLayer } from "@/views/v10/three-layer";
import { spotsKey, type ColleagueSpot } from "@/lib/colleagues";

/**
 * 3D view without the browser key: an open vector map tilted, with the buildings raised from their heights and a pin
 * on the place. Loaded only when 3D opens; one finger moves, two fingers turn and tilt it ([data-map-gestures]).
 */
const STYLE = "https://tiles.openfreemap.org/styles/liberty";

type Camera = { center: [number, number]; zoom: number; pitch: number; bearing: number };

export function OpenMap3D({ lat, lng, label, zoom, area = [], sim = null, original = null, follow = false, people = [] }: { original?: SimLayout | null; lat: number; lng: number; label: string; zoom: number; area?: Ring; sim?: SimLayout | null; follow?: boolean; people?: ColleagueSpot[] }) {
  type Mark = { setLngLat: (p: [number, number]) => Mark; addTo: (m: unknown) => Mark; remove: () => void };
  const markerLib = useRef<{ Marker: new (o: Record<string, unknown>) => Mark } | null>(null);
  const peopleMarks = useRef(new Map<string, Mark>());
  // Built once per place: a GPS fix of a few metres moves the pin, it no longer rebuilds the whole 3D map.
  const anchor = useRef({ lat, lng });
  if (!follow && Math.hypot((anchor.current.lat - lat) * 111_320, (anchor.current.lng - lng) * 111_320 * Math.cos((lat * Math.PI) / 180)) > 30) anchor.current = { lat, lng };
  const { lat: aLat, lng: aLng } = anchor.current;
  const markerRef = useRef<{ setLngLat: (p: [number, number]) => unknown } | null>(null);
  const areaKey = JSON.stringify(area);
  const host = useRef<HTMLDivElement>(null);
  const mapRef = useRef<{ easeTo: (c: Camera & { duration: number }) => void } | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");
  // iPhone and iPad: plain shapes, or the light realistic models once turned on (Safari froze on the full ones).
  const models = useModels3D();
  // The simulation's objects are drawn by three.js inside the map (views/v10/three-layer): real models lit by the
  // simulation's sun, with shadows. The map is built once per place; the objects and the light follow the levers.
  const engine = useRef<{ map: MlMap; three: SimThreeLayer | null } | null>(null);
  const when = useSimWhen(sim?.kind === "vigneto" ? "vineyard" : "urban");
  const sun = when ? sunAt(lat, lng, when.season, when.hour, when.minute ?? 0, when.dst) : null;
  const simKey = JSON.stringify(sim), sunKey = sun ? `${sun.az.toFixed(3)},${sun.alt.toFixed(3)}` : "notte";
  const camera: Camera = { center: [lng, lat], zoom, pitch: 60, bearing: -20 };
  useEffect(() => {
    let cancelled = false, remove: (() => void) | undefined;
    setState("loading");
    void import("maplibre-gl").then(({ default: maplibregl }) => {
      if (cancelled || !host.current) return;
      const map = new maplibregl.Map({ container: host.current, style: STYLE, locale: MAP_LOCALE, ...camera, maxPitch: 75, attributionControl: false, dragPan: true, touchZoomRotate: true, touchPitch: true });
      // Moved by hand: exploring, the GPS stops following.
      map.on("movestart", (e: { originalEvent?: unknown }) => { if (e.originalEvent) exploringMap(); });
      map.on("load", () => {
        // The style already raises buildings only at close zoom: make sure they stand up wherever there are heights.
        if (!map.getLayer("building-3d") && map.getSource("openmaptiles")) {
          map.addLayer({ id: "building-3d-raised", type: "fill-extrusion", source: "openmaptiles", "source-layer": "building", minzoom: 14,
            paint: { "fill-extrusion-color": "#c9ccd3", "fill-extrusion-height": ["coalesce", ["get", "render_height"], 8], "fill-extrusion-base": ["coalesce", ["get", "render_min_height"], 0], "fill-extrusion-opacity": 0.85 } });
        }
        // The area drawn with pins on the 2D map, on the ground under the raised buildings.
        addAreaLayers(map);
        setAreaData(map, area);
        // The simulation inside it: lawn, shade, zones and lines on the ground, the trees raised as crowns.
        addSimLayers(map, aLat, true);
        let three: SimThreeLayer | null = null;
        // iPhone and iPad: the light extruded shapes, unless the light realistic models were turned on (the full ones
        // froze the 3D on a change).
        if (models === "shapes") { engine.current = { map, three: null }; setState("ready"); return; }
        void import("@/views/v10/three-layer").then(({ simThreeLayer }) => {
          if (cancelled) return;
          three = simThreeLayer(maplibregl, [aLng, aLat], models === "lite");
          map.addLayer(three);
          engine.current = { map, three };
          setState("ready");
        }).catch(() => { engine.current = { map, three: null }; if (!cancelled) setState("ready"); });
        engine.current = { map, three };
      });
      map.on("error", (e) => {
        // Non-fatal errors like missing tiles or glyphs must never kill the 3D view
        console.warn("[OpenMap3D] non-fatal map error:", e);
      });
      map.on("webglcontextlost", () => { if (!cancelled) setState("error"); });
      markerLib.current = maplibregl as unknown as { Marker: new (o: Record<string, unknown>) => Mark };
      markerRef.current = new maplibregl.Marker({ element: placePinElement(), anchor: "bottom" }).setLngLat([lng, lat]).setPopup(new maplibregl.Popup({ offset: 38 }).setText(label)).addTo(map);
      mapRef.current = map;
      remove = () => map.remove();
    }).catch(() => { if (!cancelled) setState("error"); });
    return () => { cancelled = true; mapRef.current = null; markerRef.current = null; engine.current = null; peopleMarks.current.forEach((m) => m.remove()); peopleMarks.current.clear(); remove?.(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [aLat, aLng, zoom, models]);
  // The pin and the drawn area follow without rebuilding the map.
  useEffect(() => {
    markerRef.current?.setLngLat([lng, lat]);
    // Following the phone: the camera glides after the pin, keeping the person's zoom, tilt and turn.
    if (follow && state === "ready") (mapRef.current as unknown as { easeTo: (o: Record<string, unknown>) => void } | null)?.easeTo({ center: [lng, lat], duration: 900 });
  }, [lat, lng, state, follow]);
  // Progetti condivisi: the colleagues connected now, by name, where their phone's GPS puts them (as on the 2D map).
  const peopleKey = spotsKey(people);
  useEffect(() => {
    const map = mapRef.current, lib = markerLib.current;
    if (state !== "ready" || !map || !lib) return;
    const marks = peopleMarks.current, keep = new Set<string>();
    for (const p of people) {
      keep.add(p.id);
      const m = marks.get(p.id);
      if (m) m.setLngLat([p.lng, p.lat]);
      else marks.set(p.id, new lib.Marker({ element: personElement(p.name, p.avatar, p.note, p.away), anchor: "bottom" }).setLngLat([p.lng, p.lat]).addTo(map));
    }
    for (const [id, m] of marks) if (!keep.has(id)) { m.remove(); marks.delete(id); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state, peopleKey]);
  useEffect(() => {
    const e = engine.current;
    if (state === "ready" && e) setAreaData(e.map, area);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state, areaKey]);
  // The levers and the clock: the ground shapes on the map's own layers, the objects (and, without three.js, the old
  // extruded slabs) and the sun in the three.js layer — no rebuilding of the map.
  useEffect(() => {
    const e = engine.current;
    if (state !== "ready" || !e) return;
    setSimData(e.map, sim, true);
    if (e.three) {
      (e.map.getSource(SIM_TREES_3D) as GeoJSONSource | undefined)?.setData({ type: "FeatureCollection", features: [] });
      e.three.update(sim, sun ? { az: sun.az, alt: sun.alt } : null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state, simKey, sunKey]);
  // The admin's original under the sheet, faded (asked: admin alpha, guest full).
  const originalKey = JSON.stringify(original);
  useEffect(() => {
    const e = engine.current;
    if (state !== "ready" || !e) return;
    try { setFadedOriginal(e.map, original); } catch { /* the style is being replaced */ }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state, originalKey]);
  const recenter = () => mapRef.current?.easeTo({ ...camera, duration: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 800 });
  return (
    <div data-map-gestures="" className="relative h-full w-full touch-none overflow-hidden bg-card">
      <div ref={host} className="h-full w-full" role="img" aria-label={`Vista 3D di ${label}`} />
      {state === "ready" && <button type="button" onClick={recenter} aria-label="Ricentra la vista 3D sul punto" className="absolute left-2 top-2 grid size-9 place-items-center rounded-full border border-border/60 bg-background/90 text-foreground shadow-sm backdrop-blur"><Crosshair className="size-4" aria-hidden="true" /></button>}
      {state === "loading" && <div className="pointer-events-none absolute inset-0 grid place-items-center text-muted-foreground"><LoaderCircle className="size-5 animate-spin" aria-label="Caricamento vista 3D" /></div>}
      {state === "error" && <p role="status" className="absolute inset-0 grid place-items-center px-4 text-center text-sm text-muted-foreground">Vista 3D non disponibile in questo momento.</p>}
    </div>
  );
}
