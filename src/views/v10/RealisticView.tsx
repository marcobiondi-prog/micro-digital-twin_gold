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
import { RotateCw, SplitSquareHorizontal, Video, Sun, LoaderCircle } from "lucide-react";
import { modelSpots, prepareModel } from "@/views/v10/g3d-models";
import { realLinden } from "@/views/ar-linden";
import { realOlive } from "@/views/ar-olive";
import type { SimLayout } from "@/views/v10/map-area";
import { sunAt } from "@/models/sun-shadow";
import { cn } from "@/lib/utils";

export type RealisticApi = { picture: () => Promise<Blob | null>; video: (seconds?: number) => Promise<Blob | null> };
type When = { season: "inverno" | "primavera" | "estate" | "autunno"; hour: number; minute?: number };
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

export default function RealisticView({ sim, ring, when, onApi }: { sim: SimLayout; ring: Array<[number, number]>; when: When; onApi?: (api: RealisticApi | null) => void }) {
  const host = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");
  const [after, setAfter] = useState(true);
  const [spin, setSpin] = useState(false);
  const [recording, setRecording] = useState(false);
  const live = useRef<{ models: THREE.Group; controls: OrbitControls; renderer: THREE.WebGLRenderer; draw: () => void } | null>(null);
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

    // The simulation's sun (its season and hour), the sky lit by it.
    const sun = sunAt(lat0, lng0, when.season, when.hour, when.minute ?? 0);
    const alt = Math.max(0.12, sun?.alt ?? 0.9), az = sun?.az ?? Math.PI * 0.8;
    const dir = new THREE.Vector3(Math.sin(az) * Math.cos(alt), Math.sin(alt), -Math.cos(az) * Math.cos(alt)).normalize();
    const sky = new Sky();
    sky.scale.setScalar(5000);
    const u = sky.material.uniforms;
    u["turbidity"]!.value = 6; u["rayleigh"]!.value = 2; u["mieCoefficient"]!.value = 0.004; u["mieDirectionalG"]!.value = 0.8;
    u["sunPosition"]!.value.copy(dir);
    scene.add(sky);
    const pmrem = new THREE.PMREMGenerator(renderer);
    scene.environment = pmrem.fromScene(sky as unknown as THREE.Scene).texture;
    scene.fog = new THREE.Fog(0xb9c6d6, span * 3, span * 14);
    const light = new THREE.DirectionalLight(0xffe6c2, 2.6);
    light.position.copy(dir).multiplyScalar(span * 4);
    light.castShadow = true;
    light.shadow.mapSize.set(2048, 2048);
    const sc = light.shadow.camera;
    sc.left = -span * 1.4; sc.right = span * 1.4; sc.top = span * 1.4; sc.bottom = -span * 1.4; sc.far = span * 10;
    light.shadow.bias = -0.0004;
    scene.add(light, new THREE.HemisphereLight(0xbcd2ff, 0x5a4a35, 0.35));

    // The ground: a field around, the area paved.
    const field = canvasTexture((g, s) => { g.fillStyle = "#6f6d45"; g.fillRect(0, 0, s, s); for (let i = 0; i < 9000; i++) { g.fillStyle = `rgba(${90 + Math.random() * 60},${100 + Math.random() * 50},${40 + Math.random() * 30},0.35)`; g.fillRect(Math.random() * s, Math.random() * s, 2, 5); } }, 60);
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(span * 40, span * 40), new THREE.MeshStandardMaterial({ map: field, roughness: 1 }));
    ground.rotation.x = -Math.PI / 2;
    ground.receiveShadow = true;
    scene.add(ground);
    const paving = canvasTexture((g, s) => { g.fillStyle = "#857b6c"; g.fillRect(0, 0, s, s); const n = 8, q = s / n; for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) { const v = 118 + Math.random() * 26; g.fillStyle = `rgb(${v},${v - 8},${v - 20})`; g.fillRect(x * q + 2, y * q + 2, q - 4, q - 4); } }, 1);
    paving.repeat.set(1 / 8, 1 / 8);
    const shape = new THREE.Shape(pts.map((p) => new THREE.Vector2(p.x, -p.z)));
    const piazza = new THREE.Mesh(new THREE.ShapeGeometry(shape), new THREE.MeshStandardMaterial({ map: paving, roughness: 0.85 }));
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
    // Turntable (asked faster, with a zoom out and in over each round): a full turn in 15 s (OrbitControls: speed 2 =
    // 30 s a turn), the camera's distance swinging from 30 % nearer to 30 % farther than where the turn began.
    controls.autoRotateSpeed = 4;
    let turnBase = 0, turnFrom = 0;
    const draw = () => {
      if (controls.autoRotate) {
        const off = camera.position.clone().sub(controls.target);
        if (!turnBase) { turnBase = off.length(); turnFrom = controls.getAzimuthalAngle(); }
        const phase = controls.getAzimuthalAngle() - turnFrom;
        off.setLength(turnBase * (1 + 0.3 * Math.sin(phase)));
        camera.position.copy(controls.target).add(off);
      } else turnBase = 0;
      controls.update();
      renderer.render(scene, camera);
    };
    live.current = { models, controls, renderer, draw };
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
          if (!made.has(sp.key)) { const o = await Promise.resolve().then(() => built.build(sp.key)).catch(() => null); made.set(sp.key, o ? await prepareModel(o).catch(() => o) : null); }
          const src = made.get(sp.key);
          if (!src) continue;
          const copy = src.clone(true);
          copy.position.set(sp.x ?? 0, sp.up ?? 0, sp.z ?? 0);
          copy.rotation.y = sp.yaw ?? 0;
          copy.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) { m.castShadow = true; m.receiveShadow = true; } });
          models.add(copy);
        }
        if (!cancelled) setState("ready");
      } catch { if (!cancelled) setState("error"); }
    })();

    return () => {
      cancelled = true;
      cancelAnimationFrame(frame);
      ro?.disconnect();
      controls.dispose();
      pmrem.dispose();
      renderer.dispose();
      renderer.domElement.remove();
      live.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [simKey, ringKey, whenKey]);

  useEffect(() => { if (live.current) live.current.models.visible = after; }, [after, state]);
  useEffect(() => { if (live.current) live.current.controls.autoRotate = spin; }, [spin, state]);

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
        const was = l.controls.autoRotate, speed = l.controls.autoRotateSpeed;
        l.controls.autoRotate = true; l.controls.autoRotateSpeed = 60 / seconds; setRecording(true); // one full turn in the video
        rec.start(250);
        await new Promise((r) => window.setTimeout(r, seconds * 1000));
        rec.stop();
        const blob = await done;
        l.controls.autoRotate = was; l.controls.autoRotateSpeed = speed; setRecording(false);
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
        <span className={pill}><Sun className="size-4" aria-hidden="true" />{SEASON_IT[when.season]} · ore {String(when.hour).padStart(2, "0")}:{String(when.minute ?? 0).padStart(2, "0")}</span>
        <span className="rounded-full bg-amber-400 px-2.5 py-1 text-[11.5px] font-bold text-black shadow">Vista realistica</span>
      </div>
      {state !== "ready" && (
        <div className="pointer-events-none absolute inset-0 grid place-items-center">
          <span className={pill}>{state === "error" ? "Vista realistica non disponibile su questo dispositivo" : <><LoaderCircle className="size-4 animate-spin" aria-hidden="true" />Preparo la scena…</>}</span>
        </div>
      )}
      <div className="pointer-events-none absolute inset-x-0 bottom-3 flex justify-center gap-2">
        <button type="button" onClick={() => setAfter((a) => !a)} aria-pressed={!after} className={cn(pill, !after && "bg-white text-black")}><SplitSquareHorizontal className="size-4" aria-hidden="true" />{after ? "Prima / Dopo" : "Prima · senza interventi"}</button>
        <button type="button" onClick={() => setSpin((s) => !s)} aria-pressed={spin} className={cn(pill, spin && "bg-white text-black")}><RotateCw className="size-4" aria-hidden="true" />{spin ? "Ferma il giro" : "Giro automatico"}</button>
        {recording && <span className={pill}><Video className="size-4 text-red-400" aria-hidden="true" />Registro…</span>}
      </div>
    </div>
  );
}
