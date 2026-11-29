import { test, expect } from "vitest";
import { papillonsOf, shadePatchBlocks, piazzaLayout } from "@/models/area-layout";
import { ringAreaM2, ringContains } from "@/models/place-area";
test("a sail on a turned zone in a corner stays inside the area", () => {
  const ring: Array<[number, number]> = [[41.57142202082335,14.662353129839147],[41.57126128740171,14.663741329992405],[41.5706799049658,14.66364020603865],[41.57086798403091,14.662191013181797]];
  const zones = [{ id: "z", kind: "ombra", name: "Vele", ring: [[41.57111861822696,14.663399400248295],[41.57123873939017,14.663724346107642],[41.57085289487554,14.663668234192585]], angle: 0.4589306116357338 }];
  const data = piazzaLayout(ring, 3, 0, 10, { best: true }, zones as never, 0, [], 0)!;
  let outs = 0, total = 0;
  for (const b of shadePatchBlocks(data.patches)) {
    const { fans, poles } = papillonsOf(b.ring, 1, b.angle);
    for (const q of [...fans.flat(), ...poles]) { total++; if (!ringContains(ring, q[0], q[1])) outs++; }
  }
  expect(outs).toBe(0);
});

test("a triangle drawn as Ombra is the sail itself, about as big as the zone", () => {
  const ring: Array<[number, number]> = [[41.57142202082335,14.662353129839147],[41.57126128740171,14.663741329992405],[41.5706799049658,14.66364020603865],[41.57086798403091,14.662191013181797]];
  const zone: Array<[number, number]> = [[41.571147264082896,14.663395030319464],[41.57125804957141,14.663737063653855],[41.570854000864216,14.663670632552623]];
  const zones = [{ id: "z", kind: "ombra", name: "Vele", ring: zone, angle: 0.4085839163799582 }];
  const data = piazzaLayout(ring, 0, 0, 10, { best: true }, zones as never, 0, [], 0)!;
  const blocks = shadePatchBlocks(data.patches);
  const fans = blocks.flatMap((b) => papillonsOf(b.ring, 1, b.angle).fans);
  const m2 = fans.reduce((t, f) => t + ringAreaM2(f), 0);
  expect(m2).toBeGreaterThan(ringAreaM2(zone) * 0.6);
  for (const q of fans.flat()) expect(ringContains(ring, q[0], q[1])).toBe(true);
});
