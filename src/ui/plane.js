const namespace = "http://www.w3.org/2000/svg";

export function formatNumber(value) {
  return Number(value.toPrecision(5)).toString();
}

export function gridStep(scale) {
  return 10 ** Math.floor(Math.log10(62 / scale));
}

function element(name, attributes = {}, text) {
  const node = document.createElementNS(namespace, name);
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
  if (text !== undefined) node.textContent = text;
  return node;
}

export function clientToVector(svg, clientX, clientY, scale) {
  const matrix = svg.getScreenCTM();
  if (!matrix) return null;
  const point = new DOMPoint(clientX, clientY).matrixTransform(matrix.inverse());
  return [(Math.max(22, Math.min(698, point.x)) - 360) / scale, (260 - Math.max(22, Math.min(498, point.y))) / scale];
}

export function snapDraggedVector(svg, vector, scale, previous = null) {
  const matrix = svg.getScreenCTM();
  if (!matrix) return { vector, snap: null };
  const distance = (target) => {
    const dx = (vector[0] - target[0]) * scale;
    const dy = -(vector[1] - target[1]) * scale;
    return Math.hypot(matrix.a * dx + matrix.c * dy, matrix.b * dx + matrix.d * dy);
  };
  const integer = vector.map((value) => Math.round(value) || 0);
  const nearbyInteger = (target, pixels, units) => Math.max(...vector.map((value, index) => Math.abs(value - target[index]))) <= units && distance(target) <= pixels;
  const result = (kind, target) => ({ vector: target, snap: {kind, vector: target} });
  if (nearbyInteger(integer, 4, 0.08)) return result("integer", integer);
  if (previous?.kind === "integer" && nearbyInteger(previous.vector, 6, 0.12)) return result("integer", previous.vector);
  const nearAxis = (kind, target, perpendicular, parallel) => {
    const held = previous?.kind === kind;
    const angle = Math.atan2(Math.abs(perpendicular), Math.abs(parallel));
    return distance(target) <= (held ? 6 : 4) && angle <= (held ? 5 : 3) * Math.PI / 180;
  };
  const horizontal = nearAxis("x-axis", [vector[0], 0], vector[1], vector[0]);
  const vertical = nearAxis("y-axis", [0, vector[1]], vector[0], vector[1]);
  if (horizontal && vertical) return result("integer", [0, 0]);
  if (horizontal) return result("x-axis", [vector[0], 0]);
  if (vertical) return result("y-axis", [0, vector[1]]);
  return { vector, snap: null };
}

export function drawPlane(svg, scene, { mode, showMap, grid, original, scale, interactive, snapKey, systemStep = 0 }) {
  let drawing = svg.querySelector('[data-layer="drawing"]');
  if (!drawing) {
    drawing = element("g", { "data-layer": "drawing", "aria-hidden": "true" });
    svg.append(drawing);
    for (const [key, color] of [["v", "#dfa243"], ["u", "#7457dd"], ["w", "#149b9a"], ["p", "#7457dd"], ["q", "#149b9a"], ["d", "#7457dd"], ["z", "#dfa243"], ...Array.from({length: 12}, (_, i) => [`sample-${i}`, "#dfa243"])]) {
      svg.append(element("circle", { id: key === "v" ? "vector-handle" : `${key}-handle`, "data-vector": key, r: 15, fill: color, "fill-opacity": 0.12, stroke: color, "stroke-width": 2, tabindex: 0, role: "button", "aria-label": `拖动向量 ${key}` }));
    }
  }
  drawing.replaceChildren();
  const coordinate = (number) => Math.max(-1e8, Math.min(1e8, number * scale));
  const point = ([x, y]) => [360 + coordinate(x), 260 - coordinate(y)];
  const line = (start, end, attributes = {}) => {
    const [x1, y1] = point(start);
    const [x2, y2] = point(end);
    return element("line", { x1, y1, x2, y2, ...attributes });
  };
  const defs = element("defs");
  const colors = { first: "#7457dd", second: "#149b9a", source: "#c58b30", transformed: "#c34e78", intermediate: "#4b83c1" };
  for (const [name, color] of Object.entries(colors)) {
    const marker = element("marker", { id: `arrow-${name}`, viewBox: "0 0 10 10", refX: 8, refY: 5, markerWidth: 6, markerHeight: 6, orient: "auto-start-reverse" });
    marker.append(element("path", { d: "M 0 0 L 10 5 L 0 10 z", fill: color }));
    defs.append(marker);
  }
  drawing.append(defs);
  const step = gridStep(scale);
  if (original) {
    const group = element("g", { stroke: "#e4e8ef", "stroke-width": 1 });
    for (let i = -12; i <= 12; i++) group.append(line([i * step, -12 * step], [i * step, 12 * step]), line([-12 * step, i * step], [12 * step, i * step]));
    drawing.append(group);
  }
  if (scene && grid && !["combination", "system", "projection", "least_squares"].includes(mode)) {
    const group = element("g", { stroke: "#9f91d4", "stroke-width": 1, opacity: 0.48 });
    scene.grid.forEach(([a, b]) => group.append(line(a, b)));
    drawing.append(group);
  }
  const extent = Math.min(Number.MAX_VALUE, 600 / scale);
  if (scene && mode === "area") {
    const color = scene.analysis.sign < 0 ? "#bf6680" : scene.analysis.sign > 0 ? "#6aab97" : "#8791a4";
    drawing.append(element("polygon", { points: [[0, 0], [1, 0], [1, 1], [0, 1]].map((vector) => point(vector).join(",")).join(" "), fill: "#eeeaf8", "fill-opacity": 0.3, stroke: "#ad9bd9", "stroke-width": 1.5, "stroke-dasharray": "5 4" }));
    drawing.append(element("polygon", { points: scene.square.map((vector) => point(vector).join(",")).join(" "), fill: color, "fill-opacity": 0.22, stroke: color, "stroke-width": 2.5 }));
  }
  if (scene && mode === "combination" && scene.combination.span.rank === 1) {
    const combination = scene.combination;
    const vector = combination.u.some((value) => value !== 0) ? combination.u : combination.w;
    const magnitude = Math.max(...vector.map(Math.abs));
    const direction = vector.map((value) => value / magnitude);
    drawing.append(line(direction.map((value) => -extent * value), direction.map((value) => extent * value), { stroke: "#c3b9d6", "stroke-width": 5, opacity: 0.45 }));
  }
  drawing.append(element("line", { "data-axis": "x", x1: 0, y1: 260, x2: 720, y2: 260, stroke: "#9ba7b8", "stroke-width": 1.4 }), element("line", { "data-axis": "y", x1: 360, y1: 0, x2: 360, y2: 520, stroke: "#9ba7b8", "stroke-width": 1.4 }));
  drawing.append(element("text", { x: 700, y: 249, fill: "#8491a3", "font-size": 14 }, "x"), element("text", { x: 371, y: 22, fill: "#8491a3", "font-size": 14 }, "y"));
  for (let i = -12; i <= 12; i++) {
    const x = 360 + i * step * scale;
    const y = 260 - i * step * scale;
    if (i && x > 25 && x < 675) drawing.append(element("text", { x, y: 280, "text-anchor": "middle", fill: "#98a2b2", "font-size": 11 }, formatNumber(i * step)));
    if (i && y > 25 && y < 490) drawing.append(element("text", { x: 347, y: y + 4, "text-anchor": "end", fill: "#98a2b2", "font-size": 11 }, formatNumber(i * step)));
  }
  if (mode === "system") {
    for (const handle of svg.querySelectorAll("[data-vector]")) {
      handle.style.display = "none";
      handle.setAttribute("tabindex", "-1");
    }
    const system = scene?.system;
    if (!system) return;
    const xBound = 350 / scale;
    const yBound = 250 / scale;
    const constraint = ([a, b, c], index, dashed) => {
      if (!a && !b) return;
      const candidates = [];
      if (b) for (const x of [-xBound, xBound]) {
        const y = (c - a * x) / b;
        if (Number.isFinite(y) && Math.abs(y) <= yBound) candidates.push([x, y]);
      }
      if (a) for (const y of [-yBound, yBound]) {
        const x = (c - b * y) / a;
        if (Number.isFinite(x) && Math.abs(x) <= xBound) candidates.push([x, y]);
      }
      const unique = candidates.filter((value, i) => !candidates.slice(0, i).some((other) => Math.hypot(value[0] - other[0], value[1] - other[1]) < 1e-10));
      if (unique.length < 2) return;
      drawing.append(line(unique[0], unique[1], {"data-equation": index + 1, "data-original": String(dashed), stroke: index ? "#149b9a" : "#7457dd", "stroke-width": dashed ? 2 : 3, opacity: dashed ? 0.25 : 0.9, ...(dashed ? {"stroke-dasharray": "6 5"} : {})}));
    };
    if (systemStep > 0) system.steps[0].equations.forEach((row, i) => constraint(row, i, true));
    system.steps[systemStep].equations.forEach((row, i) => constraint(row, i, false));
    if (system.kind === "unique" && system.solution) {
      const [cx, cy] = point(system.solution);
      if (cx >= 0 && cx <= 720 && cy >= 0 && cy <= 520) {
        drawing.append(element("circle", {"data-system-solution": "true", cx, cy, r: 6, fill: "#c58b30", stroke: "white", "stroke-width": 2}));
        drawing.append(element("text", {x: Math.min(cx + 12, 550), y: Math.max(25, cy - 12), fill: "#99661b", "font-size": 14, "paint-order": "stroke", stroke: "white", "stroke-width": 4}, `解 (${system.solution.map(formatNumber).join(", ")})`));
      }
    }
    drawing.append(element("text", {x: 18, y: 28, fill: "#657186", "font-size": 14}, {unique: "公共解：一个点", none: "公共解：空集", infinite: system.rank === 0 ? "公共解：整个平面" : "公共解：一条直线"}[system.kind]));
    return;
  }
  if (scene && mode === "eigen") {
    const eigen = scene.eigen;
    const overlay = element("g", { id: "eigen-overlay" });
    const directions = eigen.kind === "all" ? [[1, 0], [0, 1], [Math.SQRT1_2, Math.SQRT1_2], [Math.SQRT1_2, -Math.SQRT1_2]] : eigen.pairs.map((pair) => pair.direction);
    directions.forEach((direction, index) => {
      const start = direction.map((value) => -extent * value);
      const end = direction.map((value) => extent * value);
      const style = { "stroke-dasharray": "12 8", "stroke-linecap": "round", "vector-effect": "non-scaling-stroke" };
      overlay.append(line(start, end, { ...style, stroke: "#fff", "stroke-width": 6, opacity: 0.9 }));
      overlay.append(line(start, end, { ...style, "data-eigen-direction": index, stroke: "#8749bd", "stroke-width": 3, opacity: eigen.kind === "all" ? 0.55 : 1 }));
      if (eigen.kind === "real") {
        const [dx, dy] = direction;
        const reach = Math.min(305 / Math.max(Math.abs(dx), 1e-10), 195 / Math.max(Math.abs(dy), 1e-10));
        const x = Math.max(30, Math.min(690, 360 + dx * reach + (Math.abs(dx) < 0.1 ? 16 : 0)));
        const y = Math.max(40, Math.min(475, 260 - dy * reach - 22 + index * 22));
        const axis = Math.abs(dy) < 1e-10 ? "（横轴）" : Math.abs(dx) < 1e-10 ? "（纵轴）" : "";
        overlay.append(element("text", { x, y, "text-anchor": Math.abs(dx) < 0.1 ? "start" : "end", fill: "#8749bd", "font-size": 14, "font-weight": 600, "paint-order": "stroke", stroke: "white", "stroke-width": 5 }, `λ ≈ ${formatNumber(eigen.pairs[index].value)} · 特征直线${axis}`));
      }
    });
    if (eigen.kind !== "real") overlay.append(element("text", { x: 20, y: 30, fill: "#8749bd", "font-size": 13 }, {all: "所有非零方向都是特征方向（虚线仅为示例）", none: "无实特征方向", unresolved: "当前精度不足，暂不绘制特征方向"}[eigen.kind]));
    drawing.append(overlay);
  }
  const arrow = (vector, name, label, labelOffset, dashed = false) => {
    const attributes = { stroke: colors[name], "stroke-width": 2.5 };
    if (mode === "basis" && name === "transformed") attributes["data-basis-map-output"] = "true";
    if (vector.some((value) => value !== 0)) attributes["marker-end"] = `url(#arrow-${name})`;
    if (dashed) attributes["stroke-dasharray"] = "6 4";
    drawing.append(line([0, 0], vector, attributes));
    const [x, y] = point(vector);
    const zeroOffsets = { first: -45, second: -28, source: 27, transformed: -10, intermediate: -62 };
    const offset = vector.every((value) => value === 0) ? zeroOffsets[name] : labelOffset;
    if (x > 15 && x < 685 && y > 20 && y < 495) drawing.append(element("text", { x: x + 12, y: y + offset, fill: colors[name], "font-size": 15, "font-weight": 600, "paint-order": "stroke", stroke: "white", "stroke-width": 4 }, label));
  };
  if (scene && mode === "projection") {
    const projection = scene.projection;
    if (projection.available) {
      const d = projection.line_direction;
      drawing.append(line(d.map((value) => -extent * value), d.map((value) => extent * value), {"data-projection-line": "true", stroke: "#bbaae5", "stroke-width": 2, "stroke-dasharray": "7 5"}));
      arrow(projection.projected, "transformed", "Pv", -18);
      drawing.append(line(projection.projected, projection.vector, {"data-projection-residual": "true", stroke: "#149b9a", "stroke-width": 2.5, "stroke-dasharray": "5 4", ...(projection.distance ? {"marker-end": "url(#arrow-second)"} : {})}));
      const dLength = Math.hypot(...d);
      const size = 10 / scale;
      if (projection.distance > size * 2) {
        const along = d.map((value) => value / dLength * size);
        const across = projection.residual.map((value) => value / projection.distance * size);
        const corner = projection.projected;
        const points = [corner.map((value, i) => value + along[i]), corner.map((value, i) => value + along[i] + across[i]), corner.map((value, i) => value + across[i])];
        drawing.append(element("polyline", {"data-right-angle": "true", points: points.map((value) => point(value).join(",")).join(" "), fill: "none", stroke: "#149b9a", "stroke-width": 1.5}));
      }
    }
    arrow(projection.direction, "first", "d", -24);
    arrow(projection.vector, "source", "v", 25);
  } else if (scene && mode === "least_squares") {
    const fit = scene.fit;
    const [a, b, c] = fit.line_equation;
    const xBound = 350 / scale;
    const yBound = 250 / scale;
    const candidates = [];
    if (b) for (const x of [-xBound, xBound]) {
      const y = (c - a * x) / b;
      if (Number.isFinite(y) && Math.abs(y) <= yBound) candidates.push([x, y]);
    }
    if (a) for (const y of [-yBound, yBound]) {
      const x = (c - b * y) / a;
      if (Number.isFinite(x) && Math.abs(x) <= xBound) candidates.push([x, y]);
    }
    const unique = candidates.filter((value, i) => !candidates.slice(0, i).some((other) => Math.hypot(value[0] - other[0], value[1] - other[1]) < 1e-10));
    if (unique.length >= 2) drawing.append(line(unique[0], unique[1], {"data-fit-line": "true", stroke: "#c34e78", "stroke-width": 3}));
    fit.points.forEach(([x, y], i) => {
      drawing.append(line([x, y], [x, fit.predicted[i]], {"data-fit-residual": String(i), stroke: "#149b9a", "stroke-width": 2, "stroke-dasharray": "4 3"}));
      const [cx, cy] = point([x, fit.predicted[i]]);
      drawing.append(element("circle", {cx, cy, r: 3, fill: "#c34e78"}));
      const [px, py] = point([x, y]);
      if (px > 15 && px < 690 && py > 25 && py < 490) drawing.append(element("text", {x: px + 14, y: py - 12, fill: "#ad7b29", "font-size": 13, "paint-order": "stroke", stroke: "white", "stroke-width": 4}, String(i + 1)));
    });
  } else if (scene && mode === "basis") {
    const change = scene.basis_change;
    arrow(change.p, "first", "p", -24);
    arrow(change.q, "second", "q", 26);
    if (change.available) {
      const [first, second] = change.components;
      drawing.append(line(first, scene.vector, { stroke: "#149b9a", "stroke-width": 1.5, "stroke-dasharray": "5 4", opacity: 0.75 }), line(second, scene.vector, { stroke: "#7457dd", "stroke-width": 1.5, "stroke-dasharray": "5 4", opacity: 0.75 }));
      arrow(first, "first", "c₁p", -8, true);
      arrow(second, "second", "c₂q", -12, true);
    }
    arrow(scene.vector, "source", "v", 24);
    if (showMap && change.comparison.available) arrow(change.comparison.transformed_vector, "transformed", "Av", -12);
  } else if (scene && mode === "combination") {
    const combination = scene.combination;
    arrow(combination.u, "first", "u", -24, true);
    arrow(combination.w, "second", "w", 25, true);
    arrow(combination.first, "first", "αu", -8);
    arrow(combination.second, "second", "βw", -12);
    drawing.append(line(combination.first, combination.result, { stroke: "#149b9a", "stroke-width": 1.5, "stroke-dasharray": "6 4", opacity: 0.7 }), line(combination.second, combination.result, { stroke: "#7457dd", "stroke-width": 1.5, "stroke-dasharray": "6 4", opacity: 0.7 }));
    arrow(combination.result, "transformed", "r", -12);
  } else if (scene) {
    const prefix = scene.current_prefix ?? (scene.progress === 1 ? "A" : "B");
    scene.basis.forEach((vector, index) => arrow(vector, index === 0 ? "first" : "second", `${prefix}e${index === 0 ? "₁" : "₂"}`, -12));
    arrow(scene.vector, "source", "v", 24, true);
    if (scene.journey) arrow(scene.journey.middle_vector, "intermediate", `${scene.journey.first_name}v`, 42, true);
    arrow(scene.transformed_vector, "transformed", `${prefix}v`, -12);
  }
  for (const handle of svg.querySelectorAll("[data-vector]")) {
    const key = handle.dataset.vector;
    const vector = !scene ? null : mode === "projection" ? key === "d" ? scene.projection.direction : key === "z" ? scene.projection.vector : null : mode === "least_squares" ? key.startsWith("sample-") ? scene.fit.points[Number(key.slice(7))] : null : key === "v" && mode !== "combination" ? scene.vector : mode === "basis" && (key === "p" || key === "q") ? scene.basis_change[key] : mode === "combination" ? scene.combination[key] : null;
    handle.style.display = "none";
    if (vector) {
      const [cx, cy] = point(vector);
      handle.setAttribute("cx", cx);
      handle.setAttribute("cy", cy);
      handle.setAttribute("aria-label", `${key.startsWith("sample-") ? `数据点 ${Number(key.slice(7)) + 1}` : key === "d" ? "投影方向 d" : key === "z" ? "待投影向量 v" : `${key === "p" || key === "q" ? "基向量" : "向量"} ${key}`} (${vector.map(formatNumber).join(", ")})，拖动或使用方向键微调，Shift 加速`);
      handle.style.display = cx > 0 && cx < 720 && cy > 0 && cy < 520 ? "" : "none";
    }
    handle.setAttribute("aria-disabled", String(!interactive));
    if (handle.dataset.vector === snapKey) handle.setAttribute("data-snapped", "true"); else handle.removeAttribute("data-snapped");
    handle.setAttribute("tabindex", interactive ? "0" : "-1");
    const screen = svg.getScreenCTM();
    const screenScale = screen ? Math.hypot(screen.a, screen.b) : svg.getBoundingClientRect().width / 720;
    handle.setAttribute("r", Math.min(48, Math.max(15, 22 / Math.max(1e-8, screenScale))));
  }
  drawing.append(element("circle", { cx: 360, cy: 260, r: 3.5, fill: "#49556b" }), element("text", { x: 346, y: 279, fill: "#8491a3", "font-size": 11 }, "0"));
}
