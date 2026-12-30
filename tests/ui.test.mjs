import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import test from "node:test";
import { parseHTML } from "linkedom";

const root = new URL("../", import.meta.url);
const pythonPath = fileURLToPath(new URL("src/python/", root));
const pythonCommand = "import sys; sys.path.insert(0,sys.argv[1]); from core import evaluate_json; print(evaluate_json(sys.stdin.read()))";

async function laboratory({ reduced = false, desktop = true } = {}) {
  const { document, window } = parseHTML(await readFile(new URL("index.html", root), "utf8"));
  window.Element.prototype.getBoundingClientRect = () => ({ width: 720 });
  const frames = new Map();
  const errors = [];
  const captured = new Set();
  const svg = document.querySelector("#plane");
  svg.setPointerCapture = (id) => captured.add(id);
  svg.hasPointerCapture = (id) => captured.has(id);
  svg.releasePointerCapture = (id) => captured.delete(id);
  svg.getScreenCTM = () => ({ a: 1, b: 0, c: 0, d: 1, inverse: () => ({}) });
  let frameId = 0;
  let desktopMode = desktop;
  const layoutListeners = [];
  const desktopMedia = {get matches() {return desktopMode;}, addEventListener(_, callback) {layoutListeners.push(callback);}};
  class Point {
    constructor(x, y) { this.x = x; this.y = y; }
    matrixTransform() { return this; }
  }
  const context = vm.createContext({
    document, window, DOMPoint: Point,
    console: { error: (...items) => errors.push(items) },
    matchMedia: (query) => query.includes("min-width") ? desktopMedia : ({ matches: reduced, addEventListener() {} }),
    requestAnimationFrame: (callback) => { frames.set(++frameId, callback); return frameId; },
    cancelAnimationFrame: (id) => frames.delete(id),
  });
  const bridge = new vm.SyntheticModule(["connectPython", "calculateScene"], function () {
    this.setExport("connectPython", async () => ({}));
    this.setExport("calculateScene", (_, request) => JSON.parse(execFileSync("python3", ["-c", pythonCommand, pythonPath], { input: JSON.stringify(request), encoding: "utf8" })));
  }, { context });
  const plane = new vm.SourceTextModule(await readFile(new URL("src/ui/plane.js", root), "utf8"), { context });
  await plane.link(() => { throw new Error("Unexpected renderer import"); });
  const workspace = new vm.SourceTextModule(await readFile(new URL("src/ui/workspace.js", root), "utf8"), {context});
  await workspace.link(() => { throw new Error("Unexpected workspace import"); });
  const app = new vm.SourceTextModule(await readFile(new URL("src/app.js", root), "utf8"), { context });
  await app.link((specifier) => specifier === "./runtime.js" ? bridge : specifier === "./ui/workspace.js" ? workspace : plane);
  await app.evaluate();
  await new Promise(setImmediate);
  const node = (selector) => {
    const result = document.querySelector(selector);
    assert.ok(result, `Missing ${selector}`);
    return result;
  };
  const text = (selector) => node(selector).textContent;
  const input = (selector, value) => {
    node(selector).value = String(value);
    node(selector).dispatchEvent(new window.Event("input", { bubbles: true }));
  };
  const click = (selector) => node(selector).click();
  const mode = (name) => click(`.module[data-mode="${name}"]`);
  const advance = (time) => {
    const pending = [...frames.values()];
    frames.clear();
    pending.forEach((callback) => callback(time));
  };
  const event = (selector, type, properties) => {
    const value = new window.Event(type, { bubbles: true, cancelable: true });
    Object.assign(value, properties);
    node(selector).dispatchEvent(value);
  };
  assert.equal(text("#runtime-title"), "Python 已连接");
  assert.deepEqual(errors, []);
  return { node, text, input, click, mode, advance, event, frames, captured, errors, desktop(value) {desktopMode = value; layoutListeners.forEach((callback) => callback());} };
}

test("invalid matrix is retained and isolated from combination mode", async () => {
  const app = await laboratory();
  for (const [selector, value] of [["#a11", 2], ["#a12", 1], ["#a21", -1], ["#a22", 0], ["#vx", 3], ["#vy", -2]]) app.input(selector, value);
  assert.equal(app.text("#output-vector"), "(4, -3)");
  app.input("#a11", "");
  assert.equal(app.text("#output-vector"), "(4, -3)");
  assert.equal(app.node("#play").disabled, true);
  app.mode("combination");
  assert.equal(app.text("#combination-output"), "(3, 2)");
  assert.equal(app.node("#input-error").hidden, true);
  assert.equal(app.node("#matrix-card").hidden, true);
  app.mode("area");
  assert.equal(app.node("#input-error").hidden, false);
  assert.equal(app.text("#determinant"), "—");
  app.input("#a11", 2);
  assert.equal(app.text("#determinant"), "1");
  assert.equal(app.text("#matrix-rank"), "2");
});

test("coefficient edits and sliders update the combination and span", async () => {
  const app = await laboratory();
  app.mode("combination");
  app.input("#alpha", -2);
  app.input("#beta", 0.5);
  assert.equal(app.text("#combination-output"), "(-3.5, 1)");
  app.input("#alpha-range", -3);
  assert.equal(app.node("#alpha").value, "-3");
  assert.equal(app.text("#combination-output"), "(-5.5, 1)");
  app.input("#alpha", 0);
  app.input("#beta", 0);
  assert.equal(app.text("#combination-output"), "(0, 0)");
  assert.match(app.text("#span-summary"), /整个平面/);
  app.input("#wx", 4);
  app.input("#wy", 0);
  assert.match(app.text("#span-summary"), /一条直线/);
  app.input("#ux", 0);
  app.input("#wx", 0);
  assert.match(app.text("#span-summary"), /原点/);
  assert.equal(app.node("#playback").hidden, true);
});

test("area and rank follow presets and animation progress", async () => {
  const app = await laboratory();
  app.mode("area");
  app.click('[data-preset="reflection"]');
  assert.equal(app.text("#determinant"), "-1");
  assert.equal(app.text("#geometric-area"), "1");
  assert.equal(app.node("#plane").querySelectorAll("polygon").length, 2);
  app.input("#progress", 0.5);
  assert.equal(app.text("#matrix-rank"), "1");
  assert.equal(app.text("#invertibility"), "不可逆");
  assert.equal(app.text("#analysis-tag"), "B(t)");
  app.click('[data-preset="zero"]');
  assert.equal(app.text("#matrix-rank"), "0");
  app.click('[data-preset="identity"]');
  app.input("#a22", "1e-14");
  assert.equal(app.text("#matrix-rank"), "2");
  assert.equal(app.node("#conditioning-note").hidden, false);
});

test("eigen direction buttons handle reversal, collapse, all and no real directions", async () => {
  const app = await laboratory();
  app.mode("eigen");
  assert.match(app.text("#eigen-summary"), /任意非零/);
  app.click('[data-preset="reflection"]');
  const negative = [...app.node("#eigen-pairs").querySelectorAll(".eigen-pair")].find((item) => item.querySelector("strong").textContent.includes("-1"));
  negative.querySelector("button").click();
  assert.equal(app.text("#source-vector"), "(2, 0)");
  assert.equal(app.text("#output-vector"), "(-2, 0)");
  assert.match(app.text("#eigen-selected"), /反向/);
  app.click('[data-preset="projection"]');
  const zero = [...app.node("#eigen-pairs").querySelectorAll(".eigen-pair")].find((item) => item.querySelector("strong").textContent.includes("≈ 0"));
  zero.querySelector("button").click();
  assert.equal(app.text("#output-vector"), "(0, 0)");
  assert.match(app.text("#eigen-selected"), /压到零/);
  app.click('[data-preset="rotation"]');
  assert.match(app.text("#eigen-summary"), /没有实特征值/);
  assert.equal(app.node("#eigen-pairs").childElementCount, 0);
  for (const [selector, value] of [["#a11", 2], ["#a12", 1], ["#a21", 0], ["#a22", 2]]) app.input(selector, value);
  assert.equal(app.node("#eigen-pairs").childElementCount, 1);
  assert.match(app.text("#eigen-pairs strong"), /重根/);
  app.input("#vx", 0);
  app.input("#vy", 0);
  assert.match(app.text("#eigen-selected"), /零向量不能/);
});

test("shear eigenline remains above the horizontal axis after direction selection and playback", async () => {
  const app = await laboratory();
  app.mode("eigen");
  app.click('[data-preset="shear"]');
  app.click('#eigen-pairs [data-direction]');
  assert.equal(app.text("#source-vector"), "(2, 0)");
  assert.equal(app.text("#output-vector"), "(2, 0)");
  const checkLine = () => {
    const drawing = app.node('[data-layer="drawing"]');
    const overlay = app.node("#eigen-overlay");
    const axis = app.node('[data-axis="x"]');
    const children = [...drawing.children];
    assert.ok(children.indexOf(overlay) > children.indexOf(axis));
    const lines = overlay.querySelectorAll("[data-eigen-direction]");
    assert.equal(lines.length, 1);
    assert.equal(lines[0].getAttribute("y1"), "260");
    assert.equal(lines[0].getAttribute("y2"), "260");
    assert.equal(lines[0].getAttribute("vector-effect"), "non-scaling-stroke");
    assert.equal(lines[0].getAttribute("opacity"), "1");
    assert.match(overlay.textContent, /特征直线（横轴）/);
  };
  checkLine();
  app.click("#play");
  app.advance(16);
  app.advance(616);
  assert.equal(app.text("#progress-value"), "25%");
  checkLine();
});

test("oblique presets show two slanted eigenlines and direction buttons align the source", async () => {
  const app = await laboratory();
  app.mode("eigen");
  for (const preset of ["oblique_scale", "oblique_reflection", "oblique_axes"]) {
    app.click(`[data-preset="${preset}"]`);
    const lines = [...app.node("#eigen-overlay").querySelectorAll("[data-eigen-direction]")];
    assert.equal(lines.length, 2);
    for (const line of lines) {
      assert.notEqual(line.getAttribute("x1"), line.getAttribute("x2"));
      assert.notEqual(line.getAttribute("y1"), line.getAttribute("y2"));
    }
    const count = app.node("#eigen-pairs").querySelectorAll("[data-direction]").length;
    for (let index = 0; index < count; index++) {
      const button = app.node("#eigen-pairs").querySelectorAll("[data-direction]")[index];
      const [x, y] = JSON.parse(button.dataset.direction);
      assert.ok(Math.abs(x) > 0.1 && Math.abs(y) > 0.1);
      button.click();
      assert.ok(Math.abs(Number(app.node("#vx").value)) > 0.1);
      assert.ok(Math.abs(Number(app.node("#vy").value)) > 0.1);
      assert.ok(Math.abs(Number(app.node("#vy").value) / Number(app.node("#vx").value) - y / x) < 1e-6);
      assert.match(app.text("#eigen-selected"), /接近特征方向/);
      assert.equal(app.node("#view-warning").hidden, true);
    }
  }
});

test("fit, reset, keyboard and drag scheduling preserve source coordinates", async () => {
  const app = await laboratory();
  app.input("#vx", 100);
  app.input("#vy", -50);
  app.click("#fit");
  assert.match(app.text("#canvas-caption"), /间隔 10/);
  assert.equal(app.node("#view-warning").hidden, true);
  app.click("#reset");
  app.mode("combination");
  app.event("#u-handle", "keydown", { key: "ArrowUp", shiftKey: true });
  assert.equal(app.node("#uy").value, "1");
  app.event("#u-handle", "pointerdown", { pointerId: 1, pointerType: "mouse", button: 0, clientX: 484, clientY: 198 });
  app.event("#plane", "pointerup", { pointerId: 1, clientX: 485, clientY: 198 });
  assert.equal(app.node("#ux").value, "2");
  app.event("#u-handle", "pointerdown", { pointerId: 2, pointerType: "touch", clientX: 484, clientY: 198 });
  app.event("#plane", "pointermove", { pointerId: 2, clientX: 546, clientY: 136 });
  app.advance(16);
  app.event("#plane", "pointerup", { pointerId: 2, clientX: 546, clientY: 136 });
  assert.equal(app.node("#ux").value, "3");
  assert.equal(app.node("#uy").value, "2");
  assert.equal(app.captured.size, 0);
  app.event("#u-handle", "pointerdown", { pointerId: 3, pointerType: "touch", clientX: 546, clientY: 136 });
  app.event("#plane", "pointermove", { pointerId: 3, clientX: 608, clientY: 74 });
  app.event("#plane", "pointercancel", { pointerId: 3 });
  app.advance(32);
  assert.equal(app.node("#ux").value, "3");
  assert.equal(app.captured.size, 0);
});

test("playback pauses, resumes and honors simulated reduced motion", async () => {
  const app = await laboratory();
  app.click('[data-preset="scale"]');
  app.click("#play");
  app.advance(16);
  app.advance(616);
  assert.equal(app.text("#progress-value"), "25%");
  app.click("#play");
  const paused = app.text("#output-vector");
  app.advance(1616);
  assert.equal(app.text("#output-vector"), paused);
  app.click("#play");
  app.advance(2000);
  app.advance(5000);
  assert.equal(app.text("#output-vector"), "(3, 0.75)");
  const reduced = await laboratory({ reduced: true });
  reduced.click('[data-preset="scale"]');
  reduced.click("#rewind");
  reduced.click("#play");
  assert.equal(reduced.text("#output-vector"), "(3, 0.75)");
  assert.equal(reduced.frames.size, 0);
  assert.match(reduced.text("#motion-note"), /减少动态效果/);
});

test("composition example, order switching and midpoint use the actual two-step path", async () => {
  const app = await laboratory();
  app.mode("compose");
  app.click("#composition-example");
  assert.equal(app.text("#composition-product-label"), "总矩阵 C = AB");
  assert.equal(app.text("#composition-final"), "(-1, 3)");
  assert.equal(app.text("#composition-other"), "(1, 2)");
  assert.equal(app.node("#a11").value, "0");
  assert.equal(app.node("#a12").value, "-1");
  app.input("#progress", 0.5);
  assert.equal(app.text("#output-vector"), "(3, 1)");
  assert.match(app.text("#process-stage"), /第一步完成：Bv/);
  app.input("#progress", 0.75);
  assert.equal(app.text("#output-vector"), "(1, 2)");
  app.click('[data-order="BA"]');
  assert.equal(app.text("#composition-product-label"), "总矩阵 C = BA");
  assert.equal(app.text("#output-vector"), "(1, 2)");
  app.input("#progress", 0.5);
  assert.equal(app.text("#output-vector"), "(-1, 2)");
  app.click('[data-preset="scale"]');
  assert.equal(app.node("#a11").value, "1.5");
  assert.equal(app.node("#a12").value, "0");
  assert.equal(app.node("#a22").value, "0.75");
  assert.equal(app.node("#composition-card").hidden, false);
});

test("invalid B is isolated outside composition and corrected without resetting A", async () => {
  const app = await laboratory();
  app.mode("compose");
  app.click("#composition-example");
  app.input("#b11", "");
  assert.equal(app.node("#play").disabled, true);
  assert.match(app.text("#input-error"), /矩阵 B 第 1 行第 1 列/);
  app.mode("inverse");
  assert.equal(app.node("#input-error").hidden, true);
  assert.equal(app.node("#play").disabled, false);
  assert.equal(app.node("#a12").value, "-1");
  app.mode("compose");
  assert.equal(app.node("#input-error").hidden, false);
  app.input("#b11", 1);
  assert.equal(app.node("#input-error").hidden, true);
  assert.equal(app.text("#composition-final"), "(-1, 3)");
  app.mode("eigen");
  assert.equal(app.node("#composition-card").hidden, true);
  assert.match(app.text("#eigen-summary"), /没有实特征值/);
});

test("inverse example restores the vector and singular presets disable restoration", async () => {
  const app = await laboratory();
  app.mode("inverse");
  app.click("#inverse-example");
  assert.equal(app.text("#inverse-forward"), "(3, 1)");
  assert.equal(app.text("#inverse-restored"), "(2, 1)");
  assert.equal(app.text("#inverse-error"), "0");
  assert.equal(app.node("#a12").value, "1");
  app.click("#show-forward");
  assert.equal(app.text("#progress-value"), "50%");
  assert.equal(app.text("#output-vector"), "(3, 1)");
  app.click("#show-restored");
  assert.equal(app.text("#output-vector"), "(2, 1)");
  app.click('[data-preset="projection"]');
  assert.match(app.text("#inverse-status"), /不可逆/);
  assert.equal(app.text("#inverse-restored"), "无法唯一恢复");
  assert.equal(app.node("#play").disabled, true);
  assert.equal(app.node("#show-restored").disabled, true);
  assert.equal(app.text("#output-vector"), "(2, 0)");
  app.click("#inverse-example");
  assert.equal(app.node("#play").disabled, false);
  assert.equal(app.text("#inverse-restored"), "(2, 1)");
  app.input("#a11", "1e-320");
  app.input("#a12", 0);
  assert.match(app.text("#inverse-status"), /数学上可逆/);
  assert.equal(app.text("#inverse-restored"), "当前精度无法恢复");
});

test("process playback separates the two stages and reduced motion reaches the actual final result", async () => {
  const app = await laboratory();
  app.mode("inverse");
  app.click("#inverse-example");
  app.click("#play");
  app.advance(16);
  app.advance(2016);
  assert.equal(app.text("#output-vector"), "(3, 1)");
  assert.equal(app.text("#progress-value"), "50%");
  app.advance(4016);
  assert.equal(app.text("#output-vector"), "(2, 1)");
  app.event("#vector-handle", "keydown", {key: "ArrowUp", shiftKey: true});
  assert.equal(app.text("#inverse-forward"), "(4, 2)");
  assert.equal(app.text("#inverse-restored"), "(2, 2)");
  const reduced = await laboratory({ reduced: true });
  reduced.mode("compose");
  reduced.click("#composition-example");
  reduced.click("#rewind");
  reduced.click("#play");
  assert.equal(reduced.text("#output-vector"), "(-1, 3)");
  assert.equal(reduced.frames.size, 0);
});

test("basis handles change coordinates while preserving the geometric vector", async () => {
  const app = await laboratory();
  app.mode("basis");
  const x = app.node("#vector-handle").getAttribute("cx");
  const y = app.node("#vector-handle").getAttribute("cy");
  app.click('[data-basis-preset="oblique"]');
  assert.equal(app.text("#basis-standard-vector"), "(2, 1)");
  assert.equal(app.text("#basis-coordinate-value"), "(1.5, 0.5)");
  assert.equal(app.node("#vector-handle").getAttribute("cx"), x);
  assert.equal(app.node("#vector-handle").getAttribute("cy"), y);
  app.click('[data-basis-preset="standard"]');
  app.event("#p-handle", "keydown", { key: "ArrowRight", shiftKey: true });
  assert.equal(app.node("#px").value, "2");
  assert.equal(app.text("#basis-coordinate-value"), "(1, 1)");
  assert.equal(app.text("#basis-standard-vector"), "(2, 1)");
  app.event("#p-handle", "pointerdown", {pointerId: 5, pointerType: "mouse", button: 0, clientX: 484, clientY: 260});
  app.event("#plane", "pointermove", {pointerId: 5, clientX: 546, clientY: 260});
  app.advance(16);
  app.event("#plane", "pointerup", {pointerId: 5, clientX: 546, clientY: 260});
  assert.equal(app.node("#px").value, "3");
  assert.equal(app.text("#basis-standard-vector"), "(2, 1)");
  assert.equal(app.text("#basis-coordinate-value"), "(0.66667, 1)");
  assert.equal(app.node("#playback").hidden, true);
  assert.equal(app.text("#grid-label"), "新基网格");
});

test("new coordinate edits move v and incomplete coordinates remain editable", async () => {
  const app = await laboratory();
  app.mode("basis");
  app.click('[data-basis-preset="oblique"]');
  app.input("#c1", 2);
  app.input("#c2", -1);
  assert.equal(app.text("#basis-standard-vector"), "(1, 3)");
  assert.equal(app.node("#vx").value, "1");
  assert.equal(app.node("#vy").value, "3");
  app.input("#c1", "-");
  assert.equal(app.node("#c1").value, "-");
  assert.equal(app.node("#c1").disabled, false);
  assert.equal(app.text("#basis-standard-vector"), "(1, 3)");
  assert.equal(app.node("#input-error").hidden, false);
  app.input("#c1", 3);
  assert.equal(app.text("#basis-standard-vector"), "(2, 4)");
  assert.equal(app.node("#input-error").hidden, true);
  app.input("#vx", 4);
  assert.equal(app.text("#basis-coordinate-value"), "(4, 0)");
  assert.equal(app.node("#c1").value, "4");
  assert.equal(app.node("#c2").value, "0");
});

test("dependent basis disables coordinate entry but keeps geometry adjustable", async () => {
  const app = await laboratory();
  app.mode("basis");
  app.input("#qx", 2);
  app.input("#qy", 0);
  assert.equal(app.node("#input-error").hidden, true);
  assert.equal(app.node("#c1").disabled, true);
  assert.equal(app.node("#p-handle").getAttribute("aria-disabled"), "false");
  assert.equal(app.text("#basis-coordinate-value"), "不存在该坐标");
  assert.match(app.text("#basis-status"), /无法表示/);
  app.input("#vy", 0);
  assert.equal(app.text("#basis-coordinate-value"), "坐标不唯一");
  app.input("#qy", 1);
  assert.equal(app.node("#c1").disabled, false);
  assert.equal(app.text("#basis-coordinate-value"), "(2, 0)");
  app.click('[data-basis-preset="standard"]');
  app.input("#px", "1e-320");
  assert.equal(app.text("#basis-coordinate-value"), "当前精度无法换算");
  assert.match(app.text("#basis-status"), /数学上可以作为基/);
});

test("diagonalization example compares equivalent maps and optional Av rendering", async () => {
  const app = await laboratory();
  app.mode("basis");
  app.click("#basis-diagonal-example");
  assert.equal(app.text("#basis-representation"), "2001");
  assert.equal(app.text("#basis-map-vector"), "(3.5, 2.5)");
  assert.equal(app.text("#basis-map-coordinates"), "(3, 0.5)");
  assert.equal(app.node("#a11").value, "1.5");
  assert.equal(app.node("#px").value, "1");
  assert.equal(app.node("#py").value, "1");
  assert.equal(app.node("#basis-show-map").checked, true);
  assert.ok(app.node("#plane").querySelector("[data-basis-map-output]"));
  app.node("#basis-show-map").checked = false;
  app.event("#basis-show-map", "change", {});
  assert.equal(app.node("#plane").querySelector("[data-basis-map-output]"), null);
  app.input("#a11", "");
  assert.equal(app.node("#input-error").hidden, true);
  assert.equal(app.node("#c1").disabled, false);
  assert.equal(app.text("#basis-coordinate-value"), "(1.5, 0.5)");
  assert.match(app.text("#basis-map-status"), /请填写/);
  app.click('[data-preset="zero"]');
  assert.equal(app.text("#basis-representation"), "0000");
  assert.equal(app.node("#py").value, "1");
  assert.equal(app.text("#basis-coordinate-value"), "(1.5, 0.5)");
});

test("basis drafts remain isolated from other experiments and reset restores a standard basis", async () => {
  const app = await laboratory();
  app.mode("basis");
  app.input("#px", "");
  assert.equal(app.node("#input-error").hidden, false);
  app.mode("area");
  assert.equal(app.node("#input-error").hidden, true);
  assert.equal(app.node("#basis-card").hidden, true);
  assert.equal(app.text("#grid-label"), "变换网格");
  app.mode("basis");
  assert.equal(app.node("#input-error").hidden, false);
  app.click("#reset");
  assert.equal(app.node("#input-error").hidden, true);
  assert.equal(app.node("#px").value, "1");
  assert.equal(app.node("#qy").value, "1");
  assert.equal(app.text("#basis-coordinate-value"), "(2, 1)");
});

test("integer snapping applies to manually dragged endpoints in every editable vector family", async () => {
  const cases = [
    ["transform", "v", [484, 198], ["#vx", "#vy"]],
    ["combination", "u", [484, 260], ["#ux", "#uy"]],
    ["combination", "w", [422, 136], ["#wx", "#wy"]],
    ["basis", "p", [422, 260], ["#px", "#py"]],
    ["basis", "q", [360, 198], ["#qx", "#qy"]],
  ];
  for (const [mode, key, start, fields] of cases) {
    const app = await laboratory();
    app.mode(mode);
    const handle = key === "v" ? "#vector-handle" : `#${key}-handle`;
    app.event(handle, "pointerdown", {pointerId: 8, pointerType: "mouse", button: 0, clientX: start[0], clientY: start[1]});
    app.event("#plane", "pointermove", {pointerId: 8, clientX: 548, clientY: 138});
    app.advance(16);
    assert.equal(app.node(fields[0]).value, "3");
    assert.equal(app.node(fields[1]).value, "2");
    assert.equal(app.node(handle).getAttribute("data-snapped"), "true");
    assert.match(app.text("#snap-status"), /整点 \(3, 2\)/);
    app.event("#plane", "pointerup", {pointerId: 8, clientX: 548, clientY: 138});
    assert.equal(app.node(fields[0]).value, "3");
    assert.equal(app.node(fields[1]).value, "2");
    assert.equal(app.node("#snap-status").hidden, true);
    assert.equal(app.node(handle).hasAttribute("data-snapped"), false);
  }
});

test("touch dragging snaps to axes and releases when the pointer moves away", async () => {
  const app = await laboratory();
  app.event("#vector-handle", "pointerdown", {pointerId: 9, pointerType: "touch", clientX: 484, clientY: 198});
  app.event("#plane", "pointermove", {pointerId: 9, clientX: 502, clientY: 257});
  app.advance(16);
  assert.equal(app.node("#vy").value, "0");
  assert.ok(Math.abs(Number(app.node("#vx").value) - 142 / 62) < 1e-7);
  assert.match(app.text("#snap-status"), /横轴/);
  app.event("#plane", "pointermove", {pointerId: 9, clientX: 502, clientY: 240});
  app.advance(32);
  assert.ok(Number(app.node("#vy").value) > 0.3);
  assert.equal(app.node("#snap-status").hidden, true);
  app.event("#plane", "pointercancel", {pointerId: 9});
  app.click("#reset");
  app.event("#vector-handle", "pointerdown", {pointerId: 10, pointerType: "touch", clientX: 484, clientY: 198});
  app.event("#plane", "pointermove", {pointerId: 10, clientX: 363, clientY: 119});
  app.advance(48);
  assert.equal(app.node("#vx").value, "0");
  assert.ok(Math.abs(Number(app.node("#vy").value) - 141 / 62) < 1e-7);
  assert.match(app.text("#snap-status"), /纵轴/);
});

test("typed values, clicks, keyboard edits and animation results never trigger drag snapping", async () => {
  const app = await laboratory();
  app.input("#vx", "2.04");
  app.input("#vy", "0.03");
  assert.equal(app.node("#vx").value, "2.04");
  assert.equal(app.node("#vy").value, "0.03");
  app.event("#vector-handle", "pointerdown", {pointerId: 11, pointerType: "mouse", button: 0, clientX: 486.48, clientY: 258.14});
  app.event("#plane", "pointerup", {pointerId: 11, clientX: 486.48, clientY: 258.14});
  assert.equal(app.node("#vx").value, "2.04");
  assert.equal(app.node("#vy").value, "0.03");
  app.event("#vector-handle", "keydown", {key: "ArrowRight", shiftKey: false});
  assert.equal(app.node("#vx").value, "2.14");
  assert.equal(app.node("#vy").value, "0.03");
  assert.equal(app.node("#snap-status").hidden, true);
  app.click("#reset");
  app.input("#a22", "0.01");
  app.input("#vy", "3");
  assert.equal(app.text("#output-vector"), "(2, 0.03)");
  app.mode("basis");
  app.input("#px", "1.04");
  app.input("#py", "0.03");
  assert.equal(app.node("#px").value, "1.04");
  assert.equal(app.node("#py").value, "0.03");
  app.input("#c2", "0.03");
  assert.equal(app.node("#c2").value, "0.03");
  assert.equal(app.node("#snap-status").hidden, true);
});

test("system elimination navigates row operations and preserves the solution marker", async () => {
  const app = await laboratory();
  app.mode("system");
  assert.equal(app.node("#matrix-card").hidden, true);
  assert.equal(app.node("#playback").hidden, true);
  assert.equal(app.node("#system-card").hidden, false);
  assert.match(app.text("#system-solution"), /2, 1/);
  assert.equal(app.node("#system-prev").disabled, true);
  assert.equal(app.node("#plane").querySelectorAll('[data-equation][data-original="false"]').length, 2);
  while (!app.node("#system-next").disabled) app.click("#system-next");
  assert.match(app.text("#system-equations"), /\(1\)x \+ \(0\)y = 2/);
  assert.match(app.text("#system-equations"), /\(0\)x \+ \(1\)y = 1/);
  assert.equal(app.node("[data-system-solution]").getAttribute("cx"), "484");
  assert.equal(app.node("[data-system-solution]").getAttribute("cy"), "198");
  assert.equal(app.node("#vector-handle").style.display, "none");
  app.click("#system-prev");
  assert.equal(app.node("#system-next").disabled, false);
  app.click('[data-system-example="swap"]');
  app.click("#system-next");
  assert.match(app.text("#system-operation"), /↔/);
});

test("system examples distinguish parallel, coincident, contradictory and empty constraints", async () => {
  const app = await laboratory();
  app.mode("system");
  app.click('[data-system-example="none"]');
  assert.equal(app.text("#system-solution"), "无解");
  assert.equal(app.node("#plane").querySelectorAll("[data-system-solution]").length, 0);
  while (!app.node("#system-next").disabled) app.click("#system-next");
  assert.match(app.text("#system-equations"), /\(0\)x \+ \(0\)y =/);
  app.click('[data-system-example="infinite"]');
  assert.match(app.text("#system-solution"), /t ∈ ℝ/);
  for (let i = 0; i < 6; i++) app.input(`#s${i}`, 0);
  assert.equal(app.text("#system-solution"), "(x, y) 任意");
  assert.equal(app.node("#plane").querySelectorAll("[data-equation]").length, 0);
  assert.equal(app.node("#system-next").disabled, true);
  app.input("#s2", 1);
  assert.equal(app.text("#system-solution"), "无解");
});

test("system drafts and invalid input stay isolated from vector and matrix experiments", async () => {
  const app = await laboratory();
  app.input("#a11", "");
  app.mode("system");
  assert.equal(app.node("#input-error").hidden, true);
  app.input("#s0", "");
  assert.equal(app.node("#input-error").hidden, false);
  assert.equal(app.node("#system-next").disabled, true);
  assert.match(app.text("#system-solution"), /2, 1/);
  app.mode("combination");
  assert.equal(app.node("#input-error").hidden, true);
  app.mode("system");
  assert.equal(app.node("#s0").value, "");
  assert.equal(app.node("#input-error").hidden, false);
  app.input("#s0", 1);
  assert.equal(app.node("#input-error").hidden, true);
  app.click("#reset");
  assert.match(app.text("#system-solution"), /2, 1/);
  app.mode("transform");
  assert.equal(app.node("#system-card").hidden, true);
  assert.equal(app.text("#output-vector"), "(2, 1)");
});


test("system fitting brings a distant solution into view without changing inputs", async () => {
  const app = await laboratory();
  app.mode("system");
  for (const [i, value] of [1, 0, 100, 0, 1, -50].entries()) app.input(`#s${i}`, value);
  assert.equal(app.node("#plane").querySelectorAll("[data-system-solution]").length, 0);
  app.click("#fit-system");
  const marker = app.node("[data-system-solution]");
  assert.ok(Number(marker.getAttribute("cx")) < 700);
  assert.ok(Number(marker.getAttribute("cy")) < 500);
  assert.equal(app.node("#s2").value, "100");
  assert.equal(app.node("#s5").value, "-50");
  assert.match(app.text("#system-solution"), /100, -50/);
});

test("projection has independent input, visible residual and recoverable zero direction", async () => {
  const app = await laboratory();
  app.input("#a11", "");
  app.mode("projection");
  assert.equal(app.node("#input-error").hidden, true);
  assert.equal(app.node("#matrix-card").hidden, true);
  assert.equal(app.node("#projection-card").hidden, false);
  assert.equal(app.text("#projection-vector"), "(2, 1)");
  assert.equal(app.text("#projection-residual"), "(-1, 2)");
  assert.equal(app.text("#projection-dot"), "0");
  assert.ok(app.node("[data-right-angle]"));
  assert.equal(app.node("#vector-handle").style.display, "none");
  app.input("#dx", "0");
  app.input("#dy", "0");
  assert.equal(app.node("#input-error").hidden, true);
  assert.match(app.text("#projection-status"), /不能为零/);
  assert.equal(app.text("#projection-vector"), "—");
  app.event("#d-handle", "keydown", {key: "ArrowRight", shiftKey: true});
  assert.equal(app.node("#dx").value, "1");
  assert.equal(app.text("#projection-vector"), "(1, 0)");
  app.input("#jvx", "2.04");
  app.input("#jvy", "0.03");
  assert.equal(app.node("#jvy").value, "0.03");
  assert.equal(app.text("#projection-residual"), "(0, 0.03)");
  app.input("#dx", "");
  assert.equal(app.node("#input-error").hidden, false);
  assert.equal(app.node("#fit-projection").disabled, true);
  app.click('[data-projection-example="perpendicular"]');
  assert.equal(app.text("#projection-vector"), "(0, 0)");
  assert.equal(app.node("#input-error").hidden, true);
});

test("projection dragging preserves handle identity and uses drag-only snapping", async () => {
  const app = await laboratory();
  app.mode("projection");
  const handle = app.node("#z-handle");
  app.event("#z-handle", "pointerdown", {pointerId: 21, pointerType: "mouse", button: 0, clientX: 422, clientY: 74});
  app.event("#plane", "pointermove", {pointerId: 21, clientX: 486, clientY: 137});
  app.advance(16);
  app.event("#plane", "pointerup", {pointerId: 21, clientX: 486, clientY: 137});
  assert.equal(app.node("#jvx").value, "2");
  assert.equal(app.node("#jvy").value, "2");
  assert.equal(app.node("#z-handle"), handle);
  app.event("#d-handle", "pointerdown", {pointerId: 22, pointerType: "touch", clientX: 422, clientY: 229});
  app.event("#plane", "pointermove", {pointerId: 22, clientX: 424, clientY: 197});
  app.advance(32);
  app.event("#plane", "pointerup", {pointerId: 22, clientX: 424, clientY: 197});
  assert.equal(app.node("#dx").value, "1");
  assert.equal(app.node("#dy").value, "1");
  assert.equal(app.text("#projection-vector"), "(2, 2)");
});

test("least squares shows fit and vertical residuals and updates data without replacing focused controls", async () => {
  const app = await laboratory();
  app.mode("least_squares");
  assert.match(app.text("#fit-formula"), /1.2.*1.4/);
  assert.equal(app.text("#fit-sse"), "0.8");
  assert.equal(app.text("#fit-normal"), "(0, 0)");
  assert.equal(app.node("#plane").querySelectorAll("[data-fit-residual]").length, 5);
  const residual = app.node('[data-fit-residual="2"]');
  assert.equal(residual.getAttribute("x1"), residual.getAttribute("x2"));
  const input = app.node('[data-sample="0"][data-axis="0"]');
  const handle = app.node("#sample-0-handle");
  app.input('[data-sample="0"][data-axis="0"]', "-2.04");
  assert.equal(app.node('[data-sample="0"][data-axis="0"]'), input);
  assert.equal(input.value, "-2.04");
  assert.equal(app.node("#sample-0-handle"), handle);
  app.click('[data-fit-example="exact"]');
  assert.equal(app.text("#fit-sse"), "0");
  assert.equal(app.text("#fit-r2"), "1");
  app.event("#sample-2-handle", "keydown", {key: "ArrowUp", shiftKey: true});
  assert.equal(app.node('[data-sample="2"][data-axis="1"]').value, "2");
  assert.notEqual(app.text("#fit-sse"), "0");
});

test("least squares data editing, point limits, degeneracy and drafts remain isolated", async () => {
  const app = await laboratory();
  app.mode("least_squares");
  app.input('[data-sample="0"][data-axis="0"]', "");
  assert.equal(app.node("#input-error").hidden, false);
  app.mode("projection");
  assert.equal(app.node("#input-error").hidden, true);
  app.mode("least_squares");
  assert.equal(app.node("#input-error").hidden, false);
  app.click('[data-remove-sample="0"]');
  assert.equal(app.node("#input-error").hidden, true);
  while (!app.node("#add-sample").disabled) app.click("#add-sample");
  assert.equal(app.node("#fit-samples").querySelectorAll(".sample-row").length, 12);
  while (!app.node('[data-remove-sample="0"]').disabled) app.click('[data-remove-sample="0"]');
  assert.equal(app.node("#fit-samples").querySelectorAll(".sample-row").length, 2);
  app.input('[data-sample="0"][data-axis="0"]', "2");
  app.input('[data-sample="1"][data-axis="0"]', "2");
  app.input('[data-sample="0"][data-axis="1"]', "1");
  app.input('[data-sample="1"][data-axis="1"]', "3");
  assert.equal(app.text("#fit-rank"), "1");
  assert.match(app.text("#fit-status"), /不能唯一确定/);
  assert.equal(app.text("#fit-sse"), "2");
  app.click("#reset");
  assert.equal(app.text("#fit-sse"), "0.8");
  app.mode("transform");
  assert.equal(app.text("#output-vector"), "(2, 1)");
});

test("least squares pointer dragging snaps samples and fitting preserves their coordinates", async () => {
  const app = await laboratory();
  app.mode("least_squares");
  app.event("#sample-2-handle", "pointerdown", {pointerId: 25, pointerType: "touch", clientX: 360, clientY: 136});
  app.event("#plane", "pointermove", {pointerId: 25, clientX: 424, clientY: 75});
  app.advance(16);
  app.event("#plane", "pointerup", {pointerId: 25, clientX: 424, clientY: 75});
  assert.equal(app.node('[data-sample="2"][data-axis="0"]').value, "1");
  assert.equal(app.node('[data-sample="2"][data-axis="1"]').value, "3");
  app.input('[data-sample="2"][data-axis="0"]', "100");
  app.input('[data-sample="2"][data-axis="1"]', "50");
  app.click("#fit-data");
  assert.equal(app.node('[data-sample="2"][data-axis="0"]').value, "100");
  assert.ok(Number(app.node("#sample-2-handle").getAttribute("cx")) < 700);
});

test("desktop headings and key readouts follow the active experiment and retained results", async () => {
  const app = await laboratory();
  assert.equal(app.text("#workspace-title"), "二维线性变换");
  assert.equal(app.text("#readout-value-2"), "(2, 1)");
  app.input("#a11", "");
  assert.equal(app.text("#canvas-state"), "保留有效结果");
  assert.equal(app.text("#readout-value-2"), "(2, 1)");
  app.node(".controls").scrollTop = 170;
  app.mode("projection");
  assert.equal(app.node(".controls").scrollTop, 0);
  assert.equal(app.text("#workspace-title"), "正交投影");
  assert.equal(app.text("#canvas-state"), "实时联动");
  assert.equal(app.text("#readout-value-1"), "(2, 1)");
  assert.equal(app.text("#readout-value-2"), "(-1, 2)");
  app.mode("least_squares");
  assert.equal(app.text("#readout-value-1"), "1.2");
  assert.equal(app.text("#readout-value-3"), "0.8");
  app.click('[data-fit-example="exact"]');
  assert.equal(app.text("#readout-value-3"), "0");
  app.mode("system");
  assert.equal(app.text("#readout-value-1"), "(2, 1)");
  assert.equal(app.text("#readout-value-3"), "1 / 4");
  app.click("#system-next");
  assert.equal(app.text("#readout-value-3"), "2 / 4");
  app.click("#reset");
  app.mode("inverse");
  app.click('[data-preset="projection"]');
  assert.equal(app.text("#readout-value-2"), "无法恢复");
});

test("editor panels keep presets, parameters and process controls connected", async () => {
  const app = await laboratory({desktop: true});
  assert.equal(app.node("#presets").closest("#example-content").id, "example-content");
  assert.equal(app.node("#playback").parentElement.id, "dock-transport");
  assert.equal(app.node("#transform-result").parentElement.id, "dock-results");
  assert.equal(app.node(".canvas-readout").parentElement.id, "dock-summary");
  app.click('[data-library-tab="examples"]');
  assert.equal(app.node("#example-library").hidden, false);
  app.click('[data-preset="scale"]');
  assert.equal(app.text("#output-vector"), "(3, 0.75)");
  app.mode("compose");
  app.click("#composition-example");
  assert.equal(app.node("#composition-result").parentElement.id, "dock-results");
  assert.equal(app.node("#matrix-b-values").closest(".controls").getAttribute("aria-label"), "示例与计算结果");
  assert.equal(app.text("#composition-final"), "(-1, 3)");
  app.click('[data-dock-tab="explanation"]');
  assert.equal(app.node("#dock-main").hidden, true);
  assert.equal(app.node("#observation").parentElement.id, "dock-explanation");
  app.mode("system");
  assert.equal(app.node("#dock-main").hidden, false);
  assert.equal(app.node("#dock-transport").hidden, true);
  app.click("#system-next");
  assert.equal(app.text("#system-step-count"), "2 / 4");
  assert.match(app.text("#system-operation"), /R2/);
  app.mode("projection");
  assert.equal(app.text("#example-count"), "3");
  app.click('[data-projection-example="horizontal"]');
  assert.equal(app.text("#projection-vector"), "(2, 0)");
  assert.equal(app.node("#projection-result").parentElement.id, "dock-results");
});

test("switching editor and narrow layouts preserves live controls, drafts and cancels captured drags", async () => {
  const app = await laboratory({desktop: true});
  app.mode("projection");
  const input = app.node("#jvy");
  const handle = app.node("#z-handle");
  app.input("#jvy", "-");
  app.desktop(false);
  assert.equal(app.node("#process-dock").hidden, true);
  assert.equal(app.node("#projection-presets").closest("#projection-card").id, "projection-card");
  assert.equal(app.node("#projection-result").parentElement.getAttribute("aria-label"), "示例与计算结果");
  assert.equal(app.node("#jvy"), input);
  assert.equal(input.value, "-");
  app.desktop(true);
  assert.equal(app.node("#input-error").hidden, false);
  assert.equal(app.node("#jvy"), input);
  assert.equal(app.node("#z-handle"), handle);
  app.input("#jvy", "3");
  app.event("#z-handle", "pointerdown", {pointerId: 31, pointerType: "mouse", button: 0, clientX: 422, clientY: 74});
  assert.equal(app.captured.size, 1);
  app.event("#plane", "pointermove", {pointerId: 31, clientX: 484, clientY: 136});
  app.desktop(false);
  assert.equal(app.captured.size, 0);
  assert.equal(app.node("#jvy").value, "3");
  app.advance(16);
  assert.equal(app.node("#jvy").value, "3");
  app.desktop(true);
  app.click('[data-projection-example="perpendicular"]');
  assert.equal(app.text("#projection-vector"), "(0, 0)");
  for (const id of ["jvx", "jvy", "dx", "dy", "plane", "presets", "playback", "observation"]) assert.equal(app.node("body").querySelectorAll(`#${id}`).length, 1);
});
