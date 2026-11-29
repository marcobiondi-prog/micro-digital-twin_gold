import { test, expect } from "vitest";
import { papillonsOf, shadePatchBlocks, piazzaLayout } from "@/models/area-layout";
import { ringContains } from "@/models/place-area";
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
