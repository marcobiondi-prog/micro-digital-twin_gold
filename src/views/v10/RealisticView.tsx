/**
 * Vista «Realistica» (asked: the realistic view shown in the mock-up, beside 2D and 3D): the project's own realistic
 * models (views/v10/g3d-models, the ones the 3D and the Unreal export use) on its area, under a sky with the
 * simulation's sun, soft shadows and filmic tone mapping, turned with a finger. Prima / Dopo hides the interventions,
 * Gira turns the camera round, Video records a turn (webm), and the parent's card saves a picture or the Unreal scene.
 */
import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { Sky } from "three/examples/jsm/objects/Sky.js";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { RotateCw, SplitSquareHorizontal, Video, Sun, Moon, LoaderCircle } from "lucide-react";
import { modelSpots, prepareModel } from "@/views/v10/g3d-models";
import { setShadeTarget } from "@/views/ar-papillon";
import { realLinden } from "@/views/ar-linden";
import { realOlive } from "@/views/ar-olive";
import type { SimLayout } from "@/views/v10/map-area";
import { sunAt } from "@/models/sun-shadow";
import { cn } from "@/lib/utils";

export type RealisticApi = { picture: () => Promise<Blob | null>; video: (seconds?: number) => Promise<Blob | null> };
type When = { season: "inverno" | "primavera" | "estate" | "autunno"; hour: number; minute?: number; dst?: "solare" | "legale" | undefined };
const SEASON_IT = { inverno: "Inverno", primavera: "Primavera", estate: "Estate", autunno: "Autunno" } as const;

function canvasTexture(draw: (g: CanvasRenderingContext2D, s: number) => void, repeat: number): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = c.height = 512;
  draw(c.getContext("2d")!, 512);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(repeat, repeat);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

export default function RealisticView({ sim, ring, when, onApi, apiKey }: { sim: SimLayout; ring: Array<[number, number]>; when: When; onApi?: (api: RealisticApi | null) => void; apiKey?: string | undefined }) {
  const [photo3d, setPhoto3d] = useState(false);
  const host = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");
  const [after, setAfter] = useState(true);
  const [spin, setSpin] = useState(false);
  const [recording, setRecording] = useState(false);
  const live = useRef<{ models: THREE.Group; controls: OrbitControls; renderer: THREE.WebGLRenderer; draw: () => void; startTurn: (seconds: number) => Promise<void>; stopTurn: () => void } | null>(null);
  const [clock, setClockState] = useState<number | null>(null);
  const lastClock = useRef(-1);
  const setClock = (h: number) => { const q = Math.floor(h * 4); if (q !== lastClock.current) { lastClock.current = q; setClockState(h); } };
  const simKey = JSON.stringify(sim.data), ringKey = JSON.stringify(ring), whenKey = `${when.season}:${when.hour}:${when.minute ?? 0}`;

  useEffect(() => {
    const el = host.current;
    if (!el || ring.length < 3) return;
    let cancelled = false, frame = 0;
    setState("loading");
    let renderer: THREE.WebGLRenderer;
    try { renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true }); } catch { setState("error"); return; }
    const w = el.clientWidth || 400, h = el.clientHeight || 400;
    renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    renderer.setSize(w, h);
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 0.35;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.domElement.style.touchAction = "none";
    el.appendChild(renderer.domElement);

    // Metres around the area's middle: x east, z south, y up (as g3d-models lays its models).
    const lat0 = ring.reduce((t, p) => t + p[0], 0) / ring.length, lng0 = ring.reduce((t, p) => t + p[1], 0) / ring.length;
    const kx = 111_320 * Math.cos((lat0 * Math.PI) / 180);
    const xz = ([la, ln]: [number, number]) => ({ x: (ln - lng0) * kx, z: -(la - lat0) * 111_320 });
    const pts = ring.map(xz), span = Math.max(20, ...pts.map((p) => Math.hypot(p.x, p.z)));

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(40, w / h, 0.3, 6000);
    camera.position.set(-span * 0.75, span * 0.5, span * 0.9);

    // The sky, the sun and the night (asked: the turntable runs a day and a night): setHour puts the simulation's sun
    // for that clock time over the place — under the horizon it is night, lit faintly by the moon.
    const sky = new Sky();
    sky.scale.setScalar(5000);
    const u = sky.material.uniforms;
    u["turbidity"]!.value = 6; u["rayleigh"]!.value = 2; u["mieCoefficient"]!.value = 0.004; u["mieDirectionalG"]!.value = 0.8;
    scene.add(sky);
    const pmrem = new THREE.PMREMGenerator(renderer);
    scene.fog = new THREE.Fog(0xb9c6d6, span * 3, span * 14);
    const light = new THREE.DirectionalLight(0xffe6c2, 2.6);
    light.castShadow = true;
    light.shadow.mapSize.set(2048, 2048);
    const sc = light.shadow.camera;
    sc.left = -span * 1.4; sc.right = span * 1.4; sc.top = span * 1.4; sc.bottom = -span * 1.4; sc.far = span * 10;
    light.shadow.bias = -0.0004;
    const hemi = new THREE.HemisphereLight(0xbcd2ff, 0x5a4a35, 0.35);
    const moon = new THREE.DirectionalLight(0x9db4ff, 0);
    moon.position.set(-span, span * 2, span);
    scene.add(light, hemi, moon);
    const dayCol = new THREE.Color(0xffe6c2), lowCol = new THREE.Color(0xff9a55), fogDay = new THREE.Color(0xb9c6d6), fogNight = new THREE.Color(0x141b29);
    const envCache = new Map<number, THREE.Texture>();
    // The sails open with the light and furl at dusk (asked): fully open from 11° of sun, closed under 3°.
    let sails: THREE.Object3D | null = null, sailOpen = -1, nowHour = 0;
    // Google's photographed 3D (below) is unlit: it is dimmed by hand with the day and night.
    let tileDim = 1;
    const tilesRoot = new THREE.Group();
    const dimTiles = () => tilesRoot.traverse((o) => { const m = (o as THREE.Mesh).material as THREE.MeshBasicMaterial | undefined; if (m && "color" in m && m.color) m.color.setScalar(tileDim); });
    const setHour = (hourF: number) => {
      const hh = Math.floor(((hourF % 24) + 24) % 24), mm = Math.floor((hourF - Math.floor(hourF)) * 60);
      const sun = sunAt(lat0, lng0, when.season, hh, mm, when.dst ?? (when.season === "estate" || when.season === "primavera" ? "legale" : "solare"));
      const alt = sun?.alt ?? -0.5, az = sun?.az ?? 0;
      const dir = new THREE.Vector3(Math.sin(az) * Math.cos(alt), Math.sin(alt), -Math.cos(az) * Math.cos(alt)).normalize();
      const k = Math.max(0, Math.min(1, ((alt * 180) / Math.PI + 6) / 12));
      nowHour = hourF;
      tileDim = 0.22 + 0.78 * k; dimTiles();
      const open = Math.max(0, Math.min(1, ((alt * 180) / Math.PI - 3) / 8));
      if (sails && Math.abs(open - sailOpen) > 0.02) { sailOpen = open; setShadeTarget(sails, open); }
      u["sunPosition"]!.value.copy(dir);
      const lit = dir.clone(); lit.y = Math.max(0.08, lit.y);
      light.position.copy(lit.normalize()).multiplyScalar(span * 4);
      light.intensity = 2.6 * k;
      light.color.copy(lowCol).lerp(dayCol, Math.min(1, k * 1.6));
      hemi.intensity = 0.16 + 0.19 * k;
      moon.intensity = 0.9 * (1 - k);
      renderer.toneMappingExposure = 0.24 + 0.11 * k;
      (scene.fog as THREE.Fog).color.copy(fogNight).lerp(fogDay, k);
      const slot = Math.round(hourF) % 24; // the sky's light made once per hour of the day
      let env = envCache.get(slot);
      if (!env) { env = pmrem.fromScene(sky as unknown as THREE.Scene).texture; envCache.set(slot, env); }
      scene.environment = env;
      (scene as THREE.Scene & { environmentIntensity?: number }).environmentIntensity = 0.3 + 0.7 * k;
    };
    const startHour = when.hour + (when.minute ?? 0) / 60;
    setHour(startHour);

    // The ground: a field around, the area paved.
    const field = canvasTexture((g, s) => { g.fillStyle = "#6f6d45"; g.fillRect(0, 0, s, s); for (let i = 0; i < 9000; i++) { g.fillStyle = `rgba(${90 + Math.random() * 60},${100 + Math.random() * 50},${40 + Math.random() * 30},0.35)`; g.fillRect(Math.random() * s, Math.random() * s, 2, 5); } }, 60);
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(span * 40, span * 40), new THREE.MeshStandardMaterial({ map: field, roughness: 1 }));
    ground.rotation.x = -Math.PI / 2;
    ground.receiveShadow = true;
    scene.add(ground);
    // The place itself (asked: not only the interventions): the satellite photo of the area and its surroundings laid
    // on the ground (Esri World Imagery tiles, the 2D map's own imagery, stitched at zoom 19), and the buildings
    // around raised as plain blocks from the open map data.
    const flat: THREE.Object3D[] = [];
    const sat = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1 }));
    sat.rotation.x = -Math.PI / 2; sat.position.y = 0.01; sat.receiveShadow = true; sat.visible = false;
    scene.add(sat);
    flat.push(sat);
    void (async () => {
      try {
        const Z = 19, n = 2 ** Z, pad = span * 2.2;
        const toTile = (la: number, ln: number) => { const x = ((ln + 180) / 360) * n, r = (la * Math.PI) / 180; return [x, ((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * n] as const; };
        const dLa = pad / 111_320, dLn = pad / kx;
        const [x0f, y0f] = toTile(lat0 + dLa, lng0 - dLn), [x1f, y1f] = toTile(lat0 - dLa, lng0 + dLn);
        const x0 = Math.floor(x0f), y0 = Math.floor(y0f), x1 = Math.floor(x1f), y1 = Math.floor(y1f);
        if ((x1 - x0 + 1) * (y1 - y0 + 1) > 64) return;
        const c = document.createElement("canvas"); c.width = (x1 - x0 + 1) * 256; c.height = (y1 - y0 + 1) * 256;
        const g = c.getContext("2d")!;
        await Promise.all(Array.from({ length: (x1 - x0 + 1) * (y1 - y0 + 1) }, (_, i) => new Promise<void>((done) => {
          const tx = x0 + (i % (x1 - x0 + 1)), ty = y0 + Math.floor(i / (x1 - x0 + 1));
          const im = new Image(); im.crossOrigin = "anonymous";
          im.onload = () => { g.drawImage(im, (tx - x0) * 256, (ty - y0) * 256); done(); };
          im.onerror = () => done();
          im.src = `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${Z}/${ty}/${tx}`;
        })));
        if (cancelled) return;
        // The stitched tiles' corners back to metres round the area's middle.
        const fromTile = (x: number, y: number) => { const ln = (x / n) * 360 - 180, la = (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / n))) * 180) / Math.PI; return xz([la, ln]); };
        const nw = fromTile(x0, y0), se = fromTile(x1 + 1, y1 + 1);
        const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 8;
        (sat.material as THREE.MeshStandardMaterial).map = tex; (sat.material as THREE.MeshStandardMaterial).needsUpdate = true;
        sat.scale.set(se.x - nw.x, se.z - nw.z, 1);
        sat.position.set((nw.x + se.x) / 2, 0.01, (nw.z + se.z) / 2);
        sat.visible = true;
      } catch { /* offline: the field stays */ }
    })();
    // The place in 3D (asked): Google's photorealistic 3D tiles (buildings, trees, ground as photographed) round the
    // area, turned so the area's middle is the origin and up is +y, with the ground under the middle brought to 0.
    // Until they arrive — or without them (no key, the Map Tiles API off, offline) — the flat photo and blocks stay.
    let tiles: { update: () => void; setCamera: (c: THREE.Camera) => void; setResolutionFromRenderer: (c: THREE.Camera, r: THREE.WebGLRenderer) => void; dispose: () => void; group: THREE.Group } | null = null;
    let grounded = false;
    if (apiKey) void (async () => {
      try {
        const [{ TilesRenderer }, plugins, { DRACOLoader }] = await Promise.all([import("3d-tiles-renderer"), import("3d-tiles-renderer/plugins"), import("three/examples/jsm/loaders/DRACOLoader.js")]);
        if (cancelled) return;
        const t = new TilesRenderer();
        t.registerPlugin(new plugins.GoogleCloudAuthPlugin({ apiToken: apiKey, autoRefreshToken: true }));
        t.registerPlugin(new plugins.TileCompressionPlugin());
        t.registerPlugin(new plugins.TilesFadePlugin());
        t.registerPlugin(new plugins.GLTFExtensionsPlugin({ dracoLoader: new DRACOLoader().setDecoderPath("https://www.gstatic.com/draco/versioned/decoders/1.5.7/") }));
        t.registerPlugin(new plugins.ReorientationPlugin({ lat: (lat0 * Math.PI) / 180, lon: (lng0 * Math.PI) / 180, height: 0, recenter: true }));
        t.setCamera(camera);
        t.setResolutionFromRenderer(camera, renderer);
        t.addEventListener("load-model", (e: { scene?: THREE.Object3D }) => {
          e.scene?.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) m.receiveShadow = true; });
          dimTiles();
          if (!photo3dOn) { photo3dOn = true; setPhoto3d(true); }
        });
        tilesRoot.add(t.group as unknown as THREE.Object3D);
        scene.add(tilesRoot);
        tiles = t as unknown as typeof tiles;
      } catch { /* no 3D tiles: the flat photo stays */ }
    })();
    let photo3dOn = false;
    const ray = new THREE.Raycaster(new THREE.Vector3(0, 4000, 0), new THREE.Vector3(0, -1, 0));
    for (const o of (sim.kind === "piazza" ? sim.real ?? [] : []).filter((r) => r.kind === "edificio" && r.ring.length >= 3)) {
      const shp = new THREE.Shape(o.ring.map((p) => { const q = xz(p); return new THREE.Vector2(q.x, -q.z); }));
      const b = new THREE.Mesh(new THREE.ExtrudeGeometry(shp, { depth: 9, bevelEnabled: false }), new THREE.MeshStandardMaterial({ color: 0xd9d2c5, roughness: 0.9 }));
      b.rotation.x = -Math.PI / 2; b.castShadow = true; b.receiveShadow = true;
      scene.add(b); flat.push(b);
    }
    const paving = canvasTexture((g, s) => { g.fillStyle = "#857b6c"; g.fillRect(0, 0, s, s); const n = 8, q = s / n; for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) { const v = 118 + Math.random() * 26; g.fillStyle = `rgb(${v},${v - 8},${v - 20})`; g.fillRect(x * q + 2, y * q + 2, q - 4, q - 4); } }, 1);
    paving.repeat.set(1 / 8, 1 / 8);
    const shape = new THREE.Shape(pts.map((p) => new THREE.Vector2(p.x, -p.z)));
    const piazza = new THREE.Mesh(new THREE.ShapeGeometry(shape), new THREE.MeshStandardMaterial({ map: paving, roughness: 0.85, transparent: true, opacity: 0.3 }));
    piazza.rotation.x = -Math.PI / 2;
    piazza.position.y = 0.03;
    piazza.receiveShadow = true;
    scene.add(piazza);

    const models = new THREE.Group();
    scene.add(models);
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.target.set(0, 1.5, 0);
    controls.enableDamping = true;
    controls.maxPolarAngle = Math.PI * 0.48;
    controls.minDistance = 5;
    controls.maxDistance = span * 6;
    // Turntable (asked): exactly one full turn that ends where it began, a zoom out and back in over it, and the
    // day's clock run through it — from the simulation's hour round 24 hours back to it (day, dusk, night, dawn).
    let turn: { from: number; last: number; done: number; pos: THREE.Vector3; base: number; end: () => void } | null = null;
    // Before turning, the camera finds the best spot (asked): the interventions framed whole (their bounding sphere,
    // or the area when there are none or they are hidden), seen from 32° up on the side it already looks from, and
    // glides there in under a second; the turn then runs round that framing and ends on it.
    let intro: { fromPos: THREE.Vector3; fromTarget: THREE.Vector3; toPos: THREE.Vector3; toTarget: THREE.Vector3; t0: number; then: () => void } | null = null;
    const bestView = () => {
      const box = new THREE.Box3();
      if (models.visible && models.children.length) box.setFromObject(models);
      if (box.isEmpty()) box.setFromObject(piazza);
      const sph = box.getBoundingSphere(new THREE.Sphere());
      const target = sph.center.clone(); target.y = Math.min(Math.max(target.y, 0.5), 2.5);
      const r = Math.max(6, sph.radius), fov = (camera.fov * Math.PI) / 180;
      const dist = Math.min(controls.maxDistance, (r / Math.sin(fov / 2)) * 0.85);
      const az = controls.getAzimuthalAngle(), polar = (58 * Math.PI) / 180;
      const pos = target.clone().add(new THREE.Vector3(Math.sin(az) * Math.sin(polar), Math.cos(polar), Math.cos(az) * Math.sin(polar)).multiplyScalar(dist));
      return { pos, target };
    };
    const startTurn = (seconds: number) => new Promise<void>((resolve) => {
      const best = bestView();
      const begin = () => {
        const off = camera.position.clone().sub(controls.target);
        const a = controls.getAzimuthalAngle();
        turn = { from: a, last: a, done: 0, pos: camera.position.clone(), base: off.length(), end: resolve };
        controls.autoRotateSpeed = 60 / seconds;
        controls.autoRotate = true;
      };
      intro = { fromPos: camera.position.clone(), fromTarget: controls.target.clone(), toPos: best.pos, toTarget: best.target, t0: performance.now(), then: begin };
    });
    const draw = () => {
      if (intro) {
        const t = Math.min(1, (performance.now() - intro.t0) / 900), e = t * t * (3 - 2 * t);
        camera.position.lerpVectors(intro.fromPos, intro.toPos, e);
        controls.target.lerpVectors(intro.fromTarget, intro.toTarget, e);
        if (t >= 1) { const then = intro.then; intro = null; then(); }
      }
      if (turn) {
        const a = controls.getAzimuthalAngle();
        let d = a - turn.last; if (d > Math.PI) d -= Math.PI * 2; if (d < -Math.PI) d += Math.PI * 2;
        turn.done += Math.abs(d); turn.last = a;
        const p = Math.min(1, turn.done / (Math.PI * 2));
        if (p >= 1) {
          controls.autoRotate = false;
          camera.position.copy(turn.pos);
          setHour(startHour);
          const end = turn.end; turn = null; end();
          setClock(startHour);
        } else {
          const off = camera.position.clone().sub(controls.target);
          off.setLength(turn.base * (1 + 0.3 * Math.sin(p * Math.PI * 2)));
          camera.position.copy(controls.target).add(off);
          const h = startHour + 24 * p;
          setHour(h);
          setClock(h);
        }
      }
      if (tiles) {
        camera.updateMatrixWorld();
        tiles.setResolutionFromRenderer(camera, renderer);
        tiles.update();
        // Once the ground under the area's middle is there, it is put at height 0 and the flat stand-ins go.
        if (photo3dOn && !grounded) {
          tilesRoot.position.y = 0; tilesRoot.updateMatrixWorld(true);
          const hit = ray.intersectObject(tilesRoot, true)[0];
          if (hit) { tilesRoot.position.y = -hit.point.y; grounded = true; for (const o of flat) o.visible = false; ground.visible = false; (piazza.material as THREE.MeshStandardMaterial).opacity = 0.12; }
        }
      }
      controls.update();
      renderer.render(scene, camera);
    };
    live.current = { models, controls, renderer, draw, startTurn, stopTurn: () => {
      intro = null;
      if (!turn) return;
      // Stopped by hand: the view stays where it is, in daylight (asked) — the simulation's hour if the sun is up
      // then, else midday.
      controls.autoRotate = false;
      const sunNow = sunAt(lat0, lng0, when.season, Math.floor(startHour), Math.round((startHour % 1) * 60), when.dst ?? (when.season === "estate" || when.season === "primavera" ? "legale" : "solare"));
      const lit = sunNow && (sunNow.alt * 180) / Math.PI >= 10 ? startHour : 12;
      setHour(lit); setClock(lit);
      const end = turn.end; turn = null; end();
    } };
    const loop = () => { frame = requestAnimationFrame(loop); draw(); };
    loop();
    const onResize = () => { const W = el.clientWidth, H = el.clientHeight; if (!W || !H) return; renderer.setSize(W, H); camera.aspect = W / H; camera.updateProjectionMatrix(); };
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(onResize) : null;
    ro?.observe(el);

    // The models of the layout, each at its spot (built once per kind, copied for the others).
    void (async () => {
      try {
        const built = modelSpots(sim, { lat: lat0, lng: lng0 }, false);
        const made = new Map<string, THREE.Object3D | null>();
        // Trees as full-leaved lindens and olives (three variants), the most legible crowns in this light.
        const treeVariants = [() => realLinden({ h: 7.5, w: 6 }, 11), () => realOlive({ h: 5, w: 5 }, 23), () => realLinden({ h: 6.5, w: 5.5 }, 37)];
        let treeN = 0;
        for (const sp of built.spots) {
          if (cancelled) return;
          if (sp.key.startsWith("tree")) {
            const k = `realtree:${treeN++ % treeVariants.length}`;
            if (!made.has(k)) made.set(k, await Promise.resolve().then(treeVariants[Number(k.split(":")[1])]!).catch(() => null));
            const t = made.get(k);
            if (t) { const c = t.clone(true); c.position.set(sp.x ?? 0, sp.up ?? 0, sp.z ?? 0); c.rotation.y = (sp.yaw ?? 0) + treeN; c.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) { m.castShadow = true; m.receiveShadow = true; } }); models.add(c); }
            continue;
          }
          // A sail is built for each spot: its opening and furling runs on the built model, which a copy would lose.
          const fresh = sp.key.startsWith("pap");
          if (fresh || !made.has(sp.key)) { const o = await Promise.resolve().then(() => built.build(sp.key)).catch(() => null); made.set(sp.key, o ? (fresh ? o : await prepareModel(o).catch(() => o)) : null); }
          const src = made.get(sp.key);
          if (!src) continue;
          const copy = fresh ? src : src.clone(true);
          copy.position.set(sp.x ?? 0, sp.up ?? 0, sp.z ?? 0);
          copy.rotation.y = sp.yaw ?? 0;
          copy.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) { m.castShadow = true; m.receiveShadow = true; } });
          models.add(copy);
        }
        sails = models; sailOpen = -1; setHour(nowHour);
        if (!cancelled) setState("ready");
      } catch { if (!cancelled) setState("error"); }
    })();

    return () => {
      cancelled = true;
      cancelAnimationFrame(frame);
      ro?.disconnect();
      controls.dispose();
      tiles?.dispose();
      envCache.forEach((t) => t.dispose());
      pmrem.dispose();
      renderer.dispose();
      renderer.domElement.remove();
      live.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [simKey, ringKey, whenKey, apiKey]);

  useEffect(() => { if (live.current) live.current.models.visible = after; }, [after, state]);
  // Giro automatico: one turn of 15 s, then it stops where it began.
  useEffect(() => {
    const l = live.current;
    if (!l) return;
    if (spin) void l.startTurn(15).then(() => setSpin(false));
    else l.stopTurn();
  }, [spin]); // eslint-disable-line react-hooks/exhaustive-deps

  // What the card under the view uses: a picture of the view now, and a turn recorded as a video.
  useEffect(() => {
    const api: RealisticApi = {
      picture: () => new Promise((resolve) => { const l = live.current; if (!l) return resolve(null); l.draw(); l.renderer.domElement.toBlob((b) => resolve(b), "image/png"); }),
      video: async (seconds = 8) => {
        const l = live.current;
        const canvas = l?.renderer.domElement as (HTMLCanvasElement & { captureStream?: (fps: number) => MediaStream }) | undefined;
        if (!l || !canvas?.captureStream || typeof MediaRecorder === "undefined") return null;
        const type = ["video/mp4", "video/webm;codecs=vp9", "video/webm"].find((t) => MediaRecorder.isTypeSupported(t)) ?? "video/webm";
        const rec = new MediaRecorder(canvas.captureStream(30), { mimeType: type });
        const parts: Blob[] = [];
        rec.ondataavailable = (e) => { if (e.data.size) parts.push(e.data); };
        const done = new Promise<Blob>((resolve) => { rec.onstop = () => resolve(new Blob(parts, { type })); });
        l.stopTurn(); setSpin(false); setRecording(true);
        rec.start(250);
        await l.startTurn(seconds); // one full turn with its day and night, back where it began
        rec.stop();
        const blob = await done;
        setRecording(false);
        return blob;
      },
    };
    onApi?.(api);
    return () => onApi?.(null);
  }, [onApi]);

  const pill = "pointer-events-auto inline-flex items-center gap-1.5 rounded-full border border-white/20 bg-black/55 px-3 py-2 text-[13px] font-semibold text-white backdrop-blur-md";
  return (
    <div className="relative h-full w-full bg-[#1b2230]">
      <div ref={host} className="absolute inset-0" />
      <div className="pointer-events-none absolute inset-x-3 top-3 flex items-start justify-between gap-2">
        <span className={pill}>{(() => { const h = clock ?? when.hour; const hh = ((Math.floor(h) % 24) + 24) % 24; return hh >= 7 && hh < 19 ? <Sun className="size-4" aria-hidden="true" /> : <Moon className="size-4" aria-hidden="true" />; })()}{SEASON_IT[when.season]} · ore {(() => { const h = clock ?? when.hour + (when.minute ?? 0) / 60, hh = Math.floor(((h % 24) + 24) % 24), mm = Math.floor((h - Math.floor(h)) * 60); return `${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}`; })()}</span>
        <span className="rounded-full bg-amber-400 px-2.5 py-1 text-[11.5px] font-bold text-black shadow">Vista realistica</span>
      </div>
      {state !== "ready" && (
        <div className="pointer-events-none absolute inset-0 grid place-items-center">
          <span className={pill}>{state === "error" ? "Vista realistica non disponibile su questo dispositivo" : <><LoaderCircle className="size-4 animate-spin" aria-hidden="true" />Preparo la scena…</>}</span>
        </div>
      )}
      {photo3d && <span className="pointer-events-none absolute bottom-14 left-3 text-[11px] font-semibold text-white/85 [text-shadow:0_1px_2px_rgb(0_0_0/0.8)]">Google · 3D fotorealistico</span>}
      <div className="pointer-events-none absolute inset-x-0 bottom-3 flex justify-center gap-2">
        <button type="button" onClick={() => setAfter((a) => !a)} aria-pressed={!after} className={cn(pill, !after && "bg-white text-black")}><SplitSquareHorizontal className="size-4" aria-hidden="true" />{after ? "Prima / Dopo" : "Prima · senza interventi"}</button>
        <button type="button" onClick={() => setSpin((s) => !s)} aria-pressed={spin} className={cn(pill, spin && "bg-white text-black")}><RotateCw className="size-4" aria-hidden="true" />{spin ? "Ferma il giro" : "Giro giorno e notte"}</button>
        {recording && <span className={pill}><Video className="size-4 text-red-400" aria-hidden="true" />Registro…</span>}
      </div>
    </div>
  );
}
