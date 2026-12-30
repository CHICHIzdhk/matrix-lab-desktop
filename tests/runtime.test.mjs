import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import test from "node:test";
import vm from "node:vm";
import { loadPyodide } from "pyodide";

test("the real Pyodide engine loads both Python files through the runtime adapter", async () => {
  const root = new URL("../", import.meta.url);
  const context = vm.createContext({
    URL,
    loadPyodide: (options) => {
      assert.equal(options.indexURL, "https://cdn.jsdelivr.net/pyodide/v314.0.8/full/");
      return loadPyodide({ indexURL: fileURLToPath(new URL("node_modules/pyodide/", root)) });
    },
    fetch: async (url) => {
      const path = new URL(url).pathname.slice(1);
      assert.ok(["src/python/core.py", "src/python/lab_math.py"].includes(path));
      return new Response(await readFile(new URL(path, root), "utf8"));
    },
  });
  const adapter = new vm.SourceTextModule(await readFile(new URL("src/runtime.js", root), "utf8"), {
    context,
    initializeImportMeta(meta) { meta.url = "https://matrix-lab.test/src/runtime.js"; },
  });
  await adapter.link(() => { throw new Error("Unexpected adapter import"); });
  await adapter.evaluate();
  const { connectPython, calculateScene } = adapter.namespace;
  const [runtime, sameRuntime] = await Promise.all([connectPython(), connectPython()]);
  assert.equal(runtime, sameRuntime);
  const request = { matrix: [[-1, 0], [0, 1]], vector: [2, 1], progress: 1, grid_step: 1 };
  const area = calculateScene(runtime, { ...request, mode: "area" });
  assert.equal(area.ok, true);
  assert.equal(area.scene.analysis.determinant, -1);
  assert.equal(area.scene.analysis.rank, 2);
  const eigen = calculateScene(runtime, { ...request, mode: "eigen" });
  assert.equal(eigen.ok, true);
  assert.equal(eigen.scene.eigen.pairs.length, 2);
  assert.equal(eigen.scene.eigen.pairs[1].value, -1);
  const combination = calculateScene(runtime, { ...request, mode: "combination", combination: {u: [2, 0], w: [1, 2], alpha: -2, beta: 0.5} });
  assert.equal(combination.ok, true);
  assert.equal(JSON.stringify(combination.scene.combination.result), "[-3.5,1]");
  const tiny = calculateScene(runtime, { ...request, mode: "area", matrix: [[1e-200, 0], [0, 2e-200]] });
  assert.equal(tiny.ok, true);
  assert.equal(tiny.scene.analysis.rank, 2);
  assert.notEqual(tiny.scene.analysis.determinant_text, "0");
  const rotation = calculateScene(runtime, { ...request, mode: "eigen", matrix: [[0, -1], [1, 0]] });
  assert.equal(rotation.scene.eigen.kind, "none");
  const invalid = calculateScene(runtime, { ...request, matrix: [["", 0], [0, 1]] });
  assert.equal(invalid.ok, false);
  assert.match(invalid.error, /请填写/);
  const composed = calculateScene(runtime, { ...request, mode: "compose", matrix: [[0, -1], [1, 0]], composition: {matrix_b: [[1, 1], [0, 1]], order: "AB"}, progress: 0.5 });
  assert.equal(composed.ok, true);
  assert.equal(JSON.stringify(composed.scene.transformed_vector), "[3,1]");
  assert.equal(JSON.stringify(composed.scene.journey.final_vector), "[-1,3]");
  const restored = calculateScene(runtime, { ...request, mode: "inverse", matrix: [[1, 1], [0, 1]] });
  assert.equal(restored.ok, true);
  assert.equal(restored.scene.journey.available, true);
  assert.equal(JSON.stringify(restored.scene.transformed_vector), "[2,1]");
  const singular = calculateScene(runtime, { ...request, mode: "inverse", matrix: [[1, 0], [0, 0]] });
  assert.equal(singular.ok, true);
  assert.equal(singular.scene.journey.available, false);
  const basis = calculateScene(runtime, { ...request, mode: "basis", matrix: [[1.5, 0.5], [0.5, 1.5]], basis_change: {preset: "oblique"} });
  assert.equal(basis.ok, true);
  assert.equal(JSON.stringify(basis.scene.basis_change.coordinates), "[1.5,0.5]");
  assert.equal(JSON.stringify(basis.scene.basis_change.comparison.matrix), "[[2,0],[0,1]]");
  const edited = calculateScene(runtime, { ...request, mode: "basis", basis_change: {preset: "oblique", coordinates: [2, -1]} });
  assert.equal(JSON.stringify(edited.scene.vector), "[1,3]");
  const system = calculateScene(runtime, {mode: "system", system: {matrix: [[1, 1], [1, -1]], rhs: [3, 1]}});
  assert.equal(system.ok, true);
  assert.equal(system.scene.system.kind, "unique");
  assert.equal(JSON.stringify(system.scene.system.solution), "[2,1]");
  const projection = calculateScene(runtime, {mode: "projection", projection: {vector: [1, 3], direction: [2, 1]}});
  assert.equal(projection.ok, true);
  assert.equal(JSON.stringify(projection.scene.projection.projected), "[2,1]");
  const fit = calculateScene(runtime, {mode: "least_squares", fit: {points: [[-2, -1], [-1, 0], [0, 2], [1, 2], [2, 4]]}});
  assert.equal(fit.ok, true);
  assert.equal(fit.scene.fit.sse, 0.8);
  assert.equal(fit.scene.fit.slope, 1.2);
  const invalidBasis = calculateScene(runtime, { ...request, mode: "basis", basis_change: {p: [1, 0], q: [2, 0]} });
  assert.equal(invalidBasis.ok, true);
  assert.equal(invalidBasis.scene.basis_change.available, false);
});
