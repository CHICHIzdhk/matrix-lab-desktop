import assert from "node:assert/strict";
import test from "node:test";
import { snapDraggedVector } from "../src/ui/plane.js";

const svg = (matrix = {a: 1, b: 0, c: 0, d: 1}) => ({getScreenCTM: () => matrix});

test("drag snapping captures nearby lattice points including negative coordinates", () => {
  for (const [point, expected] of [[[2.03, 1.04], [2, 1]], [[-2.03, -1.04], [-2, -1]], [[-0.03, 0.04], [0, 0]]]) {
    const result = snapDraggedVector(svg(), point, 62);
    assert.deepEqual(result.vector, expected);
    assert.equal(result.snap.kind, "integer");
  }
  const point = [2.24, 1.24];
  assert.deepEqual(snapDraggedVector(svg(), point, 62), {vector: point, snap: null});
});

test("axis snapping preserves the unconstrained coordinate", () => {
  const horizontal = snapDraggedVector(svg(), [2.27, 0.05], 62);
  assert.deepEqual(horizontal.vector, [2.27, 0]);
  assert.equal(horizontal.snap.kind, "x-axis");
  const vertical = snapDraggedVector(svg(), [0.05, -2.27], 62);
  assert.deepEqual(vertical.vector, [0, -2.27]);
  assert.equal(vertical.snap.kind, "y-axis");
});

test("hysteresis releases integer and axis snaps beyond the outer threshold", () => {
  const first = snapDraggedVector(svg(), [2.03, 1.03], 62);
  assert.equal(first.snap.kind, "integer");
  const held = snapDraggedVector(svg(), [2.08, 1.03], 62, first.snap);
  assert.deepEqual(held.vector, [2, 1]);
  assert.equal(snapDraggedVector(svg(), [2.12, 1.08], 62, held.snap).snap, null);
  const axis = snapDraggedVector(svg(), [2.27, 0.05], 62);
  assert.equal(snapDraggedVector(svg(), [2.27, 0.09], 62, axis.snap).vector[1], 0);
  assert.equal(snapDraggedVector(svg(), [2.27, 0.23], 62, axis.snap).snap, null);
});

test("snap distance follows screen transforms and avoids rounding every point at low zoom", () => {
  assert.equal(snapDraggedVector(svg(), [2.075, 1], 62).snap, null);
  assert.deepEqual(snapDraggedVector(svg({a: 0.5, b: 0, c: 0, d: 0.5}), [2.075, 1], 62).vector, [2, 1]);
  assert.equal(snapDraggedVector(svg({a: 2, b: 0, c: 0, d: 0.5}), [2.08, 1.08], 62).snap, null);
  assert.deepEqual(snapDraggedVector(svg({a: 0, b: 1, c: -1, d: 0}), [2.03, 1.04], 62).vector, [2, 1]);
  assert.equal(snapDraggedVector(svg(), [2.4, 1.4], 12).snap, null);
});

test("missing screen geometry leaves the original vector untouched", () => {
  const point = [2.03, 1.04];
  assert.deepEqual(snapDraggedVector(svg(null), point, 62), {vector: point, snap: null});
});

test("axis snapping requires a small angle even for short vectors", () => {
  for (const point of [[0.25, 0.09], [-0.25, -0.09], [0.09, 0.25]]) {
    assert.equal(snapDraggedVector(svg(), point, 62).snap, null);
  }
  const axis = snapDraggedVector(svg(), [0.4, 0.015], 62);
  assert.equal(axis.snap.kind, "x-axis");
  assert.equal(snapDraggedVector(svg(), [0.4, 0.03], 62, axis.snap).snap.kind, "x-axis");
  assert.equal(snapDraggedVector(svg(), [0.4, 0.04], 62, axis.snap).snap, null);
  assert.equal(snapDraggedVector(svg(), [2.08, 1.06], 62).snap, null);
});
