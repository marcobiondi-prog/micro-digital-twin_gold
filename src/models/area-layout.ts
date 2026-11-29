import { ringAreaM2, ringContains, type Ring } from "./place-area";
import { sunPath, sunShare } from "./sun-exposure";
import { clipBox } from "./drape";

/**
 * The simulation drawn inside the area: where the piazza's trees, lawn and shade go, or how the vineyard's three zones,
 * drip lines, shade cloth and windbreak sit. Automatic from the levers (counts and percentages), with optional hand
 * edits: a tree moved, the lawn's or the shade's centre moved, the windbreak's side. Pure geometry in [lat, lng].
 */
export type LatLng = [number, number];
/**
 * `best`: the piazza laid out where the summer sun hits most (models/sun-exposure) instead of lawn west, shade east.
 * `onlyDrawn`: only what was drawn by hand — the Prato and Pergolato zones, the trees in the Alberi zones — and nothing
 * placed automatically around them.
 */
export type LayoutEdits = { trees?: Array<LatLng | null>; misters?: Array<LatLng | null>; sprinklers?: Array<LatLng | null>; lawnAt?: LatLng | null; shadeAt?: LatLng | null; lawnAngle?: number | null; shadeAngle?: number | null; windAt?: LatLng | null; best?: boolean; onlyDrawn?: boolean };

/** `exact`: the very ring of a zone drawn by hand (a Prato or Pergolato zone), not a strip of grid cells. `angle`: explicit free orientation (radians, 0 = east, counter-clockwise). */
export type Patch = { ring: Ring; kind: "lawn" | "shade" | "zone" | "cloth"; zone?: number; exact?: boolean; angle?: number; tri?: Ring };
export type Line = { line: Ring; kind: "drip" | "main" | "wind" | "seam"; zone?: number; strength?: number };
/**
 * `sunny`: with `best`, the share of the area in the summer sun for most of the day (0–1), to say why. `lawnM2` /
 * `shadeM2`: the m² actually drawn as lawn and pergola; `lawnTarget` / `shadeTarget`: the m² the simulation counts
 * (the lever's share of the usable surface), so the map can say when there is no room for all of it.
 */
/** `misters`: every misting pole, those in the zones drawn for them first (`mistersInZones` of them), then the ones the app places. */
export type PiazzaLayout = { misters: LatLng[]; mistersInZones: number; sprinklers: LatLng[]; trees: LatLng[]; patches: Patch[]; lawnAt: LatLng; shadeAt: LatLng; lawnAngle?: number; shadeAngle?: number; cell: number; sunny?: number; lawnM2: number; shadeM2: number; lawnTarget: number; shadeTarget: number };
export type VineLayout = { patches: Patch[]; lines: Line[]; windAt: LatLng; zones: LatLng[] };

/** The shade one tree gives in the simulation (m², models/project-summary) and so its crown on the map: about 6,2 m wide. */
export const TREE_SHADE_M2 = 30;
export const TREE_RADIUS_M = Math.sqrt(TREE_SHADE_M2 / Math.PI);
const M = 111_195;

type Frame = { lat0: number; lng0: number; k: number };
const frameOf = (ring: Ring): Frame => {
  const lat0 = ring.reduce((s, p) => s + p[0], 0) / ring.length, lng0 = ring.reduce((s, p) => s + p[1], 0) / ring.length;
  return { lat0, lng0, k: M * Math.cos((lat0 * Math.PI) / 180) };
};
const toXY = (f: Frame, [lat, lng]: LatLng): [number, number] => [(lng - f.lng0) * f.k, (lat - f.lat0) * M];
const toLL = (f: Frame, x: number, y: number): LatLng => [f.lat0 + y / M, f.lng0 + x / f.k];
const inside = (ring: Ring, f: Frame, x: number, y: number) => { const [lat, lng] = toLL(f, x, y); return ringContains(ring, lat, lng); };

type Cell = { i: number; j: number; x: number; y: number };

/** The area cut into square cells (whole cells inside it), sized so a usual area has 150–250 of them. */
function cellsOf(ring: Ring) {
  const f = frameOf(ring), xy = ring.map((p) => toXY(f, p));
  const area = ringAreaM2(ring);
  const c = Math.max(2, Math.min(25, Math.sqrt(area / 180)));
  const xs = xy.map((p) => p[0]), ys = xy.map((p) => p[1]);
  const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
  const cells: Cell[] = [];
  for (let j = 0; minY + (j + 0.5) * c <= maxY; j++) {
    for (let i = 0; minX + (i + 0.5) * c <= maxX; i++) {
      const x = minX + (i + 0.5) * c, y = minY + (j + 0.5) * c;
      // The whole cell inside (its four corners), so lawn, shade and zones never spill past the outline.
      const h = c / 2;
      if ([[0, 0], [-h, -h], [h, -h], [h, h], [-h, h]].every(([dx, dy]) => inside(ring, f, x + dx!, y + dy!))) cells.push({ i, j, x, y });
    }
  }
  return { f, c, cells, minX, maxX, minY, maxY, xy };
}

/** Cells of one kind merged into strips along each row (fewer shapes to draw). */
function strips(f: Frame, c: number, cells: Cell[], kind: Patch["kind"], zone?: number): Patch[] {
  const rows = new Map<number, Cell[]>();
  for (const cell of cells) rows.set(cell.j, [...(rows.get(cell.j) ?? []), cell]);
  const out: Patch[] = [];
  for (const row of rows.values()) {
    row.sort((a, b) => a.i - b.i);
    let start = row[0]!, prev = row[0]!;
    const flush = () => {
      const x0 = start.x - c / 2, x1 = prev.x + c / 2, y0 = prev.y - c / 2, y1 = prev.y + c / 2;
      out.push({ kind, ...(zone !== undefined ? { zone } : {}), ring: [toLL(f, x0, y0), toLL(f, x1, y0), toLL(f, x1, y1), toLL(f, x0, y1)] });
    };
    for (const cell of row.slice(1)) {
      if (cell.i !== prev.i + 1) { flush(); start = cell; }
      prev = cell;
    }
    flush();
  }
  return out;
}

/** Cells gathered and merged into rectangular strips in a frame freely rotated by `angle` (radians) around `center`. */
function rotatedBlockStrips(
  ring: Ring, f: Frame, xy: Array<[number, number]>, c: number,
  center: [number, number], need: number, angle: number,
  allow: (x: number, y: number) => boolean, kind: "lawn" | "shade",
): { cells: Cell[]; patches: Patch[] } {
  if (need <= 0) return { cells: [], patches: [] };
  const cs = Math.cos(angle), sn = Math.sin(angle), h = c / 2;
  const toWorld = (u: number, v: number): [number, number] => [center[0] + u * cs - v * sn, center[1] + u * sn + v * cs];
  const us = xy.map(([x, y]) => (x - center[0]) * cs + (y - center[1]) * sn);
  const vs = xy.map(([x, y]) => -(x - center[0]) * sn + (y - center[1]) * cs);
  const minU = Math.min(...us), maxU = Math.max(...us), minV = Math.min(...vs), maxV = Math.max(...vs);
  const au = Math.max(1, (maxU - minU) / 2), av = Math.max(1, (maxV - minV) / 2);
  type RCell = Cell & { u: number; v: number };
  const cand: RCell[] = [];
  for (let j = Math.floor(minV / c); (j + 0.5) * c <= maxV; j++) {
    for (let i = Math.floor(minU / c); (i + 0.5) * c <= maxU; i++) {
      const u = (i + 0.5) * c, v = (j + 0.5) * c;
      const [x, y] = toWorld(u, v);
      const ok = [[0, 0], [-h, -h], [h, -h], [h, h], [-h, h]].every(([du, dv]) => {
        const [wx, wy] = toWorld(u + du!, v + dv!);
        return inside(ring, f, wx, wy) && allow(wx, wy);
      });
      if (ok) cand.push({ i, j, x, y, u, v });
    }
  }
  cand.sort((a, b) => Math.max(Math.abs(a.u) / au, Math.abs(a.v) / av) - Math.max(Math.abs(b.u) / au, Math.abs(b.v) / av) || Math.hypot(a.u, a.v) - Math.hypot(b.u, b.v));
  const picked = cand.slice(0, need);
  const rows = new Map<number, RCell[]>();
  for (const cell of picked) rows.set(cell.j, [...(rows.get(cell.j) ?? []), cell]);
  const patches: Patch[] = [];
  for (const row of rows.values()) {
    row.sort((a, b) => a.i - b.i);
    let start = row[0]!, prev = row[0]!;
    const flush = () => {
      const u0 = start.u - h, u1 = prev.u + h, v0 = prev.v - h, v1 = prev.v + h;
      const pts: Array<[number, number]> = [toWorld(u0, v0), toWorld(u1, v0), toWorld(u1, v1), toWorld(u0, v1)];
      patches.push({ kind, angle, ring: pts.map(([wx, wy]) => toLL(f, wx, wy)) });
    };
    for (const cell of row.slice(1)) {
      if (cell.i !== prev.i + 1) { flush(); start = cell; }
      prev = cell;
    }
    flush();
  }
  return { cells: picked, patches };
}

const dist = (a: [number, number], b: [number, number]) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const nearestCell = (cells: Cell[], p: [number, number]) => cells.reduce((b, c) => (dist([c.x, c.y], p) < dist([b.x, b.y], p) ? c : b), cells[0]!);

/** How far a trunk keeps from every edge so the whole drawn crown (4 m in 2D, a little less in 3D) stays inside. */
export const CROWN_REACH_M = TREE_RADIUS_M + 0.2;

/**
 * `n` tree spots spread evenly inside the area with their whole crown inside it (and inside its trees zone): the trunk is
 * kept a crown's reach from every edge; with more trees than room the spots get closer (crowns may overlap) and are
 * shared, never pushed past the edge; only a place too narrow for one whole crown lets the margin shrink. Also returns
 * the test a spot must pass, so a tree moved by hand is kept inside too.
 */
function treeSpots(ring: Ring, f: Frame, n: number, box: { minX: number; maxX: number; minY: number; maxY: number }, allowed: (x: number, y: number) => boolean = () => true, room = ringAreaM2(ring)): { spots: Array<[number, number]>; fits: (x: number, y: number) => boolean } {
  const ring8 = (m: number) => [[0, 0], ...Array.from({ length: 12 }, (_, i) => [Math.cos((i * Math.PI) / 6) * m, Math.sin((i * Math.PI) / 6) * m])];
  let spots: Array<[number, number]> = [];
  let fits: (x: number, y: number) => boolean = () => false;
  if (n <= 0) return { spots, fits: (x, y) => allowed(x, y) && inside(ring, f, x, y) };
  const grid = (test: (x: number, y: number) => boolean) => {
    let t = Math.sqrt(room / n), out: Array<[number, number]> = [];
    for (let k = 0; k < 60; k++) {
      out = [];
      for (let y = box.minY + t / 2; y <= box.maxY; y += t) for (let x = box.minX + t / 2; x <= box.maxX; x += t) if (test(x, y)) out.push([x, y]);
      if (out.length >= n || t < 0.8) break;
      t *= 0.88;
    }
    return out;
  };
  for (const margin of [CROWN_REACH_M, 3, 2, 1, 0]) {
    const offs = ring8(margin);
    fits = (x: number, y: number) => offs.every(([dx, dy]) => allowed(x + dx!, y + dy!) && inside(ring, f, x + dx!, y + dy!));
    spots = grid(fits);
    // A trees zone too small for that many whole crowns: the trunks still stand inside it, each on its own spot, with
    // the crown allowed past the zone's edge (never past the area's), instead of all the trees piled on one spot.
    if (spots.length < n) {
      const loose = (x: number, y: number) => allowed(x, y) && offs.every(([dx, dy]) => inside(ring, f, x + dx!, y + dy!));
      const extra = grid(loose).filter(([x, y]) => spots.every(([a, b]) => Math.hypot(a - x, b - y) > 0.5));
      spots = [...spots, ...extra];
    }
    // Any room for a whole crown: the trees share those spots rather than leave the area.
    if (spots.length) break;
  }
  if (!spots.length) return { spots, fits };
  return { spots: Array.from({ length: n }, (_, i) => spots[Math.floor(((i + 0.5) * spots.length) / n) % spots.length]!), fits };
}

/** A smaller area inside the big one (models/drawn-area SubArea, its kind and optional free angle matter here). */
export type InnerZone = { kind: string; ring: Ring; angle?: number };

const inZone = (f: Frame, zones: InnerZone[], kind: string) => {
  const rings = zones.filter((z) => z.kind === kind && z.ring.length >= 3).map((z) => z.ring);
  return (x: number, y: number) => { if (!rings.length) return false; const [lat, lng] = toLL(f, x, y); return rings.some((r) => ringContains(r, lat, lng)); };
};

/**
 * The piazza inside the area: `trees` trees, `lawn` % of it lawn, `shade` % of it under shade, with the hand edits and
 * the smaller zones inside it: nothing goes in a zone left free (and its cells do not count); a "prato" or "ombra" zone
 * is lawn or pergola first, the rest of the lever's share placed automatically; with "alberi" zones the trees go in them;
 * `real` (the objects already standing there) is kept clear of new trees, beds, pergolas and misting poles.
 */
const exactRings = (zones: InnerZone[], kind: string, as: "lawn" | "shade"): Patch[] =>
  zones.filter((z) => z.kind === kind && z.ring.length >= 3).map((z) => {
    // A triangle drawn as Ombra: its shade is the sail's own cloth (asked: the shade was bigger than the sail), the
    // triangle kept in `tri` for the sail itself (shadePatchBlocks → triangleSail).
    if (as === "shade" && z.ring.length === 3) {
      const t = triangleSail(z.ring), fan = papillonsOf(t.ring, 1, t.angle).fans[0];
      if (fan && fan.length >= 3) return { ring: fan, kind: as, exact: true, tri: z.ring, ...(z.angle !== undefined ? { angle: z.angle } : {}) };
    }
    return { ring: z.ring, kind: as, exact: true, ...(z.angle !== undefined ? { angle: z.angle } : {}) };
  });

export function piazzaLayout(ring: Ring, trees: number, lawn: number, shade: number, edits: LayoutEdits = {}, zones: InnerZone[] = [], misters = 0, real: Ring[] = [], sprinklers = 0): PiazzaLayout | null {
  if (ring.length < 3) return null;
  const grid = cellsOf(ring), { f, c, minX, maxX, minY, maxY } = grid;
  const isFree = inZone(f, zones, "libera"), isLawn = inZone(f, zones, "prato"), isShade = inZone(f, zones, "ombra"), isTrees = inZone(f, zones, "alberi"), isMist = inZone(f, zones, "nebulizzatori"), isSprink = inZone(f, zones, "innaffiatoi");
  // What already stands there (models/real-objects: existing trees, fountains, buildings, monuments) is kept clear like a
  // free zone, without changing the surface the costs count.
  const isReal = inZone(f, real.filter((r) => r.length >= 3).map((r) => ({ kind: "real", ring: r })), "real");
  const cells = grid.cells.filter((x) => !isFree(x.x, x.y) && !isReal(x.x, x.y));
  const mistZones = zones.filter((z) => z.kind === "nebulizzatori" && z.ring.length >= 3), mistCells = cells.filter((x) => isMist(x.x, x.y));
  if (!cells.length) return null;
  const cy = (minY + maxY) / 2;
  // By default the lawn gathers on the west side and the shade on the east; a hand edit moves either centre.
  const lawnAt = edits.lawnAt ? toXY(f, edits.lawnAt) : ([minX + (maxX - minX) * 0.25, cy] as [number, number]);
  const shadeAt = edits.shadeAt ? toXY(f, edits.shadeAt) : ([minX + (maxX - minX) * 0.75, cy] as [number, number]);
  // Cells gathered round a centre as a compact block shaped like the area (a square-ish rectangle in its proportions),
  // not a round blob: pergolas and beds come out as tidy rectangles instead of stepped strips.
  const ax = Math.max(1, (maxX - minX) / 2), ay = Math.max(1, (maxY - minY) / 2);
  const block = (q: Cell, p: [number, number]) => Math.max(Math.abs(q.x - p[0]) / ax, Math.abs(q.y - p[1]) / ay);
  const byDist = (p: [number, number]) => (a: Cell, b: Cell) => block(a, p) - block(b, p) || dist([a.x, a.y], p) - dist([b.x, b.y], p);
  // The m² the simulation counts: the lever's share of the usable surface (the area less the zones left free). The
  // zones drawn for lawn or pergola count with their own surface; the rest is made of whole cells (c² each).
  const zoneM2 = (kind: string) => zones.filter((z) => z.kind === kind && z.ring.length >= 3).reduce((t, z) => t + ringAreaM2(z.ring), 0);
  const usable = Math.max(0, ringAreaM2(ring) - zoneM2("libera"));
  const lawnTarget = (Math.max(0, Math.min(100, lawn)) / 100) * usable, shadeTarget = (Math.max(0, Math.min(100, shade)) / 100) * usable;
  const exactLawnM2 = lawnTarget > 0 ? zoneM2("prato") : 0, exactShadeM2 = shadeTarget > 0 ? zoneM2("ombra") : 0;
  // The zones drawn for lawn or pergola come first (only while the lever has some), then the rest of the share around its centre.
  // "Solo quello disegnato": the zones alone, whatever the levers say (they are set from the zones).
  const only = !!edits.onlyDrawn;
  const fixedLawn = lawnTarget > 0 || only ? cells.filter((x) => isLawn(x.x, x.y)) : [];
  const fixedShade = shadeTarget > 0 || only ? cells.filter((x) => isShade(x.x, x.y) && !fixedLawn.includes(x)) : [];
  // With a zone drawn for it, the rest of the share is laid around it only when it is more than one lever step (10 %
  // of the usable surface): the lever raised in 10 % steps to fill a zone no longer spills strips out of the zone.
  const restOf = (target: number, exact: number) => { const r = Math.max(0, target - exact); return exact > 0 && r < usable * 0.1 ? 0 : r; };
  const nLawn = fixedLawn.length + (only ? 0 : Math.round(restOf(lawnTarget, exactLawnM2) / (c * c)));
  const nShade = fixedShade.length + (only ? 0 : Math.round(restOf(shadeTarget, exactShadeM2) / (c * c)));
  const reserved = new Set([...fixedLawn, ...fixedShade]);
  // The automatic lawn and pergolas keep off the zones drawn for trees, unless there is no other room.
  const forTrees = new Set(cells.filter((x) => isTrees(x.x, x.y)));
  const pool = (skip: Set<Cell>, need: number) => {
    const open = cells.filter((x) => !skip.has(x) && !forTrees.has(x));
    return open.length >= need ? open : cells.filter((x) => !skip.has(x));
  };
  // "Posizione migliore": every cell scored by its summer sun; the pergolas take the sunniest cells (shade where the heat
  // hits), the lawn the sunniest of the rest (a cool surface instead of hot paving), the trees the sunniest free spots.
  const best = !!edits.best;
  const sun = best ? sunPath((minY + maxY) / 2 / M + f.lat0) : [];
  const ptsM = grid.xy;
  const sunAt = new Map<Cell, number>();
  const sunOf = (cell: Cell) => { let v = sunAt.get(cell); if (v === undefined) { v = sunShare(ptsM, sun, cell.x, cell.y); sunAt.set(cell, v); } return v; };
  const bySun = (a: Cell, b: Cell) => sunOf(b) - sunOf(a) || a.y - b.y;
  const shadeNeed = Math.max(0, nShade - fixedShade.length);
  const lawnNeed = Math.max(0, nLawn - fixedLawn.length);
  const lawnAng = typeof edits.lawnAngle === "number" && Number.isFinite(edits.lawnAngle) ? edits.lawnAngle : undefined;
  const shadeAng = typeof edits.shadeAngle === "number" && Number.isFinite(edits.shadeAngle) ? edits.shadeAngle : undefined;
  let lawnCells: Cell[], shadeCells: Cell[];
  let rotLawnPatches: Patch[] | null = null, rotShadePatches: Patch[] | null = null;
  if (best) {
    shadeCells = [...fixedShade, ...pool(reserved, shadeNeed).sort(bySun).slice(0, shadeNeed)];
    const takenB = new Set([...shadeCells, ...fixedLawn]);
    lawnCells = [...fixedLawn, ...pool(takenB, lawnNeed).sort(bySun).slice(0, lawnNeed)];
  } else {
    if (lawnAng !== undefined && lawnNeed > 0) {
      const rotL = rotatedBlockStrips(ring, f, ptsM, c, lawnAt, lawnNeed, lawnAng, (wx, wy) => !isFree(wx, wy) && !isReal(wx, wy) && !isLawn(wx, wy) && !isShade(wx, wy) && !isTrees(wx, wy), "lawn");
      lawnCells = [...fixedLawn, ...rotL.cells];
      rotLawnPatches = rotL.patches;
    } else {
      lawnCells = [...fixedLawn, ...pool(reserved, lawnNeed).sort(byDist(lawnAt)).slice(0, lawnNeed)];
    }
    if (shadeAng !== undefined && shadeNeed > 0) {
      const autoLawnOnly = lawnCells.filter((lc) => !fixedLawn.includes(lc));
      const rotS = rotatedBlockStrips(ring, f, ptsM, c, shadeAt, shadeNeed, shadeAng, (wx, wy) => !isFree(wx, wy) && !isReal(wx, wy) && !isLawn(wx, wy) && !isShade(wx, wy) && !isTrees(wx, wy) && autoLawnOnly.every((lc) => Math.hypot(lc.x - wx, lc.y - wy) > c * 0.85), "shade");
      shadeCells = [...fixedShade, ...rotS.cells];
      rotShadePatches = rotS.patches;
    } else {
      const taken = new Set([...lawnCells, ...fixedShade]);
      shadeCells = [...fixedShade, ...pool(taken, shadeNeed).sort(byDist(shadeAt)).slice(0, shadeNeed)];
    }
  }
  // Trees stand outside the pergolas and the free zones, inside the "alberi" zones when there are any; spots under a
  // shade cell are skipped (looked for on a finer grid), unless there is no room.
  const treeZones = zones.filter((z) => z.kind === "alberi" && z.ring.length >= 3);
  const n = only && !treeZones.length ? 0 : Math.max(0, Math.round(trees)), box = { minX, maxX, minY, maxY };
  const room = treeZones.length ? treeZones.reduce((s2, z) => s2 + ringAreaM2(z.ring), 0) : ringAreaM2(ring);
  const allowed = (x: number, y: number) => !isFree(x, y) && !isReal(x, y) && (!treeZones.length || isTrees(x, y));
  const underShade = (x: number, y: number) => shadeCells.some((sc) => Math.abs(sc.x - x) <= c / 2 + 1 && Math.abs(sc.y - y) <= c / 2 + 1);
  const first = treeSpots(ring, f, n, box, allowed, room);
  let auto = first.spots;
  if (best && n > 0) {
    // The sunniest spots that keep the whole crown inside, off the pergolas, at least a crown apart while there is room.
    const cand: Array<[number, number]> = [];
    for (let y = minY; y <= maxY; y += 1.5) for (let x = minX; x <= maxX; x += 1.5) if (first.fits(x, y) && !underShade(x, y)) cand.push([x, y]);
    const score = new Map(cand.map((p) => [p, sunShare(ptsM, sun, p[0], p[1])]));
    cand.sort((a, b) => score.get(b)! - score.get(a)! || a[1] - b[1]);
    for (const gap of [TREE_RADIUS_M * 1.6, TREE_RADIUS_M, 2, 0]) {
      const picked: Array<[number, number]> = [];
      for (const p of cand) { if (picked.length >= n) break; if (picked.every((q) => dist(p, q) >= gap)) picked.push(p); }
      if (picked.length >= n || gap === 0) { if (picked.length) auto = picked.length >= n ? picked : [...picked, ...auto].slice(0, n); break; }
    }
  } else if (shadeCells.length && auto.some(([x, y]) => underShade(x, y))) {
    const free = treeSpots(ring, f, Math.ceil(n / Math.max(0.15, 1 - shadeCells.length / cells.length)) + 4, box, allowed, room).spots.filter(([x, y]) => !underShade(x, y));
    if (free.length >= n) auto = Array.from({ length: n }, (_, i) => free[Math.floor(((i + 0.5) * free.length) / n)]!);
  }
  // A tree moved by hand stays where it was put only with its whole crown inside; past the edge it goes back to the
  // nearest spot that keeps it inside.
  // A tree moved by hand goes where it was put — even out of a trees zone — as long as its whole crown stays inside the
  // area and its trunk is not in a zone left free.
  const crown = Array.from({ length: 12 }, (_, i) => [Math.cos((i * Math.PI) / 6) * CROWN_REACH_M, Math.sin((i * Math.PI) / 6) * CROWN_REACH_M]);
  const handFits = (x: number, y: number) => !isFree(x, y) && !isReal(x, y) && inside(ring, f, x, y) && crown.every(([dx, dy]) => inside(ring, f, x + dx!, y + dy!));
  let room1: Array<[number, number]> | null = null;
  const keepInside = (p: LatLng): LatLng => {
    const [x, y] = toXY(f, p);
    if (handFits(x, y)) return p;
    room1 ??= (() => { const out: Array<[number, number]> = []; for (let yy = minY; yy <= maxY; yy += 1) for (let xx = minX; xx <= maxX; xx += 1) if (handFits(xx, yy)) out.push([xx, yy]); return out; })();
    if (!room1.length) return p;
    const best = room1.reduce((b, q) => (dist(q, [x, y]) < dist(b, [x, y]) ? q : b), room1[0]!);
    return toLL(f, best[0], best[1]);
  };
  const placed = auto.map((p, i) => { const e = edits.trees?.[i]; return e ? keepInside(e) : toLL(f, p[0], p[1]); });
  const rest = cells.filter((x) => !new Set(lawnCells).has(x));
  const centre = (list: Cell[], fallback: [number, number]): [number, number] => list.length ? [list.reduce((t, q) => t + q.x, 0) / list.length, list.reduce((t, q) => t + q.y, 0) / list.length] : fallback;
  const autoLawn = lawnCells.filter((x) => !fixedLawn.includes(x)).length, autoShade = shadeCells.filter((x) => !fixedShade.includes(x)).length;
  // Misting poles: the zones drawn for them hold about one every 40 m² each (at least one a zone), the rest of the
  // lever the app places itself as before (under and near the pergolas, else on the paving), off those zones.
  const nMist = Math.max(0, Math.round(misters));
  const zoneCap = mistZones.reduce((t, z) => t + Math.max(1, Math.round(ringAreaM2(z.ring) / 40)), 0);
  const inZones = Math.min(nMist, zoneCap);
  const trunks = n > 0 ? placed.map((p) => toXY(f, p)) : [];
  const zoneMisters: LatLng[] = !inZones ? [] : mistCells.length
    ? misterSpots(f, c, trunks, mistCells, mistCells, inZones)
    : mistZones.slice(0, inZones).map((z) => { const xy = z.ring.map((p) => toXY(f, p)); return toLL(f, xy.reduce((s2, p) => s2 + p[0], 0) / xy.length, xy.reduce((s2, p) => s2 + p[1], 0) / xy.length); });
  const autoMisters = misterSpots(f, c, trunks, shadeCells.filter((x) => !isMist(x.x, x.y)), cells.filter((x) => !lawnCells.includes(x) && !isLawn(x.x, x.y) && !isMist(x.x, x.y)), nMist - zoneMisters.length);
  // Sprinklers: spread evenly over the aiuole they water (never within 2 m of a trunk while there is room); with no
  // aiuole, over the paving left free of pergolas.
  // The zones drawn for sprinklers hold about one every 30 m² each (at least one a zone) first; the rest of the lever
  // goes over the aiuole as before.
  const nSpr = Math.max(0, Math.round(sprinklers));
  const sprZones = zones.filter((z) => z.kind === "innaffiatoi" && z.ring.length >= 3), sprCells = cells.filter((x) => isSprink(x.x, x.y));
  const sprInZones = Math.min(nSpr, sprZones.reduce((t, z) => t + Math.max(1, Math.round(ringAreaM2(z.ring) / 30)), 0));
  const zoneSprinklers: LatLng[] = !sprInZones ? [] : sprCells.length
    ? misterSpots(f, c, trunks, sprCells, sprCells, sprInZones)
    : sprZones.slice(0, sprInZones).map((z) => { const xy = z.ring.map((p) => toXY(f, p)); return toLL(f, xy.reduce((s2, p) => s2 + p[0], 0) / xy.length, xy.reduce((s2, p) => s2 + p[1], 0) / xy.length); });
  const sprinklerSpots = [...zoneSprinklers, ...misterSpots(f, c, trunks, lawnCells.filter((x) => !isSprink(x.x, x.y)), lawnCells.length ? lawnCells.filter((x) => !isSprink(x.x, x.y)) : rest.filter((x) => !shadeCells.includes(x) && !isSprink(x.x, x.y)), nSpr - zoneSprinklers.length)];
  return {
    // Misting poles and sprinklers moved by hand ("Sposta elementi") stay where they were put, kept inside the area.
    misters: [...zoneMisters, ...autoMisters].map((p, i) => { const e = edits.misters?.[i]; return e && ringContains(ring, e[0], e[1]) ? e : p; }), mistersInZones: zoneMisters.length,
    sprinklers: sprinklerSpots.map((p, i) => { const e = edits.sprinklers?.[i]; return e && ringContains(ring, e[0], e[1]) ? e : p; }),
    trees: placed, cell: c,
    lawnM2: Math.round((fixedLawn.length ? zoneM2("prato") : 0) + autoLawn * c * c), shadeM2: Math.round((fixedShade.length ? exactRings(zones, "ombra", "shade").reduce((t, p) => t + ringAreaM2(p.ring), 0) : 0) + autoShade * c * c),
    lawnTarget: Math.round(lawnTarget), shadeTarget: Math.round(shadeTarget),
    ...(lawnAng !== undefined ? { lawnAngle: lawnAng } : {}),
    ...(shadeAng !== undefined ? { shadeAngle: shadeAng } : {}),
    ...(best ? { sunny: cells.filter((x) => sunOf(x) >= 0.6).length / cells.length } : {}),
    // A Prato or Pergolato zone is drawn as its own outline, exactly as big as it was drawn; only the rest of the
    // lever's share is made of grid strips.
    patches: [
      ...(fixedLawn.length ? exactRings(zones, "prato", "lawn") : []), ...(rotLawnPatches ?? strips(f, c, lawnCells.filter((x) => !fixedLawn.includes(x)), "lawn")),
      ...(fixedShade.length ? exactRings(zones, "ombra", "shade") : []), ...(rotShadePatches ?? strips(f, c, shadeCells.filter((x) => !fixedShade.includes(x)), "shade")),
    ],
    lawnAt: toLL(f, ...(best ? (() => { const m = nearestCell(lawnCells.length ? lawnCells : cells, centre(lawnCells, lawnAt)); return [m.x, m.y] as [number, number]; })() : lawnAng !== undefined ? centre(lawnCells.filter((x) => !fixedLawn.includes(x)), lawnAt) : nLawn ? (() => { const m = nearestCell(cells, lawnAt); return [m.x, m.y] as [number, number]; })() : lawnAt)),
    shadeAt: toLL(f, ...(best ? (() => { const m = nearestCell(shadeCells.length ? shadeCells : cells, centre(shadeCells, shadeAt)); return [m.x, m.y] as [number, number]; })() : shadeAng !== undefined ? centre(shadeCells.filter((x) => !fixedShade.includes(x)), shadeAt) : nShade ? (() => { const m = nearestCell(rest.length ? rest : cells, shadeAt); return [m.x, m.y] as [number, number]; })() : shadeAt)),
  };
}

export type ZoneMix = { irrigation: number; shade: number; windbreak: number };

/**
 * The vineyard inside the area: three zones side by side (west → east), each with a main pipe along its western end
 * feeding drip lines on its rows (closer with more irrigation, every row from +16 %), its shade cloth (that share of its cells, from the north) and a windbreak along the side
 * nearest `windAt` (the west side by default), as thick as its strength.
 */
export function vineLayout(ring: Ring, mixes: ZoneMix[], edits: LayoutEdits = {}, inner: InnerZone[] = []): VineLayout | null {
  if (ring.length < 3) return null;
  const grid = cellsOf(ring), { f, c, xy } = grid;
  // Nothing grows in a zone left free: its cells are not part of the vineyard's zones.
  const isFree = inZone(f, inner, "libera");
  const cells = grid.cells.filter((x) => !isFree(x.x, x.y));
  if (!cells.length) return null;
  const n = Math.max(1, mixes.length);
  const sorted = [...cells].sort((a, b) => a.x - b.x || a.y - b.y);
  const zoneOf = new Map<Cell, number>(sorted.map((cell, k) => [cell, Math.min(n - 1, Math.floor((k * n) / sorted.length))]));
  const patches: Patch[] = [], lines: Line[] = [], zones: LatLng[] = [];
  // "Solo quello disegnato": only the zones drawn for an intervention carry one; "Posizione migliore": the shade cloth
  // on each zone's cells most in the summer sun (models/sun-exposure) instead of from the north.
  const only = !!edits.onlyDrawn, best = !!edits.best && !only;
  const ys = grid.xy.map((p) => p[1]);
  const sun = best ? sunPath((Math.min(...ys) + Math.max(...ys)) / 2 / M + f.lat0) : [];
  const sunOf = new Map<Cell, number>();
  const sunny = (x: Cell) => { let v = sunOf.get(x); if (v === undefined) { v = sunShare(grid.xy, sun, x.x, x.y); sunOf.set(x, v); } return v; };
  for (let z = 0; z < n; z++) {
    const mine = cells.filter((x) => zoneOf.get(x) === z), mix = only ? { irrigation: 0, shade: 0, windbreak: 0 } : mixes[z] ?? { irrigation: 0, shade: 0, windbreak: 0 };
    if (!mine.length) continue;
    patches.push(...strips(f, c, mine, "zone", z));
    const mx = mine.reduce((s, x) => s + x.x, 0) / mine.length, my = mine.reduce((s, x) => s + x.y, 0) / mine.length;
    zones.push(toLL(f, mx, my));
    // Shade cloth: that share of the zone's cells, the northern rows first.
    const cloth = [...mine].sort(best ? (a, b) => sunny(b) - sunny(a) || b.y - a.y : (a, b) => b.y - a.y || a.x - b.x).slice(0, Math.round((Math.max(0, Math.min(100, mix.shade)) / 100) * mine.length));
    patches.push(...strips(f, c, cloth, "cloth", z));
    // Irrigation: a main pipe along the zone's western end and a drip line on the rows, joined to it.
    if (mix.irrigation > 0) {
      const step = mix.irrigation >= 16 ? 1 : Math.max(1, Math.round(5 - mix.irrigation / 5));
      const rows = new Map<number, Cell[]>();
      for (const cell of mine) rows.set(cell.j, [...(rows.get(cell.j) ?? []), cell]);
      // The main pipe runs along the zone's own western edge, row by row (so it bends with an outline that bends, and
      // never leaves the area): through the west end of every row of the zone, the fed ones joined to it.
      const ends: Array<[number, number]> = [];
      for (const [j, row] of [...rows].sort((a, b) => a[0] - b[0])) {
        const x0 = Math.min(...row.map((r) => r.x)) - c / 2.5, x1 = Math.max(...row.map((r) => r.x)) + c / 2.5;
        ends.push([x0, row[0]!.y]);
        if (j % step) continue;
        lines.push({ kind: "drip", zone: z, line: [toLL(f, x0, row[0]!.y), toLL(f, x1, row[0]!.y)] });
      }
      if (ends.length > 1) lines.push({ kind: "main", zone: z, line: ends.map(([x, y]) => toLL(f, x, y)) });
      else if (ends.length === 1) { const [x, y] = ends[0]!; lines.push({ kind: "main", zone: z, line: [toLL(f, x, y - c / 3), toLL(f, x, y + c / 3)] }); }
    }
  }
  // Zones drawn for an intervention hold it whatever the levers: shade cloth over a Teli zone, drip lines on every row
  // of an Irrigazione zone with its main pipe along the zone's western edge, a hedge along a Frangivento zone's longest side.
  const isCloth = inZone(f, inner, "teli"), isDrip = inZone(f, inner, "irrigazione");
  const clothCells = cells.filter((x) => isCloth(x.x, x.y));
  if (clothCells.length) patches.push(...strips(f, c, clothCells, "cloth", zoneOf.get(clothCells[0]!) ?? 0));
  const dripCells = cells.filter((x) => isDrip(x.x, x.y));
  if (dripCells.length) {
    const rowsIn = new Map<number, Cell[]>();
    for (const cell of dripCells) rowsIn.set(cell.j, [...(rowsIn.get(cell.j) ?? []), cell]);
    const ends: Array<[number, number]> = [];
    for (const [, row] of [...rowsIn].sort((a, b) => a[0] - b[0])) {
      const x0 = Math.min(...row.map((r) => r.x)) - c / 2.5, x1 = Math.max(...row.map((r) => r.x)) + c / 2.5;
      ends.push([x0, row[0]!.y]);
      lines.push({ kind: "drip", zone: zoneOf.get(row[0]!) ?? 0, line: [toLL(f, x0, row[0]!.y), toLL(f, x1, row[0]!.y)] });
    }
    if (ends.length > 1) lines.push({ kind: "main", zone: zoneOf.get(dripCells[0]!) ?? 0, line: ends.map(([x, y]) => toLL(f, x, y)) });
  }
  for (const z of inner.filter((q) => q.kind === "frangivento" && q.ring.length >= 3)) {
    const zxy = z.ring.map((p) => toXY(f, p));
    let e0 = 0, best = 0;
    zxy.forEach((p, i) => { const l = dist(p, zxy[(i + 1) % zxy.length]!); if (l > best) { best = l; e0 = i; } });
    const a = zxy[e0]!, b = zxy[(e0 + 1) % zxy.length]!, len = best;
    if (len < 1) continue;
    const ux = (b[0] - a[0]) / len, uy = (b[1] - a[1]) / len, mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2;
    let nx = -uy, ny = ux;
    const [mLat, mLng] = toLL(f, mx + nx, my + ny);
    if (!ringContains(z.ring, mLat, mLng)) { nx = -nx; ny = -ny; }
    const strengthZ = 70, off = hedgeWidthM(strengthZ) / 2 + 0.4, cut = Math.min(off, len / 2 - 0.1);
    lines.push({ kind: "wind", strength: strengthZ, line: [toLL(f, a[0] + ux * cut + nx * off, a[1] + uy * cut + ny * off), toLL(f, b[0] - ux * cut + nx * off, b[1] - uy * cut + ny * off)] });
  }
  // Seams between neighbouring zones (white in the maps): on every row, a short line where one zone ends and the next begins.
  const rows = new Map<number, Cell[]>();
  for (const cell of cells) rows.set(cell.j, [...(rows.get(cell.j) ?? []), cell]);
  for (const row of rows.values()) {
    row.sort((p, q) => p.i - q.i);
    for (let k = 1; k < row.length; k++) {
      const p = row[k - 1]!, q = row[k]!;
      if (zoneOf.get(p) === zoneOf.get(q) || q.i !== p.i + 1) continue;
      const x = p.x + c / 2;
      lines.push({ kind: "seam", line: [toLL(f, x, p.y - c / 2), toLL(f, x, p.y + c / 2)] });
    }
  }
  // Where the border steps from one row to the next, the short horizontal piece that joins it.
  const at = new Map(cells.map((cell) => [`${cell.i},${cell.j}`, cell]));
  for (const cell of cells) {
    const up = at.get(`${cell.i},${cell.j + 1}`);
    if (up && zoneOf.get(up) !== zoneOf.get(cell)) lines.push({ kind: "seam", line: [toLL(f, cell.x - c / 2, cell.y + c / 2), toLL(f, cell.x + c / 2, cell.y + c / 2)] });
  }
  // Windbreak: the edge nearest its handle (by default the westernmost edge), when there is any windbreak.
  const strength = only ? 0 : mixes.reduce((s, m) => s + m.windbreak, 0) / n;
  const mids = xy.map((p, i) => { const q = xy[(i + 1) % xy.length]!; return [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2] as [number, number]; });
  const target = edits.windAt ? toXY(f, edits.windAt) : mids.reduce((b, m) => (m[0] < b[0] ? m : b), mids[0]!);
  const e = mids.reduce((b, m, i) => (dist(m, target) < dist(mids[b]!, target) ? i : b), 0);
  // The hedge stands inside the area: moved in from its edge by half its width (plus a little) and kept off the corners.
  if (strength > 0) {
    const a = xy[e]!, b = xy[(e + 1) % xy.length]!, len = dist(a, b);
    if (len > 0.5) {
      const ux = (b[0] - a[0]) / len, uy = (b[1] - a[1]) / len;
      let nx = -uy, ny = ux;
      const mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2;
      if (!inside(ring, f, mx + nx, my + ny)) { nx = -nx; ny = -ny; }
      const off = hedgeWidthM(strength) / 2 + 0.4, cut = Math.min(off, len / 2 - 0.1);
      lines.push({ kind: "wind", strength, line: [toLL(f, a[0] + ux * cut + nx * off, a[1] + uy * cut + ny * off), toLL(f, b[0] - ux * cut + nx * off, b[1] - uy * cut + ny * off)] });
    }
  }
  return { patches, lines, zones, windAt: toLL(f, ...mids[e]!) };
}

/**
 * Where the misters stand: first along the pergolas (people gather in their shade, the mist cools it further), then on
 * the paved cells spread over the area, each at least 5 m from the others and 2 m from a trunk while there is room.
 */
function misterSpots(f: Frame, c: number, trunks: Array<[number, number]>, shade: Cell[], paved: Cell[], n: number): LatLng[] {
  if (n <= 0) return [];
  // Spread evenly: each next pole on the spot farthest from those already placed (a pergola spot counts 4 m nearer,
  // so the shade gets them first), never within 2 m of a trunk while there is another spot.
  const inShade = new Set(shade);
  // Where people stop: under the pergolas when there are enough of them, else also the paving within 8 m of them;
  // with no pergola, the paving — never the area's very corners (each pole a cell away from the empty edge).
  const nearShade = paved.filter((x) => !inShade.has(x) && shade.some((q) => dist([x.x, x.y], [q.x, q.y]) <= 8));
  const inner = paved.filter((x) => paved.filter((q) => Math.abs(q.x - x.x) <= c * 1.01 && Math.abs(q.y - x.y) <= c * 1.01).length >= 9);
  const all = shade.length >= n * 2 ? shade : shade.length ? [...shade, ...nearShade] : inner.length >= n ? inner : paved;
  const clear = all.filter((x) => trunks.every((t) => dist([x.x, x.y], t) >= 2));
  const cand = clear.length >= n ? clear : all;
  if (!cand.length) return [];
  const cx = cand.reduce((s, q) => s + q.x, 0) / cand.length, cy = cand.reduce((s, q) => s + q.y, 0) / cand.length;
  const pick: Array<[number, number]> = [];
  const first = [...cand].sort((a, b) => Number(inShade.has(b)) - Number(inShade.has(a)) || dist([a.x, a.y], [cx, cy]) - dist([b.x, b.y], [cx, cy]))[0]!;
  pick.push([first.x, first.y]);
  while (pick.length < n) {
    let best: Cell | null = null, bestScore = -Infinity;
    for (const q of cand) {
      const d = Math.min(...pick.map((p) => dist([q.x, q.y], p)));
      if (d < 0.5) continue;
      const score = d + (inShade.has(q) ? 4 : 0);
      if (score > bestScore) { bestScore = score; best = q; }
    }
    if (!best) { const q = pick[pick.length % pick.length]!; pick.push([q[0] + c / 4, q[1] + c / 4]); continue; }
    pick.push([best.x, best.y]);
  }
  return pick.slice(0, n).map(([x, y]) => toLL(f, x, y));
}

/** The heights shadows are cast from: a pergola's roof, a tree's crown from its lowest branches to its top. */
export const PERGOLA_ROOF_M = 3.2;
const CROWN_LOW_M = 2.5, CROWN_HIGH_M = 9;
export type SunPos = { az: number; alt: number };
/** How far (m, east and north) the shadow of a point `h` m up falls; capped at 5 × h when the sun is low. */
const castBy = (h: number, sun: SunPos): [number, number] => {
  const d = Math.min(h / Math.tan(sun.alt), h * 5);
  return [-Math.sin(sun.az) * d, -Math.cos(sun.az) * d];
};
const moveRing = (ring: Ring, dx: number, dy: number): Ring => ring.map(([lat, lng]) => [lat + dy / M, lng + dx / (M * Math.cos((lat * Math.PI) / 180))] as LatLng);
/** The convex hull of some points (Andrew's monotone chain). */
function hull(pts: Ring): Ring {
  const p = [...pts].sort((a, b) => a[1] - b[1] || a[0] - b[0]);
  const cross = (o: LatLng, a: LatLng, b: LatLng) => (a[1] - o[1]) * (b[0] - o[0]) - (a[0] - o[0]) * (b[1] - o[1]);
  const half = (list: Ring) => { const h: LatLng[] = []; for (const q of list) { while (h.length >= 2 && cross(h[h.length - 2]!, h[h.length - 1]!, q) <= 0) h.pop(); h.push(q); } h.pop(); return h; };
  return [...half(p), ...half([...p].reverse())];
}

/**
 * The shadows the piazza casts with the sun at `sun` (the simulation's season and hour, models/sun-shadow): each pergola
 * roof's outline moved away from the sun by its height over the sun's tangent; each tree's crown stretched from its
 * lowest branches' shadow to its top's, plus its trunk's. None with the sun down.
 */
export function piazzaShadows(l: PiazzaLayout, sun: SunPos | null): Ring[] {
  if (!sun || sun.alt <= 0.05) return [];
  const out: Ring[] = [];
  const [px, py] = castBy(PERGOLA_ROOF_M, sun);
  for (const p of l.patches) if (p.kind === "shade") out.push(moveRing(p.ring, px, py));
  const [lx, ly] = castBy(CROWN_LOW_M, sun), [hx, hy] = castBy(CROWN_HIGH_M, sun);
  const len = Math.hypot(lx, ly);
  for (const t of l.trees) {
    const crown = crownRing(t, TREE_RADIUS_M, 16);
    out.push(hull([...moveRing(crown, lx, ly), ...moveRing(crown, hx, hy)]));
    // The trunk: a thin band from its foot to the crown's shadow.
    if (len > 0.3) {
      const nx = (-ly / len) * 0.2, ny = (lx / len) * 0.2;
      out.push(moveRing([t, t, t, t], 0, 0).map((q, i) => moveRing([q], (i < 2 ? 0 : lx) + (i === 0 || i === 3 ? nx : -nx), (i < 2 ? 0 : ly) + (i === 0 || i === 3 ? ny : -ny))[0]!));
    }
  }
  return out;
}

/** How high the vineyard's shade cloth is stretched (its net in 3D stands at 2,2 m). */
export const CLOTH_ROOF_M = 2.2;
/**
 * The shadows of the vineyard's shade cloths with the sun at `sun`: each cloth's outline moved away from the sun by its
 * height over the sun's tangent, as the piazza's sails. None with the sun down.
 */
export function vineShadows(l: VineLayout, sun: SunPos | null): Ring[] {
  if (!sun || sun.alt <= 0.05) return [];
  const [cx, cy] = castBy(CLOTH_ROOF_M, sun);
  return l.patches.filter((p) => p.kind === "cloth").map((p) => moveRing(p.ring, cx, cy));
}

/** A tree's crown as a small polygon (for the 3D views). */
export function crownRing([lat, lng]: LatLng, radius = TREE_RADIUS_M, sides = 10): Ring {
  const k = M * Math.cos((lat * Math.PI) / 180);
  return Array.from({ length: sides }, (_, i) => { const a = (i / sides) * Math.PI * 2; return [lat + (Math.sin(a) * radius) / M, lng + (Math.cos(a) * radius) / k] as LatLng; });
}

/** One piece of a tree in 3D: a horizontal slab from `base` to `height` metres. */
export type TreePart = { ring: Ring; base: number; height: number; color: string };

const CROWN_GREENS = ["#2f7d32", "#3a8f3c", "#2b6e2f", "#46963f", "#357a3a"];

/**
 * A tree for the 3D views: a brown trunk and a pointed crown like a fir, three tiers of branches from 2.5 m to 11 m,
 * each tier a cone wider at its foot, the upper ones narrower, ending in a tip; built from `step` m slabs, darker
 * below and lighter on top; each tree takes its own green from its place so a row of trees is not uniform.
 */
export function treeParts(at: LatLng, radius = TREE_RADIUS_M, step = 0.5): TreePart[] {
  const seed = Math.abs(Math.round(at[0] * 1e6 + at[1] * 1e6));
  const green = CROWN_GREENS[seed % CROWN_GREENS.length]!;
  // The widest tier is the crown the simulation counts (TREE_RADIUS_M), give or take 5 %, so it stays inside the area.
  const r = radius * (0.95 + ((seed >> 3) % 5) * 0.025);
  const parts: TreePart[] = [{ ring: crownRing(at, 0.35, 8), base: 0, height: 3, color: "#6b4f2e" }];
  const bottom = 2.5, top = 11, tiers = [[2.5, 6], [5, 8.6], [7.6, 11]] as const;
  for (let h = bottom; h < top - 1e-6; h += step) {
    const mid = h + step / 2;
    // The widest of the tiers at this height: each tier narrows from its foot to its top, the higher tiers start narrower.
    let k = 0;
    tiers.forEach(([a, b], i) => { if (mid >= a && mid <= b) k = Math.max(k, (1 - i * 0.28) * (1 - (mid - a) / (b - a)) ** 0.9); });
    if (k <= 0.02) continue;
    const shade = 0.78 + 0.32 * ((mid - bottom) / (top - bottom));
    parts.push({ ring: crownRing(at, Math.max(0.15, r * k), 16), base: h, height: h + step, color: tint(green, shade) });
  }
  return parts;
}

/** A hex colour made darker (< 1) or lighter (> 1). */
function tint(hex: string, f: number): string {
  const n = parseInt(hex.slice(1), 16), ch = (v: number) => Math.max(0, Math.min(255, Math.round(v * f))).toString(16).padStart(2, "0");
  return `#${ch(n >> 16)}${ch((n >> 8) & 255)}${ch(n & 255)}`;
}

/** The shade sails' colours (the names stay from the pergolas they replaced): warm chestnut wood posts, taupe hem and tortora sail cloth. */
export const PERGOLA_COLORS = { post: "#b8682b", beam: "#8f8678", slat: "#cfc6b5" } as const;

/**
 * Four-point hypar shade sails in their simple slab shape for light 3D views: two opposite diagonal wooden posts per bay
 * and the concave four-pointed sail 3–3,08 m up, oriented by `angle` when set by hand (the realistic ones are views/ar-papillon).
 */
export function pergolaParts(strip: Ring, lite = false, open = 1, angle?: number): TreePart[] {
  if (strip.length < 3) return [];
  const R = rectFrameOf(strip, angle), vy: [number, number] = [-R.ux[1], R.ux[0]];
  const ll = (x: number, z: number) => toLL(R.f, R.cx + R.ux[0] * x + vy[0] * z, R.cy + R.ux[1] * x + vy[1] * z);
  const parts: TreePart[] = [];
  for (const u of papillonUnits(R.w, R.d)) {
    const sq = (cx: number, cz: number, r: number): Ring => [[-r, -r], [r, -r], [r, r], [-r, r]].map(([a, b]) => ll(cx + a!, cz + b!));
    const hs = [3.3, 2.3, 2.75];
    sailCorners(u).forEach(([x, z], i) => parts.push({ ring: sq(x, z, 0.06), base: 0, height: hs[i]!, color: PERGOLA_COLORS.post }));
    parts.push({ ring: papillonFan(u, open, lite ? 12 : 21).map(([x, z]) => ll(x, z)), base: 3, height: 3.08, color: lite ? `${PERGOLA_COLORS.slat}d9` : PERGOLA_COLORS.slat });
  }
  return parts;
}

/** The same sails over a shade zone drawn by hand, keeping its free orientation when set. */
export function pergolaRingParts(ring: Ring, lite = false, open = 1, angle?: number): TreePart[] {
  return pergolaParts(ring, lite, open, angle);
}

/**
 * Mowing stripes across a lawn for the 3D view: east–west lines every `spacing` m, cut to the lawn's outline (each
 * scanline split where it crosses the edges), at most `max` of them so a big lawn stays light.
 */
export function mowStripes(ring: Ring, spacing = 3, max = 24): Ring[] {
  if (ring.length < 3) return [];
  const f = frameOf(ring), pts = ring.map((p) => toXY(f, p));
  const ys = pts.map((p) => p[1]), y0 = Math.min(...ys), y1 = Math.max(...ys);
  const step = Math.max(spacing, (y1 - y0) / max);
  const out: Ring[] = [];
  for (let y = y0 + step / 2; y < y1; y += step) {
    const xs: number[] = [];
    pts.forEach((a, i) => {
      const b = pts[(i + 1) % pts.length]!;
      if ((a[1] <= y && b[1] > y) || (b[1] <= y && a[1] > y)) xs.push(a[0] + ((y - a[1]) * (b[0] - a[0])) / (b[1] - a[1]));
    });
    xs.sort((p, q) => p - q);
    for (let k = 0; k + 1 < xs.length; k += 2) if (xs[k + 1]! - xs[k]! > 0.5) out.push([toLL(f, xs[k]! + 0.3, y), toLL(f, xs[k + 1]! - 0.3, y)]);
  }
  return out;
}

/** Colours of the aiuole e ciottoli in 3D: pebble ground, two grass greens and the flower spots. */
export const BEDS_3D = { pebbles: "#c8b99c", stones: ["#efe8da", "#a39684", "#d9c9a8", "#8c8173", "#f5f1e8"], grass: ["#4f9a3e", "#5aa646"], edge: "#3a7a2c", flowers: ["#f472b6", "#facc15", "#f8fafc", "#c084fc", "#fb923c"] } as const;
/** Heights of the beds: thin flat slabs over the area's veil (0,35 m), the shadows (0,25 m) and the zones in Google 3D, so nothing covers them. */
export const BED_H = { pebbleBase: 0.55, pebble: 0.58, grassBase: 0.6, grass: 0.65, flowerBase: 0.65, flower: 0.7 } as const;

/**
 * Aiuole e ciottoli in 3D, drawn like the 2D pattern and following the outline traced: beds of grass 1,2 m wide with
 * 0,4 m pebble paths between them run parallel to the longest side of the largest patch (a zone drawn by hand: its own
 * main side; the automatic strips: their rows), cut exactly to the patches' outline — paths made of stones only (round
 * pebbles in white, sand, grey and brown), no ground sheet — with small flowers scattered on the grass. The work is done
 * in a local metre frame turned onto that side: the patches are cut into bands across it (clipped to them, so beds and
 * paths follow every edge of the shape), the pieces of rows stacked over the same band joined into one; with `area`
 * (the drawn outline) a piece reaching past it is cut into 0,5 m slices and only those wholly inside stay. The band pitch
 * grows while there would be more than `maxBeds` beds. Fixed pseudo-random flowers and stones, the same on every device.
 */
/** The sods (zolle) of the aiuole: in 2D paths and gaps 0,25 m wide (opts.gap), in 3D a hairline 5 cm (gap3d, too thin
 * for pebbles, so the sods read as one lawn barely parted); sods about 1,5 m long, pebbles 15–21 cm packed in rows. */
export const SOD = { path: 0.25, gap3d: 0.05, length: 1.5, stone: 0.075, stoneVar: 0.03, stoneRow: 0.22, stoneStep: 0.19 } as const;
/**
 * `opts.bedM`: the beds' width in metres (paths a third of it, stones and flowers in proportion) — the 2D map asks for
 * a fixed width on screen, so the stripes keep their size at every zoom; `gap`: the paths and gaps between sods in metres (SOD.gap3d when not given); `detail` shrinks the pebbles and flowers
 * against the beds (pebbles packed closer, more rows on a path); `maxStones` / `maxFlowers` cap the small parts.
 */
export function bedParts(patches: Ring[], maxBeds = 50, area?: Ring, opts: { bedM?: number; detail?: number; maxStones?: number; maxFlowers?: number; maxSods?: number; gap?: number } = {}): { beds: Ring[]; parts: TreePart[] } {
  const sc = (opts.bedM ?? 1.2) / 1.2, d = opts.detail ?? 1, maxStones = opts.maxStones ?? 520, maxSods = opts.maxSods ?? 120, maxFlowers = opts.maxFlowers ?? 36;
  const rings = patches.filter((r) => r.length >= 3);
  if (!rings.length) return { beds: [], parts: [] };
  const f = frameOf(rings.flat());
  // The direction of the beds: from the longest side of the largest patch.
  const big = rings.reduce((m, r) => (ringAreaM2(r) > ringAreaM2(m) ? r : m), rings[0]!).map((p) => toXY(f, p));
  let ang = Math.PI / 2, best = -1;
  big.forEach((p, i) => { const q = big[(i + 1) % big.length]!, d = dist(p, q); if (d > best) { best = d; ang = Math.atan2(q[1] - p[1], q[0] - p[0]); } });
  // Vertical on the map: of the zone's two side directions (its longest side and the one square to it), the one
  // nearer north–south, so the grass runs up and down the screen while still lying square to the outline traced.
  if (Math.abs(Math.sin(ang)) < Math.abs(Math.cos(ang))) ang += Math.PI / 2;
  const cs = Math.cos(ang), sn = Math.sin(ang);
  // [u, v]: u along the beds, v across them; and back to lat/lng.
  const toUV = (p: LatLng): LatLng => { const [x, y] = toXY(f, p); return [x * cs + y * sn, -x * sn + y * cs]; };
  const fromUV = ([u, v]: LatLng): LatLng => toLL(f, u * cs - v * sn, u * sn + v * cs);
  const uvRings = rings.map((r) => r.map(toUV));
  const us = uvRings.flat().map((p) => p[0]), vs = uvRings.flat().map((p) => p[1]);
  const u0 = Math.min(...us) - 1, u1 = Math.max(...us) + 1, v0 = Math.min(...vs), v1 = Math.max(...vs);
  const inArea = (p: LatLng) => !area || area.length < 3 || ringContains(area, p[0], p[1]);
  const uvInside = (r: LatLng[]) => r.every((p) => inArea(fromUV(p)));
  type R4 = { lo: number; hi: number; a: number; b: number };
  const rect = (r: R4): LatLng[] => [[r.lo, r.a], [r.lo, r.b], [r.hi, r.b], [r.hi, r.a]];
  const keepInside = (r: R4): R4[] => {
    if (uvInside(rect(r))) return [r];
    const out: R4[] = [];
    const st = Math.max(0.1, 0.5 * sc);
    for (let lo = r.lo; lo < r.hi - 1e-6; lo += st) {
      const hi = Math.min(r.hi, lo + st), sl = { ...r, lo, hi };
      if (!uvInside(rect(sl))) continue;
      const last = out[out.length - 1];
      if (last && Math.abs(last.hi - lo) < 1e-6) last.hi = hi; else out.push(sl);
    }
    return out;
  };
  /** The patches clipped to the band v ∈ [w0, w1] (uv metres), row pieces joined, kept inside the area. */
  const band = (w0: number, w1: number): LatLng[][] => {
    if (w1 - w0 < 0.02 * sc) return [];
    const pieces = uvRings.map((r) => clipBox(r, u0, u1, w0, w1)).filter((q) => q.length >= 3 && Math.abs(q.reduce((t, p, i) => { const n = q[(i + 1) % q.length]!; return t + p[0] * n[1] - n[0] * p[1]; }, 0)) / 2 > 0.05);
    const isRect = (q: LatLng[]) => q.length === 4 && new Set(q.map((p) => p[0].toFixed(4))).size === 2 && new Set(q.map((p) => p[1].toFixed(4))).size === 2;
    const rects: R4[] = pieces.filter(isRect).map((q) => ({ lo: Math.min(...q.map((p) => p[0])), hi: Math.max(...q.map((p) => p[0])), a: Math.min(...q.map((p) => p[1])), b: Math.max(...q.map((p) => p[1])) })).sort((x, y) => x.lo - y.lo);
    const merged: R4[] = [];
    for (const r of rects) {
      const last = merged[merged.length - 1];
      if (last && Math.abs(last.hi - r.lo) < 1e-3 && Math.abs(last.a - r.a) < 1e-3 && Math.abs(last.b - r.b) < 1e-3) last.hi = r.hi;
      else merged.push({ ...r });
    }
    return [...merged.flatMap(keepInside).map(rect), ...pieces.filter((q) => !isRect(q) && uvInside(q))];
  };
  const layout = (bed: number, path: number) => {
    const pitch = bed + path, beds: LatLng[][] = [], paths: LatLng[][] = [];
    const widthM = v1 - v0, n = Math.max(1, Math.round((widthM + path) / pitch));
    const off = (widthM - (n * pitch - path)) / 2;
    paths.push(...band(v0, v0 + Math.max(0, off)));
    for (let i = 0; i < n; i++) {
      const w0 = v0 + off + i * pitch, w1 = w0 + bed;
      beds.push(...band(Math.max(v0, w0), Math.min(v1, w1)));
      paths.push(...band(w1, i < n - 1 ? w1 + path : v1));
    }
    return { beds, paths, path };
  };
  let bed = 1.2 * sc, path = (opts.gap ?? SOD.gap3d) * sc, lay = layout(bed, path);
  for (let k = 0; lay.beds.length > maxBeds && k < 8; k++) { bed *= 1.3; path *= 1.15; lay = layout(bed, path); }
  // Each bed cut across into sods (zolle) about SOD.length long, with a pebble gap as wide as the paths between them;
  // the sods get longer while there would be more than maxSods.
  const spanU = (r: LatLng[]) => [Math.min(...r.map((p) => p[0])), Math.max(...r.map((p) => p[0]))] as const;
  const cut = (len: number) => {
    const sods: LatLng[][] = [], gaps: LatLng[][] = [];
    for (const r of lay.beds) {
      const [lo, hi] = spanU(r), L = hi - lo, n = Math.max(1, Math.round((L + path) / (len + path))), sl = (L - (n - 1) * path) / n;
      if (sl <= 0) { sods.push(r); continue; }
      for (let i = 0; i < n; i++) {
        const a = lo + i * (sl + path);
        const sod = clipBox(r, a, a + sl, -1e9, 1e9);
        if (sod.length >= 3) sods.push(sod);
        if (i < n - 1) { const g = clipBox(r, a + sl, a + sl + path, -1e9, 1e9); if (g.length >= 3) gaps.push(g); }
      }
    }
    return { sods, gaps };
  };
  let sodLen = SOD.length * sc, zolle = cut(sodLen);
  for (let k = 0; zolle.sods.length > maxSods && k < 10; k++) { sodLen *= 1.4; zolle = cut(sodLen); }
  lay = { beds: zolle.sods, paths: [...lay.paths, ...zolle.gaps], path };
  let seed = 11;
  const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
  const inUV = (r: LatLng[], p: LatLng) => ringContains(r, p[0], p[1]);
  const discUV = (c: LatLng, rad: number, n: number): LatLng[] => Array.from({ length: n }, (_, i) => [c[0] + Math.cos((2 * Math.PI * i) / n) * rad, c[1] + Math.sin((2 * Math.PI * i) / n) * rad] as LatLng);
  const beds = lay.beds.map((r) => r.map(fromUV));
  const parts: TreePart[] = beds.map((ring, n) => ({ ring, base: BED_H.grassBase, height: BED_H.grass, color: BEDS_3D.grass[n % 2]! }));
  // Pebbles packed along every path and every gap between sods, in rows across it, at most maxStones.
  const box4 = (r: LatLng[]) => ({ lo: Math.min(...r.map((p) => p[0])), hi: Math.max(...r.map((p) => p[0])), a: Math.min(...r.map((p) => p[1])), b: Math.max(...r.map((p) => p[1])) });
  const colsOf = (a: number, b: number) => Math.max(1, Math.floor((b - a) / (SOD.stoneRow * sc * d)));
  const want = lay.paths.reduce((t, r) => { const q = box4(r); return t + colsOf(q.a, q.b) * (q.hi - q.lo); }, 0);
  const along = Math.max(SOD.stoneStep * sc * d, want / maxStones);
  let stones = 0;
  for (const r of lay.paths) {
    const lo = Math.min(...r.map((p) => p[0])), hi = Math.max(...r.map((p) => p[0])), a = Math.min(...r.map((p) => p[1])), b = Math.max(...r.map((p) => p[1]));
    const cols = colsOf(a, b);
    for (let ci = 0; ci < cols && stones < maxStones; ci++) {
      const v = a + (b - a) * ((ci + 0.5) / cols);
      for (let u = lo + along * (ci % 2 ? 0.75 : 0.25); u < hi && stones < maxStones; u += along) {
        const disc = discUV([u + (rnd() - 0.5) * along * 0.3, v], (SOD.stone + rnd() * SOD.stoneVar) * sc * d, 7);
        if (!disc.every((p) => inUV(r, p))) continue;
        parts.push({ ring: disc.map(fromUV), base: BED_H.flowerBase, height: BED_H.flower, color: BEDS_3D.stones[(stones + Math.floor(rnd() * 3)) % BEDS_3D.stones.length]! });
        stones++;
      }
    }
  }
  // Small flowers on the grass, about one every 10 m² (a sod gets one now and then), at most maxFlowers.
  let flowers = 0;
  for (const [n, r] of lay.beds.entries()) {
    const lo = Math.min(...r.map((p) => p[0])), hi = Math.max(...r.map((p) => p[0])), a = Math.min(...r.map((p) => p[1])), b = Math.max(...r.map((p) => p[1]));
    const per = ((hi - lo) * (b - a)) / (10 * sc * sc), want = Math.min(4, Math.floor(per) + (rnd() < per % 1 ? 1 : 0));
    for (let k = 0; k < want && flowers < maxFlowers; k++) {
      const disc = discUV([lo + rnd() * (hi - lo), a + rnd() * (b - a)], (0.18 + rnd() * 0.07) * sc * d, 8);
      if (!disc.every((p) => inUV(r, p))) continue;
      parts.push({ ring: disc.map(fromUV), base: BED_H.flowerBase, height: BED_H.flower, color: BEDS_3D.flowers[(n + k) % BEDS_3D.flowers.length]! });
      flowers++;
    }
  }
  return { beds, parts };
}

/**
 * The vines in 3D: rows of vines across each zone (east–west, like the 2D), each row a low green wall 0,8 m wide and
 * 1,6 m tall standing on the ground (`lite`: one wall; else a darker foot up to 0,7 m and the leafy part over it), rows
 * 2,5 m apart, kept 0,4 m off the ends of their strip; the spacing grows while there would be more than `max` rows.
 * The zone patches are the axis-aligned row strips of vineLayout, so each one is a rectangle in the local frame.
 */
export const VINE_ROW = { pitch: 2.5, width: 0.8, height: 1.6, foot: 0.7, leaf: "#3f7d32", leafTop: "#5a9e45", foot3d: "#4a3b2a" } as const;
function vineRowsOf(zones: Ring[], max: number) {
  const rings = zones.filter((r) => r.length >= 4);
  if (!rings.length) return null;
  const f = frameOf(rings.flat());
  const boxes = rings.map((r) => { const xy = r.map((p) => toXY(f, p)); const xs = xy.map((q) => q[0]), ys = xy.map((q) => q[1]); return { x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) }; });
  const y0 = Math.min(...boxes.map((b) => b.y0));
  const rowsAt = (pitch: number) => boxes.flatMap((b) => {
    const out: Array<{ x0: number; x1: number; y: number }> = [];
    for (let k = Math.ceil((b.y0 - y0 - pitch / 2) / pitch); ; k++) {
      const y = y0 + pitch / 2 + k * pitch;
      if (y > b.y1 - VINE_ROW.width / 2) break;
      if (y < b.y0 + VINE_ROW.width / 2) continue;
      if (b.x1 - b.x0 > 1.2) out.push({ x0: b.x0 + 0.4, x1: b.x1 - 0.4, y });
    }
    return out;
  });
  let pitch: number = VINE_ROW.pitch, rows = rowsAt(pitch);
  for (let k = 0; rows.length > max && k < 12; k++) { pitch *= 1.25; rows = rowsAt(pitch); }
  return { f, rows };
}

/** The vine rows as segments [west end, east end] in lat/lng (the same rows vineRowParts stands up), for the 3D engine. */
export function vineRowSegments(zones: Ring[], max = 400): Array<[LatLng, LatLng]> {
  const r = vineRowsOf(zones, max);
  return r ? r.rows.map((row) => [toLL(r.f, row.x0, row.y), toLL(r.f, row.x1, row.y)]) : [];
}

export function vineRowParts(zones: Ring[], max = 160, lite = false): TreePart[] {
  const r0 = vineRowsOf(zones, max);
  if (!r0) return [];
  const { f, rows } = r0;
  const h = VINE_ROW.width / 2;
  const box = (r: { x0: number; x1: number; y: number }, half: number): Ring => [toLL(f, r.x0, r.y - half), toLL(f, r.x1, r.y - half), toLL(f, r.x1, r.y + half), toLL(f, r.x0, r.y + half)];
  return rows.flatMap((r): TreePart[] => lite
    ? [{ ring: box(r, h), base: 0, height: VINE_ROW.height, color: VINE_ROW.leaf }]
    : [{ ring: box(r, h * 0.35), base: 0, height: VINE_ROW.foot, color: VINE_ROW.foot3d }, { ring: box(r, h), base: VINE_ROW.foot, height: VINE_ROW.height - 0.15, color: VINE_ROW.leaf }, { ring: box(r, h * 0.85), base: VINE_ROW.height - 0.15, height: VINE_ROW.height, color: VINE_ROW.leafTop }]);
}

/** Vineyard 3D colours: the hedge of the windbreak and the shade net. */
export const VINE_3D = { hedge: "#2f6b2a", hedgeTop: "#3d8a35", net: "#1f2933" } as const;

/**
 * The windbreak in 3D: a hedge along its edge, a 1.6 m wide wall whose height follows its strength (1.8 m at 10 %,
 * up to 4 m at full), in two slabs, the top a lighter green.
 */
/** The hedge's width on the ground (m): 1,5 m for a light windbreak, up to 3 m at full strength. */
export const hedgeWidthM = (strength: number) => 1.5 + 1.5 * Math.min(1, Math.max(0, strength) / 100);

export function hedgeParts(edge: Ring, strength: number): TreePart[] {
  if (edge.length < 2 || strength <= 0) return [];
  const f = frameOf(edge);
  const [a, b] = edge.map((p) => toXY(f, p)) as [[number, number], [number, number]];
  const len = dist(a, b);
  if (len < 1) return [];
  const half = hedgeWidthM(strength) / 2;
  const ux = (b[0] - a[0]) / len, uy = (b[1] - a[1]) / len, nx = -uy * half, ny = ux * half;
  const ring: Ring = [[a[0] + nx, a[1] + ny], [b[0] + nx, b[1] + ny], [b[0] - nx, b[1] - ny], [a[0] - nx, a[1] - ny]].map(([x, y]) => toLL(f, x!, y!));
  const h = 1.8 + 2.2 * Math.min(1, strength / 100);
  return [{ ring, base: 0, height: h - 0.5, color: VINE_3D.hedge }, { ring, base: h - 0.5, height: h, color: VINE_3D.hedgeTop }];
}

/**
 * The shade net in 3D: a mesh of thin dark threads (every 1.2 m both ways) 2.2 m up over its strip, see-through
 * between them, held by posts at its corners.
 */
export function netParts(strip: Ring, lite = false): TreePart[] {
  if (strip.length < 4) return [];
  const f = frameOf(strip);
  const [a, b, , d] = strip.map((p) => toXY(f, p)) as Array<[number, number]>;
  const len = dist(a!, b!), dep = dist(a!, d!);
  if (len < 1 || dep < 1) return [];
  const ux = [(b![0] - a![0]) / len, (b![1] - a![1]) / len], vy = [(d![0] - a![0]) / dep, (d![1] - a![1]) / dep];
  const at = (s2: number, t: number): [number, number] => [a![0] + ux[0]! * s2 + vy[0]! * t, a![1] + ux[1]! * s2 + vy[1]! * t];
  const box = (s0: number, s1: number, t0: number, t1: number): Ring => [at(s0, t0), at(s1, t0), at(s1, t1), at(s0, t1)].map(([x, y]) => toLL(f, x, y));
  const parts: TreePart[] = strip.map((p) => ({ ring: crownRing(p, 0.1, 6), base: 0, height: 2.2, color: "#5b4a3a" }));
  // Lite (the photorealistic 3D): one see-through dark sheet instead of the threads.
  if (lite) { parts.push({ ring: box(0, len, 0, dep), base: 2.15, height: 2.2, color: `${VINE_3D.net}8c` }); return parts; }
  const t = 0.07, step = 1.2;
  for (let s2 = 0; s2 <= len + 1e-6; s2 += step) parts.push({ ring: box(s2 - t, s2 + t, 0, dep), base: 2.15, height: 2.2, color: VINE_3D.net });
  for (let t2 = 0; t2 <= dep + 1e-6; t2 += step) parts.push({ ring: box(0, len, t2 - t, t2 + t), base: 2.15, height: 2.2, color: VINE_3D.net });
  return parts;
}

/**
 * The shade strips the layout makes (rows of grid cells) joined into blocks, so the sails are cut over a whole block
 * (at most 6 m each) instead of over every strip: strips touching side by side form one block when together they
 * fill at least 85 % of its rectangle; any other strip, and a zone of its own shape, stays as it is.
 */
export function shadeBlocks(rings: Ring[]): Ring[] {
  const quads = rings.map((r) => (r.length > 3 && r[0]![0] === r[r.length - 1]![0] && r[0]![1] === r[r.length - 1]![1] ? r.slice(0, -1) : r));
  const four = quads.filter((q) => q.length === 4);
  if (four.length < 2) return quads;
  const o = four[0]![0]!, k = Math.cos((o[0] * Math.PI) / 180);
  const xy = (p: [number, number]): [number, number] => [(p[1] - o[1]) * 111_320 * k, (p[0] - o[0]) * 111_320];
  const ll = (x: number, y: number): [number, number] => [o[0] + y / 111_320, o[1] + x / (111_320 * k)];
  const [a0, b0] = [xy(four[0]![0]!), xy(four[0]![1]!)], [, , , d0] = [0, 0, 0, xy(four[0]![3]!)];
  const ab = Math.hypot(b0[0] - a0[0], b0[1] - a0[1]), ad = Math.hypot(d0[0] - a0[0], d0[1] - a0[1]);
  const lng = ab >= ad ? [b0[0] - a0[0], b0[1] - a0[1]] : [d0[0] - a0[0], d0[1] - a0[1]];
  const L = Math.hypot(lng[0]!, lng[1]!) || 1, u = [lng[0]! / L, lng[1]! / L], v = [-u[1]!, u[0]!];
  const box = four.map((q) => {
    const ps = q.map(xy), ss = ps.map((p) => p[0] * u[0]! + p[1] * u[1]!), ts = ps.map((p) => p[0] * v[0]! + p[1] * v[1]!);
    return { s0: Math.min(...ss), s1: Math.max(...ss), t0: Math.min(...ts), t1: Math.max(...ts) };
  });
  const parent = box.map((_, i) => i), find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i]!)));
  const near = (a: number, b: number, c: number, d: number) => Math.max(a, c) - Math.min(b, d) <= 0.6; // ranges touch or nearly
  const over = (a: number, b: number, c: number, d: number) => Math.min(b, d) - Math.max(a, c) > 0.5;
  for (let i = 0; i < box.length; i++) for (let j = i + 1; j < box.length; j++) {
    const A = box[i]!, B = box[j]!;
    if ((over(A.s0, A.s1, B.s0, B.s1) && near(A.t0, A.t1, B.t0, B.t1)) || (over(A.t0, A.t1, B.t0, B.t1) && near(A.s0, A.s1, B.s0, B.s1))) parent[find(i)] = find(j);
  }
  const groups = new Map<number, number[]>();
  box.forEach((_, i) => { const r = find(i); groups.set(r, [...(groups.get(r) ?? []), i]); });
  const out: Ring[] = quads.filter((q) => q.length !== 4);
  for (const idx of groups.values()) {
    const bs = idx.map((i) => box[i]!);
    const s0 = Math.min(...bs.map((b) => b.s0)), s1 = Math.max(...bs.map((b) => b.s1)), t0 = Math.min(...bs.map((b) => b.t0)), t1 = Math.max(...bs.map((b) => b.t1));
    const filled = bs.reduce((n, b) => n + (b.s1 - b.s0) * (b.t1 - b.t0), 0) / Math.max(1e-6, (s1 - s0) * (t1 - t0));
    if (idx.length > 1 && filled >= 0.85) {
      const at = (ss: number, tt: number) => ll(u[0]! * ss + v[0]! * tt, u[1]! * ss + v[1]! * tt);
      out.push([at(s0, t0), at(s1, t0), at(s1, t1), at(s0, t1)]);
    } else for (const i of idx) out.push(four[i]!);
  }
  return out;
}

/** Shade patches joined into blocks per orientation group, keeping any explicit free `angle` set by hand. */
export function shadePatchBlocks(patches: Patch[]): Array<{ ring: Ring; angle?: number }> {
  const byAng = new Map<string, { angle?: number; rings: Ring[]; tri?: Ring }>();
  for (const p of patches) {
    if (p.kind !== "shade") continue;
    const key = p.exact ? `exact:${byAng.size}` : p.angle !== undefined ? `ang:${p.angle.toFixed(5)}` : "auto";
    const entry = byAng.get(key) ?? { ...(p.angle !== undefined ? { angle: p.angle } : {}), ...(p.tri ? { tri: p.tri } : {}), rings: [] };
    entry.rings.push(p.ring);
    byAng.set(key, entry);
  }
  const out: Array<{ ring: Ring; angle?: number }> = [];
  for (const [key, g] of byAng) {
    // A triangle drawn as an Ombra zone is the sail itself (asked: the sail was tiny in a 605 m² zone): its base on
    // the zone's longest side, its high corner over the opposite vertex, as big as the zone.
    if (key.startsWith("exact:") && g.tri) { out.push(triangleSail(g.tri)); continue; }
    if (key.startsWith("exact:") && g.rings.length === 1 && g.rings[0]!.length === 3) { out.push(triangleSail(g.rings[0]!)); continue; }
    for (const ring of shadeBlocks(g.rings)) out.push(fitSail(ring, g.angle));
  }
  return out;
}

/**
 * The sail's rectangle for a triangular zone: the base along its longest side, as deep as the triangle is high, turned
 * so the sail's high corner (sailCorners' A, on the far side) stands toward the third vertex. The sail then covers about
 * the zone itself, whatever renders it (2D fans, simple 3D slabs, the realistic model).
 */
export function triangleSail(tri: Ring): { ring: Ring; angle: number } {
  const f = frameOf(tri), p = tri.map((q) => toXY(f, q));
  let bi = 0, best = -1;
  for (let i = 0; i < 3; i++) { const a = p[i]!, b = p[(i + 1) % 3]!, L = Math.hypot(b[0] - a[0], b[1] - a[1]); if (L > best) { best = L; bi = i; } }
  let P = p[bi]!, Q = p[(bi + 1) % 3]!;
  const T = p[(bi + 2) % 3]!;
  // The apex on the left of P→Q (where sailCorners puts A).
  if ((Q[0] - P[0]) * (T[1] - P[1]) - (Q[1] - P[1]) * (T[0] - P[0]) < 0) [P, Q] = [Q, P];
  const L = Math.hypot(Q[0] - P[0], Q[1] - P[1]) || 1, ux: [number, number] = [(Q[0] - P[0]) / L, (Q[1] - P[1]) / L], vy: [number, number] = [-ux[1], ux[0]];
  const h = Math.max(0.5, (T[0] - P[0]) * vy[0] + (T[1] - P[1]) * vy[1]);
  // sailCorners puts the corners at 0,92 of the half-extents: the rectangle is that much bigger, so the base corners
  // fall on the zone's base vertices and the high corner at the triangle's height.
  const mx = (P[0] + Q[0]) / 2 + vy[0] * h / 2, my = (P[1] + Q[1]) / 2 + vy[1] * h / 2, hx = (L * 0.97) / 2 / 0.92, hz = (h * 0.97) / 2 / 0.92; // 3 % in: a vertex drawn on the area's edge stays inside
  const at = (x: number, z: number) => toLL(f, mx + ux[0] * x + vy[0] * z, my + ux[1] * x + vy[1] * z);
  return { ring: [at(-hx, -hz), at(hx, -hz), at(hx, hz), at(-hx, hz)], angle: Math.atan2(ux[1], ux[0]) };
}

/**
 * The sail's own rectangle inside its shade block (asked: a sail must never stand out of the area). A block in a corner
 * of the area, or turned by hand, has a bounding rectangle far bigger than itself, and the sail as big as that
 * rectangle spilled out with its posts. The rectangle is shrunk (and moved toward the block's middle) until the sail's
 * three corners and its edges' midpoints lie inside the block; its orientation is kept.
 */
export function fitSail(ring: Ring, angle?: number): { ring: Ring; angle?: number } {
  if (ring.length < 3) return { ring, ...(angle !== undefined ? { angle } : {}) };
  const R = rectFrameOf(ring, angle), vy: [number, number] = [-R.ux[1], R.ux[0]];
  const loc = ring.map((p) => { const [x, y] = toXY(R.f, p), dx = x - R.cx, dy = y - R.cy; return [dx * R.ux[0] + dy * R.ux[1], dx * vy[0] + dy * vy[1]] as [number, number]; });
  const inside = (x: number, z: number) => {
    let c = false;
    for (let i = 0, j = loc.length - 1; i < loc.length; j = i++) {
      const a = loc[i]!, b = loc[j]!;
      if ((a[1] > z) !== (b[1] > z) && x < ((b[0] - a[0]) * (z - a[1])) / (b[1] - a[1]) + a[0]) c = !c;
    }
    return c;
  };
  const gx = loc.reduce((t, q) => t + q[0], 0) / loc.length, gz = loc.reduce((t, q) => t + q[1], 0) / loc.length;
  const ang = Math.atan2(R.ux[1], R.ux[0]);
  const ll = (x: number, z: number) => toLL(R.f, R.cx + R.ux[0] * x + vy[0] * z, R.cy + R.ux[1] * x + vy[1] * z);
  for (let k = 1; k >= 0.2; k -= 0.05) {
    const rx = (R.w / 2) * k, rz = (R.d / 2) * k;
    for (const t of [0, 0.5, 1]) {
      const cx = gx * t, cz = gz * t;
      const sx = rx * 0.92, sz = rz * 0.92;
      const A: [number, number] = [cx, cz + sz], B: [number, number] = [cx - sx, cz - sz], C: [number, number] = [cx + sx, cz - sz];
      const pts = [A, B, C, [(A[0] + B[0]) / 2, (A[1] + B[1]) / 2], [(B[0] + C[0]) / 2, (B[1] + C[1]) / 2], [(A[0] + C[0]) / 2, (A[1] + C[1]) / 2]] as Array<[number, number]>;
      if (pts.every(([x, z]) => inside(x, z))) {
        if (k > 0.999 && t === 0) return { ring, ...(angle !== undefined ? { angle } : {}) };
        return { ring: [ll(cx - rx, cz - rz), ll(cx + rx, cz - rz), ll(cx + rx, cz + rz), ll(cx - rx, cz + rz)], angle: ang };
      }
    }
  }
  return { ring, ...(angle !== undefined ? { angle } : {}) };
}

/* ---------------- Four-point hypar shade sails on two inclined wooden posts ---------------- */

export type PapillonUnit = { x: number; z: number; yaw: number; r: number; rx: number; rz: number };
/**
 * One sail per shade block, as big as the block: the sail grows with the m² of shade instead of being repeated
 * (rx, rz its half-extents; r the smaller one, kept for the round helpers).
 */
export function papillonUnits(w: number, d: number): PapillonUnit[] {
  if (w < 0.8 || d < 0.8) return [];
  return [{ x: 0, z: 0, yaw: 0, r: Math.min(w, d) / 2, rx: w / 2, rz: d / 2 }];
}
/**
 * How open the sails are (0–1) at the simulation's sun: they open with the day's heat and close at dusk, at night and
 * in winter: fully open from 15° of sun, closed under 5°.
 */
export function shadeOpenness(sunHeight: number | null | undefined, season?: string): number {
  if (season === "inverno" || sunHeight == null) return season === "inverno" ? 0 : 1;
  return Math.max(0, Math.min(1, (sunHeight - 5) / 10));
}
/** How far a canopy reaches when `open` (0–1): furled between the two posts when closed. */
export function canopyReach(r: number, open: number): number {
  const o = Math.max(0, Math.min(1, open));
  return r * (0.12 + 0.88 * o);
}
/** The three corners of the triangular sail over a unit (local x, z): A high in the middle of the far side, B and C the base. */
export function sailCorners(u: PapillonUnit): Array<[number, number]> {
  const sx = u.rx * 0.92, sz = u.rz * 0.92;
  return [[u.x, u.z + sz], [u.x - sx, u.z - sz], [u.x + sx, u.z - sz]];
}
/** Triangular retractable sail seen from above, with concave edges; as `open` → 0 the two base tips run back to the high corner. */
export function papillonFan(u: PapillonUnit, open: number, seg = 24): Array<[number, number]> {
  const o = Math.max(0, Math.min(1, open));
  const [A, B0, C0] = sailCorners(u);
  const reach = 0.08 + 0.92 * o;
  const B: [number, number] = [A![0] + (B0![0] - A![0]) * reach, A![1] + (B0![1] - A![1]) * reach];
  const C: [number, number] = [A![0] + (C0![0] - A![0]) * reach, A![1] + (C0![1] - A![1]) * reach];
  const corners = [A!, B, C];
  const g = [(A![0] + B[0] + C[0]) / 3, (A![1] + B[1] + C[1]) / 3];
  const perEdge = Math.max(2, Math.round(seg / 3));
  const sag = 0.16 * (0.4 + 0.6 * o);
  const pts: Array<[number, number]> = [];
  for (let e = 0; e < 3; e++) {
    const a = corners[e]!, b = corners[(e + 1) % 3]!;
    for (let k = 0; k < perEdge; k++) {
      const t = k / perEdge;
      const px = a[0] + (b[0] - a[0]) * t, pz = a[1] + (b[1] - a[1]) * t;
      const pull = sag * 4 * t * (1 - t);
      pts.push([px + (g[0]! - px) * pull, pz + (g[1]! - pz) * pull]);
    }
  }
  return pts;
}
/** A shade ring as a centred rectangle frame; honours `angle` when set freely by the user instead of auto-snapping to the longest edge. */
export function rectFrameOf(ring: Ring, angle?: number): { f: Frame; cx: number; cy: number; ux: [number, number]; w: number; d: number } {
  const f = frameOf(ring), pts = ring.map((p) => toXY(f, p));
  let ux: [number, number] = [1, 0];
  if (angle !== undefined && Number.isFinite(angle)) {
    ux = [Math.cos(angle), Math.sin(angle)];
  } else {
    let best = 0;
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i]!, b = pts[(i + 1) % pts.length]!, L = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (L > best) { best = L; ux = [(b[0] - a[0]) / L, (b[1] - a[1]) / L]; }
    }
  }
  const vy: [number, number] = [-ux[1], ux[0]];
  const ss = pts.map((p) => p[0] * ux[0] + p[1] * ux[1]), ts = pts.map((p) => p[0] * vy[0] + p[1] * vy[1]);
  const s0 = Math.min(...ss), s1 = Math.max(...ss), t0 = Math.min(...ts), t1 = Math.max(...ts);
  const cs = (s0 + s1) / 2, ct = (t0 + t1) / 2;
  return { f, cx: ux[0] * cs + vy[0] * ct, cy: ux[1] * cs + vy[1] * ct, ux, w: s1 - s0, d: t1 - t0 };
}
/** Triangular retractable sails on the 2D map: concave sail cloth, a wooden post at each corner and the base tips' lines. */
export function papillonsOf(ring: Ring, open = 1, angle?: number): { fans: Ring[]; poles: LatLng[]; ribs: Ring[] } {
  if (ring.length < 3) return { fans: [], poles: [], ribs: [] };
  const R = rectFrameOf(ring, angle), vy: [number, number] = [-R.ux[1], R.ux[0]];
  const ll = (x: number, z: number) => toLL(R.f, R.cx + R.ux[0] * x + vy[0] * z, R.cy + R.ux[1] * x + vy[1] * z);
  const fans: Ring[] = [], poles: LatLng[] = [], ribs: Ring[] = [];
  const seen = new Set<string>();
  const addPole = (x: number, z: number) => {
    const k = `${Math.round(x * 4)}:${Math.round(z * 4)}`;
    if (!seen.has(k)) { seen.add(k); poles.push(ll(x, z)); }
  };
  for (const u of papillonUnits(R.w, R.d)) {
    const reach = 0.08 + 0.92 * Math.max(0, Math.min(1, open));
    fans.push(papillonFan(u, open).map(([x, z]) => ll(x, z)));
    // A wooden post at each of the three corners.
    const [A, B, C] = sailCorners(u);
    for (const [x, z] of [A!, B!, C!]) addPole(x, z);
    // The lines from the two base tips (where they are now) to their posts.
    for (const P of [B!, C!]) ribs.push([ll(A![0] + (P[0] - A![0]) * reach, A![1] + (P[1] - A![1]) * reach), ll(P[0], P[1])]);
  }
  return { fans, poles, ribs };
}
