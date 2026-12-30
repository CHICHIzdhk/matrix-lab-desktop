import { connectPython, calculateScene } from "./runtime.js";
import { clientToVector, drawPlane, formatNumber, gridStep, snapDraggedVector } from "./ui/plane.js";

import { createWorkspaceLayout } from "./ui/workspace.js";

const select = (selector) => document.querySelector(selector);
const matrixInputs = ["#a11", "#a12", "#a21", "#a22"].map(select);
const vectorInputs = ["#vx", "#vy"].map(select);
const combinationInputs = ["#ux", "#uy", "#wx", "#wy", "#alpha", "#beta"].map(select);
const matrixBInputs = ["#b11", "#b12", "#b21", "#b22"].map(select);
const basisInputs = ["#px", "#py", "#qx", "#qy"].map(select);
const coordinateInputs = ["#c1", "#c2"].map(select);
const systemInputs = Array.from({length: 6}, (_, i) => select(`#s${i}`));
const projectionInputs = ["#jvx", "#jvy", "#dx", "#dy"].map(select);
const defaultSamples = [[-2, -1], [-1, 0], [0, 2], [1, 2], [2, 4]];
const editableInputs = [...matrixInputs, ...vectorInputs, ...combinationInputs, ...matrixBInputs, ...basisInputs, ...coordinateInputs, ...systemInputs, ...projectionInputs];
const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
const state = { mode: "transform", fitPoints: defaultSamples.map((point) => point.map(String)), systemStep: 0, order: "AB", basisPreset: "standard", coordinateDraft: false, preset: "identity", scene: null, runtime: null, progress: 1, scale: 62, invalid: false, playing: false, frame: 0, lastTime: 0, pointer: null, dragOrigin: null, dragMoved: false, dragFrame: 0, pendingPoint: null, snap: null };
const workspaceLayout = createWorkspaceLayout({document, media: matchMedia("(min-width: 951px)"), beforeChange: () => { stop(); cancelDrag(); }, afterChange: () => render()});
const formatVector = (vector) => `(${vector.map(formatNumber).join(", ")})`;

function updateAvailability() {
  document.querySelectorAll("#presets button, #matrix-values input, #vector-inputs input, #combination-card input, #matrix-b-values input, [data-order], #composition-example, #inverse-example, #basis-card input, [data-basis-preset], #basis-diagonal-example, #system-card input, [data-system-example], #projection-card input, [data-projection-example], #fit-samples input, [data-fit-example]").forEach((node) => { node.disabled = !state.runtime; });
  for (const id of ["#play", "#rewind", "#progress", "#fit", "#fit-combination", "#fit-basis", "#fit-system", "#fit-projection", "#fit-data"]) select(id).disabled = !state.runtime || state.invalid;
  for (const input of coordinateInputs) input.disabled = !state.runtime || !state.scene?.basis_change?.available;
  select("#basis-show-map").disabled = !state.runtime || !state.scene?.basis_change?.comparison?.available;
  const unavailable = state.mode === "inverse" && state.scene?.journey?.available === false;
  for (const id of ["#show-forward", "#show-restored"]) select(id).disabled = !state.runtime || state.invalid || !state.scene || unavailable;
  select("#add-sample").disabled = !state.runtime || state.fitPoints.length >= 12;
  document.querySelectorAll("[data-remove-sample]").forEach((button) => { button.disabled = !state.runtime || state.fitPoints.length <= 2; });
  const steps = state.scene?.system?.steps;
  select("#system-prev").disabled = !state.runtime || state.invalid || !steps || state.systemStep === 0;
  select("#system-next").disabled = !state.runtime || state.invalid || !steps || state.systemStep >= steps.length - 1;
  if (unavailable) for (const id of ["#play", "#rewind", "#progress"]) select(id).disabled = true;
}

function setError(message = "") {
  state.invalid = Boolean(message);
  select("#input-error").textContent = message;
  select("#input-error").hidden = !message;
  [...editableInputs, ...document.querySelectorAll("#fit-samples input")].forEach((input) => input.setAttribute("aria-invalid", String(Boolean(message) && message.includes(input.getAttribute("aria-label")))));
  updateAvailability();
}

function draw() {
  drawPlane(select("#plane"), state.scene, { mode: state.mode, showMap: select("#basis-show-map").checked, grid: select("#show-grid").checked, original: select("#show-original").checked, scale: state.scale, interactive: Boolean(state.runtime) && !state.invalid, systemStep: state.systemStep, snapKey: state.snap ? state.dragOrigin?.key : null });
}

function renderSnapStatus() {
  const status = select("#snap-status");
  status.hidden = !state.snap;
  status.textContent = !state.snap ? "" : state.snap.kind === "integer" ? `已吸附：整点 ${formatVector(state.snap.vector)}` : state.snap.kind === "x-axis" ? "已吸附：横轴（y = 0）" : "已吸附：纵轴（x = 0）";
}

function renderMode() {
  select(".workspace").dataset.mode = state.mode;
  const combination = state.mode === "combination";
  select(".drag-hint").hidden = state.mode === "system";
  for (const id of ["#matrix-card", "#transform-result", "#playback", "#transformed-grid-label"]) select(id).hidden = combination;
  if (state.mode === "basis") for (const id of ["#transform-result", "#playback"]) select(id).hidden = true;
  for (const id of ["#combination-card", "#combination-result"]) select(id).hidden = !combination;
  for (const id of ["#system-card", "#elimination-card"]) select(id).hidden = state.mode !== "system";
  if (state.mode === "system") for (const id of ["#matrix-card", "#transform-result", "#playback", "#transformed-grid-label"]) select(id).hidden = true;
  for (const id of ["#projection-card", "#projection-result"]) select(id).hidden = state.mode !== "projection";
  for (const id of ["#least-squares-card", "#least-squares-result"]) select(id).hidden = state.mode !== "least_squares";
  if (["projection", "least_squares"].includes(state.mode)) for (const id of ["#matrix-card", "#transform-result", "#playback", "#transformed-grid-label"]) select(id).hidden = true;
  select("#analysis-card").hidden = !["area", "eigen"].includes(state.mode);
  select("#eigen-card").hidden = state.mode !== "eigen";
  select("#composition-card").hidden = state.mode !== "compose";
  select("#composition-result").hidden = state.mode !== "compose";
  select("#inverse-card").hidden = state.mode !== "inverse";
  for (const id of ["#basis-card", "#basis-result", "#basis-map-card"]) select(id).hidden = state.mode !== "basis";
  select("#matrix-card h2").textContent = state.mode === "basis" ? "变换 A（标准基表示）" : state.mode === "compose" ? "矩阵 A" : "目标矩阵";
  select("#grid-label").textContent = state.mode === "basis" ? "新基网格" : "变换网格";
  select("#original-grid-label").textContent = state.mode === "basis" ? "标准网格" : "原始网格";
  document.querySelectorAll("[data-mode]").forEach((button) => {
    const active = button.dataset.mode === state.mode;
    button.classList.toggle("active", active);
    if (button.classList.contains("module")) {
      if (active) button.setAttribute("aria-current", "page"); else button.removeAttribute("aria-current");
    } else button.setAttribute("aria-pressed", String(active));
  });
  const descriptions = {
    transform: ["调整矩阵，拖动向量，观察平面如何变化。", "矩阵的每一列，都是一个基向量的新位置。", "紫色与青色箭头对应矩阵的两列，其他点随它们一起变换。", "A[x, y]ᵀ = xAe₁ + yAe₂"],
    combination: ["拖动两个向量，调整系数，观察线性组合与张成空间。", "线性组合，是缩放之后再相加。", "平行四边形的对角线给出 αu + βw；张成空间由原向量 u、w 决定。", "r = αu + βw"],
    area: ["观察单位正方形的面积、方向，以及平面如何失去维度。", "有向面积的正负，记录方向是否翻转。", "几何面积是 |det|。秩为 1 时压成直线，秩为 0 时压成一点。", "面积缩放 = |det A|"],
    eigen: ["观察实特征方向，并比较 v 与变换后的向量。", "特征向量变换后，仍与原向量共线。", "负特征值会反向，零特征值会压到原点；并非所有实矩阵都有实特征方向。", "Av = λv，v ≠ 0"],
    compose: ["载入顺序示例，交换 A、B 的作用顺序，比较终点。", "矩阵乘积的右侧，先作用于列向量。", "先 B 后 A 得到 ABv；先 A 后 B 得到 BAv。两种顺序通常产生不同结果。", "v → Bv → ABv"],
    inverse: ["载入可逆示例，播放先变换、再恢复的全过程。", "逆变换，恢复原来的位置。", "可逆矩阵可用 A⁻¹ 恢复；压成直线或点时，丢失的信息不能唯一找回。", "v → Av → A⁻¹Av ≈ v"],
    projection: ["拖动向量与方向，寻找直线上的最近点。", "正交投影，将向量分成沿直线与垂直直线的两部分。", "投影 Pv 在 d 张成的直线上，残差 e 与 d 垂直；两部分相加回到 v。", "v = Pv + e，e ⊥ d"],
    least_squares: ["拖动数据点，观察最佳拟合直线与误差。", "最小二乘，让残差的平方和最小。", "图中的残差沿竖直方向测量；在数据空间里，最佳拟合值是 y 在设计矩阵列空间上的正交投影。", "min ‖Xβ − y‖²，Xᵀe = 0"],
    system: ["输入两条方程，观察公共解，并逐步查看消元。", "每一步行变换，都保留方程组的公共解。", "一条非退化方程是一条直线；交点、重合或矛盾，分别对应唯一解、无穷多解或无解。", "Ax = b → [A | b] → 行最简形"],
    basis: ["拖动基向量 p、q，观察同一个 v 的坐标变化。", "向量的位置与描述它的坐标，是两件事。", "拖动基时 v 留在原位；编辑新坐标则改变 v。用特征向量作为基，同一变换可能变成对角矩阵。", "v = Pc，Aₚ = P⁻¹AP"],
  };
  const copy = descriptions[state.mode];
  select("#workspace-description").textContent = copy[0];
  select("#observation h2").textContent = copy[1];
  select("#observation p").textContent = copy[2];
  select("#observation .observation-formula").textContent = copy[3];
  select("#plane-title").textContent = {transform: "二维线性变换", combination: "向量线性组合", area: "行列式与秩", eigen: "实特征方向", compose: "矩阵复合", inverse: "逆变换", basis: "基与坐标", system: "方程组与消元", projection: "正交投影", least_squares: "最小二乘直线拟合"}[state.mode];
  select("#workspace-title").textContent = select("#plane-title").textContent;
  const groups = {combination: "向量与空间 / 01", basis: "向量与空间 / 02", transform: "矩阵与变换 / 01", area: "矩阵与变换 / 02", eigen: "矩阵与变换 / 03", compose: "矩阵与变换 / 04", inverse: "矩阵与变换 / 05", system: "方程与拟合 / 01", projection: "方程与拟合 / 02", least_squares: "方程与拟合 / 03"};
  select("#workspace-kicker").textContent = groups[state.mode];
  select("#plane-desc").textContent = combination ? "拖动紫色端点 u 与青色端点 w，观察加权向量和组合结果。也可聚焦端点使用方向键。" : "拖动橙色端点改变原向量，观察当前变换；也可聚焦端点使用方向键。";
  select("#legend").innerHTML = combination
    ? '<span><i class="swatch first"></i>u / αu</span><span><i class="swatch second"></i>w / βw</span><span><i class="swatch transformed"></i>αu + βw</span>'
    : '<span><i class="swatch first"></i>基向量 1</span><span><i class="swatch second"></i>基向量 2</span><span><i class="swatch source"></i>v</span><span><i class="swatch transformed"></i><span id="vector-legend">Av</span></span>';
  if (["compose", "inverse"].includes(state.mode)) select("#legend").insertAdjacentHTML("beforeend", '<span><i class="swatch intermediate"></i>第一步终点</span>');
  if (state.mode === "basis") {
    select("#plane-desc").textContent = "拖动紫色基向量 p 或青色基向量 q，橙色 v 保持原位；也可拖动 v 或编辑新坐标来改变它。";
    select("#legend").innerHTML = '<span><i class="swatch first"></i>p / c₁p</span><span><i class="swatch second"></i>q / c₂q</span><span><i class="swatch source"></i>几何向量 v</span><span><i class="swatch transformed"></i>Av（可选）</span>';
  }
  if (state.mode === "system") {
    select("#plane-desc").textContent = "显示两条方程的约束与公共解，使用上一步和下一步观察消元。";
    select("#legend").innerHTML = '<span><i class="swatch first"></i>方程 1</span><span><i class="swatch second"></i>方程 2</span><span><i class="swatch source"></i>公共解</span>';
  }
  if (state.mode === "projection") {
    select("#plane-desc").textContent = "拖动紫色方向 d 或橙色向量 v，观察投影和垂直残差，也可用方向键微调。";
    select("#legend").innerHTML = '<span><i class="swatch first"></i>方向 d</span><span><i class="swatch source"></i>v</span><span><i class="swatch transformed"></i>投影 Pv</span><span><i class="swatch second"></i>残差 e</span>';
  }
  if (state.mode === "least_squares") {
    select("#plane-desc").textContent = "拖动数据点或编辑坐标，观察最佳拟合直线和竖直残差，也可用方向键微调。";
    select("#legend").innerHTML = '<span><i class="swatch source"></i>数据点</span><span><i class="swatch transformed"></i>最佳拟合直线</span><span><i class="swatch second"></i>竖直残差</span>';
  }
  workspaceLayout.sync(state.mode);
}

function showMatrix(selector, matrix) {
  select(selector).replaceChildren(...(matrix ? matrix.flat() : [null, null, null, null]).map((value) => {
    const cell = document.createElement("span");
    cell.textContent = value === null ? "—" : formatNumber(value);
    if (value !== null) cell.title = String(value);
    return cell;
  }));
}

function renderBasis() {
  if (state.mode !== "basis") return;
  const change = state.scene?.basis_change;
  document.querySelectorAll("[data-basis-preset]").forEach((button) => button.setAttribute("aria-pressed", String(button.dataset.basisPreset === state.basisPreset)));
  showMatrix("#basis-matrix", change?.matrix ?? null);
  showMatrix("#basis-representation", change?.comparison?.available ? change.comparison.matrix : null);
  select("#basis-status").textContent = change?.message ?? "等待有效的基向量和几何向量。";
  select("#basis-conditioning").hidden = !change?.near_singular;
  select("#basis-standard-vector").textContent = state.scene ? formatVector(state.scene.vector) : "—";
  select("#basis-coordinate-value").textContent = change?.available ? formatVector(change.coordinates) : !change ? "—" : change.rank === 2 ? "当前精度无法换算" : change.representable ? "坐标不唯一" : "不存在该坐标";
  select("#basis-first-component").textContent = change?.available ? formatVector(change.components[0]) : "—";
  select("#basis-second-component").textContent = change?.available ? formatVector(change.components[1]) : "—";
  select("#basis-reconstruction-error").textContent = change?.available ? formatNumber(change.reconstruction_error) : "—";
  if (!state.coordinateDraft) coordinateInputs.forEach((input, index) => { input.value = change?.available ? String(change.coordinates[index]) : ""; });
  const comparison = change?.comparison;
  select("#basis-map-status").textContent = comparison?.message ?? "等待有效输入。";
  select("#basis-map-vector").textContent = comparison?.available ? formatVector(comparison.transformed_vector) : "—";
  select("#basis-map-coordinates").textContent = comparison?.available ? formatVector(comparison.coordinates) : "—";
  if (!state.invalid && comparison && !comparison.available) matrixInputs.forEach((input) => input.setAttribute("aria-invalid", String(comparison.message.includes(input.getAttribute("aria-label")))));
}

function renderFitRows() {
  select("#fit-samples").replaceChildren(...state.fitPoints.map((point, index) => {
    const row = document.createElement("div");
    row.className = "sample-row";
    const label = document.createElement("span");
    label.textContent = String(index + 1);
    row.append(label);
    point.forEach((value, axis) => {
      const input = document.createElement("input");
      input.type = "text";
      input.inputMode = "decimal";
      input.autocomplete = "off";
      input.spellcheck = false;
      input.value = value;
      input.dataset.sample = String(index);
      input.dataset.axis = String(axis);
      input.setAttribute("aria-label", `数据点 ${index + 1} ${axis ? "y" : "x"}`);
      input.setAttribute("aria-describedby", "input-error");
      input.disabled = !state.runtime;
      row.append(input);
    });
    const button = document.createElement("button");
    button.textContent = "×";
    button.dataset.removeSample = String(index);
    button.setAttribute("aria-label", `删除数据点 ${index + 1}`);
    button.disabled = !state.runtime || state.fitPoints.length <= 2;
    row.append(button);
    return row;
  }));
}

function renderProjection() {
  if (state.mode !== "projection") return;
  const projection = state.scene?.projection;
  select("#projection-status").textContent = projection?.message ?? "等待有效的向量与投影方向。";
  showMatrix("#projection-matrix", projection?.available ? projection.matrix : null);
  for (const [id, value] of [
    ["#projection-vector", projection?.available ? formatVector(projection.projected) : "—"],
    ["#projection-residual", projection?.available ? formatVector(projection.residual) : "—"],
    ["#projection-distance", projection?.available ? formatNumber(projection.distance) : "—"],
    ["#projection-coefficient", projection?.available ? projection.coefficient_text : "—"],
    ["#projection-dot", projection?.available ? projection.orthogonality : "—"],
  ]) select(id).textContent = value;
}

function renderFit() {
  if (state.mode !== "least_squares") return;
  const fit = state.scene?.fit;
  select("#fit-formula").textContent = fit ? `y = (${formatNumber(fit.slope)})x + (${formatNumber(fit.intercept)})` : "—";
  select("#fit-status").textContent = fit?.message ?? "等待有效的数据点。";
  select("#fit-sse").textContent = fit?.sse_text ?? "—";
  select("#fit-r2").textContent = fit?.r_squared != null ? formatNumber(fit.r_squared) : "—";
  select("#fit-rank").textContent = fit ? String(fit.rank) : "—";
  select("#fit-normal").textContent = fit ? formatVector(fit.normal_residual) : "—";
  select("#fit-r2-note").textContent = fit && fit.r_squared === null ? "所有 y 相同，总离差为零，R² 不定义。" : "R² 衡量本组数据的拟合程度，不用于保证预测质量。";
}

function renderSystem() {
  if (state.mode !== "system") return;
  const system = state.scene?.system;
  if (!system) {
    select("#system-summary").textContent = "等待有效的方程系数。";
    select("#system-solution").textContent = "—";
    select("#system-augmented").replaceChildren();
    select("#system-equations").replaceChildren();
    for (const id of ["#system-step-count", "#system-operation", "#system-rank"]) select(id).textContent = "";
    return;
  }
  state.systemStep = Math.min(state.systemStep, system.steps.length - 1);
  const step = system.steps[state.systemStep];
  select("#system-summary").textContent = system.message;
  select("#system-rank").textContent = `rank(A) = ${system.rank}；rank([A | b]) = ${system.augmented_rank}`;
  select("#system-solution").textContent = system.kind === "none" ? "无解" : system.kind === "unique" ? `(${system.solution_text.join(", ")})` : system.rank === 0 ? "(x, y) 任意" : `(${system.solution_text.join(", ")}) + t(${system.direction_text.join(", ")})，t ∈ ℝ`;
  select("#system-step-count").textContent = `${state.systemStep + 1} / ${system.steps.length}`;
  select("#system-operation").textContent = step.operation;
  select("#system-augmented").replaceChildren(...step.entries.flat().map((value) => {
    const cell = document.createElement("span");
    cell.textContent = value;
    cell.title = value;
    return cell;
  }));
  select("#system-equations").replaceChildren(...step.entries.map(([a, b, c]) => {
    const row = document.createElement("div");
    row.textContent = `(${a})x + (${b})y = ${c}`;
    return row;
  }));
}

function renderJourney() {
  const journey = state.scene?.journey;
  select("#process-stage").hidden = !journey;
  select("#process-stage").textContent = journey?.stage ?? "";
  document.querySelectorAll("[data-order]").forEach((button) => button.setAttribute("aria-pressed", String(button.dataset.order === state.order)));
  if (journey?.kind === "compose") {
    showMatrix("#composition-product", state.scene.target_matrix);
    select("#composition-product-label").textContent = `总矩阵 C = ${journey.order}`;
    select("#composition-middle-label").textContent = `${journey.first_name}v`;
    select("#composition-final-label").textContent = `${journey.order}v`;
    select("#composition-other-label").textContent = `另一顺序 ${journey.alternative_order}v`;
    select("#composition-middle").textContent = formatVector(journey.middle_vector);
    select("#composition-final").textContent = formatVector(journey.final_vector);
    select("#composition-other").textContent = formatVector(journey.alternative_vector);
    select("#composition-summary").textContent = journey.same_product ? "当前 AB 和 BA 的数值相同；并非每一对矩阵交换顺序都会改变结果。" : "当前 AB 与 BA 不同。即使某个向量的两次结果相同，也不能据此判断矩阵相等。";
  } else if (journey?.kind === "inverse") {
    const information = journey.available ? journey.inverse : journey;
    showMatrix("#inverse-matrix", information.matrix);
    select("#inverse-status").textContent = information.message;
    select("#inverse-warning").hidden = !information.near_singular;
    select("#inverse-forward").textContent = formatVector(journey.middle_vector);
    select("#inverse-restored").textContent = journey.available ? formatVector(journey.final_vector) : information.rank === 2 ? "当前精度无法恢复" : "无法唯一恢复";
    select("#inverse-error").textContent = journey.available ? formatNumber(journey.restoration_error) : "—";
  } else if (!state.scene) {
    showMatrix("#composition-product", null);
    showMatrix("#inverse-matrix", null);
    for (const id of ["#composition-middle", "#composition-final", "#composition-other", "#inverse-forward", "#inverse-restored", "#inverse-error"]) select(id).textContent = "—";
    select("#composition-summary").textContent = "等待有效输入。";
    select("#inverse-status").textContent = "等待有效输入。";
    select("#inverse-warning").hidden = true;
  }
}

function renderAnalysis(prefix) {
  const scene = state.scene;
  if (scene?.analysis) {
    const analysis = scene.analysis;
    select("#analysis-tag").textContent = prefix;
    select("#determinant").textContent = analysis.determinant_text;
    select("#geometric-area").textContent = analysis.area_text;
    select("#matrix-rank").textContent = String(analysis.rank);
    select("#invertibility").textContent = analysis.invertible ? "可逆" : "不可逆";
    select("#dimension-summary").textContent = (analysis.sign < 0 ? "方向翻转。" : analysis.sign > 0 ? "方向保持。" : "有向面积变为零。") + analysis.dimension_text;
    select("#conditioning-note").hidden = !analysis.near_singular;
  }
  if (scene?.eigen) {
    select("#eigen-tag").textContent = prefix;
    select("#eigen-summary").textContent = scene.eigen.message;
    select("#eigen-selected").textContent = scene.eigen.selected;
    const items = scene.eigen.pairs.map((pair, index) => {
      const item = document.createElement("div");
      item.className = "eigen-pair";
      const title = document.createElement("strong");
      title.textContent = `λ${index + 1} ≈ ${formatNumber(pair.value)}${pair.multiplicity === 2 ? "（重根）" : ""}`;
      title.title = String(pair.value);
      const description = document.createElement("p");
      description.textContent = pair.effect;
      item.append(title, description);
      for (const [label, direction] of pair.direction ? [["沿此方向", pair.direction]] : [["沿 x 轴", [1, 0]], ["沿 y 轴", [0, 1]]]) {
        const button = document.createElement("button");
        button.className = "button secondary";
        button.textContent = label;
        button.dataset.direction = JSON.stringify(direction);
        button.setAttribute("aria-label", `${label}，特征值 ${formatNumber(pair.value)}`);
        button.disabled = state.invalid;
        item.append(button);
      }
      return item;
    });
    select("#eigen-pairs").replaceChildren(...items);
  }
}

function renderReadout(prefix) {
  const scene = state.scene;
  let entries = [["原向量 v", "—"], ["当前结果", "—"], ["变换进度", "—"]];
  if (scene) {
    entries = [["原向量 v", formatVector(scene.vector)], [`当前结果 ${prefix}v`, formatVector(scene.transformed_vector)], ["变换进度", `${Math.round(state.progress * 100)}%`]];
    if (state.mode === "combination") entries = [["αu", formatVector(scene.combination.first)], ["βw", formatVector(scene.combination.second)], ["组合 αu + βw", formatVector(scene.combination.result)]];
    if (state.mode === "area") entries = [["有向面积 det", scene.analysis.determinant_text], ["几何面积 |det|", scene.analysis.area_text], ["矩阵的秩", String(scene.analysis.rank)]];
    if (state.mode === "eigen") entries[2] = ["实特征值", scene.eigen.kind === "real" ? scene.eigen.pairs.map((pair) => formatNumber(pair.value)).join(" / ") : {all: "所有非零方向", none: "无实特征方向", unresolved: "当前精度不足"}[scene.eigen.kind]];
    if (state.mode === "compose") entries = [["第一步终点", formatVector(scene.journey.middle_vector)], ["两步终点", formatVector(scene.journey.final_vector)], ["复合顺序", scene.journey.order]];
    if (state.mode === "inverse") entries = [["正向结果 Av", formatVector(scene.journey.middle_vector)], ["恢复结果", scene.journey.available ? formatVector(scene.journey.final_vector) : "无法恢复"], ["恢复误差", scene.journey.available ? formatNumber(scene.journey.restoration_error) : "—"]];
    if (state.mode === "basis") entries = [["几何向量 v", formatVector(scene.vector)], ["新基坐标 c", scene.basis_change.available ? formatVector(scene.basis_change.coordinates) : "无法唯一换算"], ["基矩阵的秩", String(scene.basis_change.rank)]];
    if (state.mode === "system") entries = [["方程组的解", scene.system.kind === "unique" ? `(${scene.system.solution_text.join(", ")})` : scene.system.kind === "none" ? "无解" : "无穷多解"], ["系数矩阵的秩", String(scene.system.rank)], ["消元步骤", `${state.systemStep + 1} / ${scene.system.steps.length}`]];
    if (state.mode === "projection") entries = [["投影 Pv", scene.projection.available ? formatVector(scene.projection.projected) : "方向无效"], ["残差 e", scene.projection.available ? formatVector(scene.projection.residual) : "—"], ["最短距离", scene.projection.available ? formatNumber(scene.projection.distance) : "—"]];
    if (state.mode === "least_squares") entries = [["斜率 m", formatNumber(scene.fit.slope)], ["截距 b", formatNumber(scene.fit.intercept)], ["误差平方和 SSE", scene.fit.sse_text]];
  }
  entries.forEach(([label, value], i) => {
    select(`#readout-label-${i + 1}`).textContent = label;
    select(`#readout-value-${i + 1}`).textContent = value;
  });
  select("#canvas-state").textContent = state.invalid ? "保留有效结果" : scene ? "实时联动" : "等待计算";
  select("#canvas-state").classList.toggle("is-retained", state.invalid);
}

function render() {
  document.querySelectorAll("[data-preset]").forEach((button) => button.setAttribute("aria-pressed", String(button.dataset.preset === state.preset)));
  const prefix = state.scene?.current_prefix ?? (state.progress === 1 ? "A" : "B(t)");
  select("#basis-first-label").textContent = `${prefix}e₁`;
  select("#basis-second-label").textContent = `${prefix}e₂`;
  select("#output-label").textContent = `${prefix}v`;
  if (select("#vector-legend")) select("#vector-legend").textContent = `${prefix}v`;
  select("#result-tag").textContent = state.invalid ? "保留有效结果" : `t = ${formatNumber(state.progress)}`;
  select("#progress").value = state.progress;
  select("#progress-value").textContent = `${Math.round(state.progress * 100)}%`;
  select("#play").textContent = state.playing ? "Ⅱ 暂停" : state.progress === 1 ? "▶ 播放" : "▶ 继续";
  select("#play").setAttribute("aria-pressed", String(state.playing));
  select("#motion-note").textContent = reducedMotion.matches
    ? "已启用减少动态效果：播放直接显示终点，也可手动调整进度。"
    : "B(t) = (1 − t)I + tA；这是线性插值，旋转预设的过渡不保证长度不变。";
  if (!reducedMotion.matches && state.scene?.journey) select("#motion-note").textContent = state.mode === "compose" ? `前 50% 应用 ${state.scene.journey.first_name}，后 50% 应用 ${state.scene.journey.second_name}；每一步均采用线性插值。` : state.scene.journey.available ? "前 50% 应用 A，后 50% 应用 A⁻¹；恢复误差来自浮点舍入。" : "当前矩阵无法播放逆向恢复，仅显示正向变换结果。";
  if (state.scene && state.mode === "combination") {
    const combination = state.scene.combination;
    select("#weighted-u").textContent = formatVector(combination.first);
    select("#weighted-w").textContent = formatVector(combination.second);
    select("#combination-output").textContent = formatVector(combination.result);
    select("#span-summary").textContent = ["张成空间为原点。两个向量均为零向量。", "张成空间为一条直线。两个向量线性相关。", "张成空间为整个平面。两个向量线性无关。"][combination.span.rank];
    for (const [key, id] of [["alpha", "#alpha-range"], ["beta", "#beta-range"]]) {
      const slider = select(id);
      const value = combination[key];
      slider.value = Math.max(-3, Math.min(3, value));
      slider.setAttribute("aria-valuetext", value < -3 || value > 3 ? `当前系数 ${formatNumber(value)}，超出滑块范围，请用输入框调整` : formatNumber(value));
    }
  } else if (state.scene) {
    select("#basis-first").textContent = formatVector(state.scene.basis[0]);
    select("#basis-second").textContent = formatVector(state.scene.basis[1]);
    select("#source-vector").textContent = formatVector(state.scene.vector);
    select("#output-vector").textContent = formatVector(state.scene.transformed_vector);
    select("#explanation").textContent = state.scene.journey ? `${state.scene.journey.stage}。${state.scene.description}` : state.progress === 1 ? state.scene.description : "当前显示 B(t) 的结果；目标矩阵 A 保持不变，t = 0 为恒等变换，t = 1 到达目标。";
    const points = [...state.scene.basis, state.scene.vector, state.scene.transformed_vector];
    select("#view-warning").hidden = !points.some(([x, y]) => Math.abs(x) * state.scale > 315 || Math.abs(y) * state.scale > 215);
  } else {
    select("#explanation").textContent = "Python 就绪后，即可输入矩阵并拖动向量。";
    for (const id of ["#basis-first", "#basis-second", "#source-vector", "#output-vector", "#weighted-u", "#weighted-w", "#combination-output", "#determinant", "#geometric-area", "#matrix-rank", "#invertibility"]) select(id).textContent = "—";
    for (const id of ["#span-summary", "#dimension-summary", "#eigen-summary", "#eigen-selected"]) select(id).textContent = "等待有效输入。";
    select("#eigen-pairs").replaceChildren();
    select("#conditioning-note").hidden = true;
  }
  renderAnalysis(prefix);
  renderJourney();
  renderBasis();
  renderSystem();
  renderProjection();
  renderFit();
  renderReadout(prefix);
  workspaceLayout.update();
  select("#canvas-caption").textContent = `${state.mode === "combination" ? "拖动紫色 / 青色端点" : "拖动橙色端点改变 v"} · 原始网格间隔 ${formatNumber(gridStep(state.scale))}`;
  if (state.mode === "basis") select("#canvas-caption").textContent = `刻度为标准坐标 · 新基网格间隔 ${formatNumber(gridStep(state.scale))}`;
  if (state.mode === "system") { select("#canvas-caption").textContent = `x、y 为未知数 · 网格间隔 ${formatNumber(gridStep(state.scale))}`; select("#view-warning").hidden = !state.scene?.system?.solution?.some((value, i) => Math.abs(value) * state.scale > (i ? 215 : 315)); }
  if (state.mode === "projection") select("#canvas-caption").textContent = `拖动紫色 d / 橙色 v · 网格间隔 ${formatNumber(gridStep(state.scale))}`;
  if (state.mode === "least_squares") select("#canvas-caption").textContent = `拖动橙色数据点 · 网格间隔 ${formatNumber(gridStep(state.scale))}`;
  if (["projection", "least_squares"].includes(state.mode)) {
    const points = state.mode === "projection" ? [state.scene?.projection?.vector, state.scene?.projection?.direction, state.scene?.projection?.projected].filter(Boolean) : state.scene?.fit ? [...state.scene.fit.points, ...state.scene.fit.points.map(([x], i) => [x, state.scene.fit.predicted[i]])] : [];
    const outside = points.some(([x, y]) => Math.abs(x) * state.scale > 315 || Math.abs(y) * state.scale > 215);
    select("#view-warning").hidden = !outside;
    select(state.mode === "projection" ? "#projection-view-warning" : "#fit-view-warning").hidden = !outside;
  }
  updateAvailability();
  renderSnapStatus();
  draw();
}

function stop() {
  cancelAnimationFrame(state.frame);
  state.frame = 0;
  state.playing = false;
}

function cancelDrag() {
  cancelAnimationFrame(state.dragFrame);
  state.dragFrame = 0;
  state.pendingPoint = null;
  state.snap = null;
  renderSnapStatus();
  document.querySelectorAll("[data-snapped]").forEach((node) => node.removeAttribute("data-snapped"));
  const svg = select("#plane");
  const pointer = state.pointer;
  state.pointer = null;
  state.dragOrigin = null;
  state.dragMoved = false;
  if (pointer !== null && svg.hasPointerCapture(pointer)) svg.releasePointerCapture(pointer);
}

function refresh({ preset = state.preset, progress = state.progress, basisPreset = state.basisPreset, coordinates = null } = {}) {
  if (!state.runtime) return false;
  if (state.mode === "basis") state.coordinateDraft = coordinates !== null;
  const values = matrixInputs.map((input) => input.value);
  const result = calculateScene(state.runtime, {
    mode: state.mode,
    preset,
    matrix: [values.slice(0, 2), values.slice(2)],
    vector: vectorInputs.map((input) => input.value),
    progress,
    grid_step: gridStep(state.scale),
    combination: {u: [select("#ux").value, select("#uy").value], w: [select("#wx").value, select("#wy").value], alpha: select("#alpha").value, beta: select("#beta").value},
    composition: { matrix_b: [matrixBInputs.slice(0, 2).map((input) => input.value), matrixBInputs.slice(2).map((input) => input.value)], order: state.order },
    projection: {vector: projectionInputs.slice(0, 2).map((input) => input.value), direction: projectionInputs.slice(2).map((input) => input.value)},
    fit: {points: state.fitPoints},
    system: {matrix: [[systemInputs[0].value, systemInputs[1].value], [systemInputs[3].value, systemInputs[4].value]], rhs: [systemInputs[2].value, systemInputs[5].value]},
    basis_change: {p: basisInputs.slice(0, 2).map((input) => input.value), q: basisInputs.slice(2).map((input) => input.value), preset: basisPreset, coordinates},
  });
  if (!result.ok) {
    stop();
    setError(result.error);
    render();
    return false;
  }
  state.preset = preset;
  state.progress = result.scene.progress;
  state.scene = result.scene;
  if (state.mode === "basis") {
    state.basisPreset = basisPreset;
    if (coordinates !== null) vectorInputs.forEach((input, index) => { input.value = String(result.scene.vector[index]); });
  }
  setError();
  render();
  return true;
}

function choose(preset) {
  stop();
  cancelDrag();
  if (refresh({ preset, progress: 1 })) (state.scene.input_matrix ?? state.scene.target_matrix).flat().forEach((value, index) => { matrixInputs[index].value = String(value); });
}

function changeMode(mode) {
  if (mode === state.mode) return;
  stop();
  cancelDrag();
  state.mode = mode;
  state.scene = null;
  state.coordinateDraft = false;
  state.scale = 62;
  setError();
  renderMode();
  if (state.runtime) refresh(); else render();
  select(".controls").scrollTop = 0;
  if (!workspaceLayout.desktop) select(".workspace-heading").scrollIntoView?.({block: "start", behavior: "instant"});
}

function tick(time) {
  if (!state.playing) return;
  if (!state.lastTime) state.lastTime = time;
  const elapsed = time - state.lastTime;
  if (elapsed >= 1000 / 30) {
    state.lastTime = time;
    const duration = ["compose", "inverse"].includes(state.mode) ? 4000 : 2400;
    const progress = Math.min(1, state.progress + elapsed / duration);
    if (progress === 1) stop();
    if (!refresh({ progress })) return;
  }
  if (state.playing) state.frame = requestAnimationFrame(tick);
}

function togglePlayback() {
  if (!state.runtime || state.invalid || ["basis", "combination", "system", "projection", "least_squares"].includes(state.mode) || state.scene?.journey?.available === false) return;
  cancelDrag();
  if (state.playing) { stop(); render(); return; }
  if (reducedMotion.matches) { refresh({ progress: 1 }); return; }
  if (state.progress === 1 && !refresh({ progress: 0 })) return;
  state.playing = true;
  state.lastTime = 0;
  render();
  state.frame = requestAnimationFrame(tick);
}

function moveVector(vector, key = "v") {
  if (key.startsWith("sample-")) {
    const index = Number(key.slice(7));
    state.fitPoints[index] = vector.map((value) => Number(value.toPrecision(8)).toString());
    document.querySelectorAll(`[data-sample="${index}"]`).forEach((input) => { input.value = state.fitPoints[index][Number(input.dataset.axis)]; });
    refresh();
    return;
  }
  const inputs = key === "z" ? projectionInputs.slice(0, 2) : key === "d" ? projectionInputs.slice(2) : key === "v" ? vectorInputs : key === "p" ? basisInputs.slice(0, 2) : key === "q" ? basisInputs.slice(2) : key === "u" ? combinationInputs.slice(0, 2) : combinationInputs.slice(2, 4);
  if (key === "p" || key === "q") state.basisPreset = null;
  inputs.forEach((input, index) => { input.value = Number(vector[index].toPrecision(8)).toString(); });
  refresh();
}

function sceneVector(key) {
  if (key.startsWith("sample-")) return state.scene.fit.points[Number(key.slice(7))];
  if (key === "z" || key === "d") return state.scene.projection[key === "z" ? "vector" : "direction"];
  return key === "v" ? state.scene.vector : key === "p" || key === "q" ? state.scene.basis_change[key] : state.scene.combination[key];
}

function flushDrag() {
  state.dragFrame = 0;
  if (state.pendingPoint) {
    const vector = state.pendingPoint;
    state.pendingPoint = null;
    moveVector(vector, state.dragOrigin?.key ?? "v");
  }
}

async function start() {
  select("#retry").hidden = true;
  select("#runtime-indicator").className = "runtime-indicator";
  select("#runtime-title").textContent = "正在启动 Python";
  select("#runtime-detail").textContent = "首次访问需要加载运行环境。";
  try {
    state.runtime = await connectPython();
    choose("identity");
    select("#runtime-indicator").classList.add("ready");
    select("#runtime-title").textContent = "Python 已连接";
    select("#runtime-detail").textContent = "矩阵、向量与变换进度由浏览器内的 Python 计算。";
  } catch (error) {
    console.error(error);
    state.runtime = null;
    updateAvailability();
    select("#runtime-indicator").classList.add("failed");
    select("#runtime-title").textContent = "Python 加载失败";
    select("#runtime-detail").textContent = "请检查网络连接，或稍后重试。";
    select("#retry").hidden = false;
  }
}

select("#presets").addEventListener("click", (event) => {
  const button = event.target.closest("[data-preset]");
  if (button && !button.disabled) choose(button.dataset.preset);
});
for (const input of projectionInputs) input.addEventListener("input", () => { stop(); cancelDrag(); refresh(); });
document.querySelectorAll("[data-projection-example]").forEach((button) => button.addEventListener("click", () => {
  stop();
  cancelDrag();
  const values = {oblique: [1, 3, 1, 0.5], horizontal: [2, 3, 2, 0], perpendicular: [-1, 2, 2, 1]}[button.dataset.projectionExample];
  values.forEach((value, i) => { projectionInputs[i].value = String(value); });
  state.scale = 62;
  refresh();
}));
select("#fit-samples").addEventListener("input", (event) => {
  const input = event.target.closest("[data-sample]");
  if (!input) return;
  stop();
  cancelDrag();
  state.fitPoints[Number(input.dataset.sample)][Number(input.dataset.axis)] = input.value;
  refresh();
});
select("#fit-samples").addEventListener("click", (event) => {
  const button = event.target.closest("[data-remove-sample]");
  if (!button || button.disabled || state.fitPoints.length <= 2) return;
  cancelDrag();
  state.fitPoints.splice(Number(button.dataset.removeSample), 1);
  renderFitRows();
  refresh();
});
select("#add-sample").addEventListener("click", () => {
  if (!state.runtime || state.fitPoints.length >= 12) return;
  cancelDrag();
  state.fitPoints.push(["0", "0"]);
  renderFitRows();
  refresh();
});
document.querySelectorAll("[data-fit-example]").forEach((button) => button.addEventListener("click", () => {
  stop();
  cancelDrag();
  const points = button.dataset.fitExample === "exact" ? [[-2, -1], [-1, 0], [0, 1], [1, 2], [2, 3]] : defaultSamples.map((point) => [...point]);
  if (button.dataset.fitExample === "outlier") points[4][1] = 6;
  state.fitPoints = points.map((point) => point.map(String));
  state.scale = 62;
  renderFitRows();
  refresh();
}));
for (const input of systemInputs) input.addEventListener("input", () => { stop(); cancelDrag(); state.systemStep = 0; refresh(); });
document.querySelectorAll("[data-system-example]").forEach((button) => button.addEventListener("click", () => {
  const examples = {unique: [1, 1, 3, 1, -1, 1], none: [1, 1, 2, 2, 2, 5], infinite: [1, 1, 2, 2, 2, 4], swap: [0, 2, 4, 1, 1, 3]};
  stop();
  cancelDrag();
  examples[button.dataset.systemExample].forEach((value, i) => { systemInputs[i].value = String(value); });
  state.systemStep = 0;
  state.scale = 62;
  refresh();
}));
for (const [id, delta] of [["#system-prev", -1], ["#system-next", 1]]) select(id).addEventListener("click", () => {
  if (state.invalid || !state.scene?.system) return;
  state.systemStep = Math.max(0, Math.min(state.scene.system.steps.length - 1, state.systemStep + delta));
  render();
});
for (const input of matrixInputs) input.addEventListener("input", () => { stop(); cancelDrag(); state.preset = null; refresh({ preset: null, progress: 1 }); });
for (const input of matrixBInputs) input.addEventListener("input", () => { stop(); cancelDrag(); refresh({ progress: 1 }); });
for (const input of vectorInputs) input.addEventListener("input", () => { stop(); cancelDrag(); refresh(); });
for (const input of combinationInputs) input.addEventListener("input", () => { stop(); cancelDrag(); refresh(); });
for (const input of basisInputs) input.addEventListener("input", () => { stop(); cancelDrag(); state.basisPreset = null; refresh({basisPreset: null}); });
for (const input of coordinateInputs) input.addEventListener("input", () => { stop(); cancelDrag(); refresh({coordinates: coordinateInputs.map((field) => field.value)}); });
document.querySelectorAll("[data-basis-preset]").forEach((button) => button.addEventListener("click", () => {
  stop();
  cancelDrag();
  if (refresh({basisPreset: button.dataset.basisPreset})) [...state.scene.basis_change.p, ...state.scene.basis_change.q].forEach((value, index) => { basisInputs[index].value = String(value); });
}));
select("#basis-diagonal-example").addEventListener("click", () => {
  stop();
  cancelDrag();
  state.scale = 62;
  vectorInputs.forEach((input, index) => { input.value = String([2, 1][index]); });
  select("#basis-show-map").checked = true;
  if (refresh({preset: "oblique_scale", basisPreset: "oblique", progress: 1})) {
    [...state.scene.basis_change.p, ...state.scene.basis_change.q].forEach((value, index) => { basisInputs[index].value = String(value); });
    state.scene.input_matrix.flat().forEach((value, index) => { matrixInputs[index].value = String(value); });
  }
});
select("#basis-show-map").addEventListener("change", draw);
for (const key of ["alpha", "beta"]) select(`#${key}-range`).addEventListener("input", (event) => {
  stop();
  cancelDrag();
  select(`#${key}`).value = event.target.value;
  refresh();
});
document.querySelectorAll("[data-mode]").forEach((button) => button.addEventListener("click", () => changeMode(button.dataset.mode)));
document.querySelectorAll("[data-order]").forEach((button) => button.addEventListener("click", () => {
  stop();
  cancelDrag();
  state.order = button.dataset.order;
  refresh({ progress: 1 });
}));
function loadProcessExample(kind) {
  stop();
  cancelDrag();
  const matrix = kind === "compose" ? [0, -1, 1, 0] : [1, 1, 0, 1];
  matrix.forEach((value, index) => { matrixInputs[index].value = String(value); });
  if (kind === "compose") [1, 1, 0, 1].forEach((value, index) => { matrixBInputs[index].value = String(value); });
  vectorInputs.forEach((input, index) => { input.value = String([2, 1][index]); });
  state.scale = 62;
  state.preset = null;
  state.order = "AB";
  refresh({ preset: null, progress: 1 });
}
select("#composition-example").addEventListener("click", () => loadProcessExample("compose"));
select("#inverse-example").addEventListener("click", () => loadProcessExample("inverse"));
select("#show-forward").addEventListener("click", () => { stop(); cancelDrag(); refresh({ progress: 0.5 }); });
select("#show-restored").addEventListener("click", () => { stop(); cancelDrag(); refresh({ progress: 1 }); });
select("#eigen-pairs").addEventListener("click", (event) => {
  const button = event.target.closest("[data-direction]");
  if (!button || button.disabled) return;
  stop();
  cancelDrag();
  moveVector(JSON.parse(button.dataset.direction).map((value) => value * 2));
});
for (const id of ["#show-grid", "#show-original"]) select(id).addEventListener("change", draw);
select("#reset").addEventListener("click", () => {
  stop();
  cancelDrag();
  state.scale = 62;
  vectorInputs.forEach((input, index) => { input.value = String([2, 1][index]); });
  [1, 0, 0, 1].forEach((value, index) => { matrixInputs[index].value = String(value); });
  [2, 0, 1, 2, 1, 1].forEach((value, index) => { combinationInputs[index].value = String(value); });
  [1, 1, 0, 1].forEach((value, index) => { matrixBInputs[index].value = String(value); });
  state.order = "AB";
  state.systemStep = 0;
  [1, 3, 1, 0.5].forEach((value, i) => { projectionInputs[i].value = String(value); });
  state.fitPoints = defaultSamples.map((point) => point.map(String));
  renderFitRows();
  [1, 1, 3, 1, -1, 1].forEach((value, index) => { systemInputs[index].value = String(value); });
  [1, 0, 0, 1].forEach((value, index) => { basisInputs[index].value = String(value); });
  state.basisPreset = "standard";
  state.coordinateDraft = false;
  select("#basis-show-map").checked = false;
  select("#show-grid").checked = true;
  select("#show-original").checked = true;
  state.preset = "identity";
  state.progress = 1;
  setError();
  if (state.runtime) choose("identity"); else render();
});
select("#play").addEventListener("click", togglePlayback);
select("#progress").addEventListener("input", (event) => { stop(); cancelDrag(); refresh({ progress: Number(event.target.value) }); });
select("#rewind").addEventListener("click", () => { stop(); cancelDrag(); refresh({ progress: 0 }); });
function fitVectors() {
  stop();
  cancelDrag();
  const scene = state.scene;
  const combination = scene.combination;
  const change = scene.basis_change;
  const points = state.mode === "projection" ? [scene.projection.vector, scene.projection.direction, ...(scene.projection.available ? [scene.projection.projected] : [])] : state.mode === "least_squares" ? [...scene.fit.points, ...scene.fit.points.map(([x], i) => [x, scene.fit.predicted[i]])] : state.mode === "system" ? [scene.system.solution ?? [0, 0]] : state.mode === "basis"
    ? [scene.vector, change.p, change.q, ...(change.components ?? []), ...(select("#basis-show-map").checked && change.comparison.available ? [change.comparison.transformed_vector] : [])]
    : state.mode === "combination"
    ? [combination.u, combination.w, combination.first, combination.second, combination.result]
    : [scene.vector, scene.target_vector, ...scene.basis, ...scene.target_matrix[0].map((_, index) => scene.target_matrix.map((row) => row[index])), ...(scene.square ?? []), scene.target_matrix.map((row) => row[0] + row[1]), ...(scene.journey ? [scene.journey.middle_vector, ...(scene.journey.first_matrix ? [0, 1].map((index) => scene.journey.first_matrix.map((row) => row[index])) : [])] : [])];
  const maxX = Math.max(1, ...points.map(([x]) => Math.abs(x)));
  const maxY = Math.max(1, ...points.map(([, y]) => Math.abs(y)));
  const oldScale = state.scale;
  state.scale = Math.min(62, 280 / maxX, 190 / maxY);
  if (!refresh()) { state.scale = oldScale; refresh(); }
}
select("#fit").addEventListener("click", fitVectors);
select("#fit-combination").addEventListener("click", fitVectors);
select("#fit-basis").addEventListener("click", fitVectors);
select("#fit-system").addEventListener("click", fitVectors);
select("#fit-projection").addEventListener("click", fitVectors);
select("#fit-data").addEventListener("click", fitVectors);
const svg = select("#plane");
function updateDragPoint(point) {
  const origin = state.dragOrigin;
  const raw = point.map((value, index) => origin.vector[index] + value - origin.point[index]);
  const result = snapDraggedVector(svg, raw, state.scale, state.snap);
  state.snap = result.snap;
  state.pendingPoint = result.vector;
}
svg.addEventListener("pointerdown", (event) => {
  const key = event.target.dataset.vector;
  if (!key || !state.runtime || state.invalid || state.pointer !== null || (event.pointerType === "mouse" && event.button !== 0)) return;
  event.preventDefault();
  stop();
  state.pointer = event.pointerId;
  state.dragOrigin = { key, x: event.clientX, y: event.clientY, point: clientToVector(svg, event.clientX, event.clientY, state.scale), vector: [...sceneVector(key)] };
  state.dragMoved = false;
  state.snap = null;
  svg.setPointerCapture(event.pointerId);
  render();
});
svg.addEventListener("pointermove", (event) => {
  if (event.pointerId !== state.pointer) return;
  const origin = state.dragOrigin;
  if (!state.dragMoved && Math.hypot(event.clientX - origin.x, event.clientY - origin.y) < 3) return;
  state.dragMoved = true;
  const point = clientToVector(svg, event.clientX, event.clientY, state.scale);
  if (!point || !origin.point) return;
  updateDragPoint(point);
  if (!state.dragFrame) state.dragFrame = requestAnimationFrame(flushDrag);
});
svg.addEventListener("pointerup", (event) => {
  if (event.pointerId !== state.pointer) return;
  if (state.dragMoved) {
    const point = clientToVector(svg, event.clientX, event.clientY, state.scale);
    const origin = state.dragOrigin;
    if (point && origin.point) updateDragPoint(point);
    cancelAnimationFrame(state.dragFrame);
    flushDrag();
  }
  cancelDrag();
});
svg.addEventListener("pointercancel", cancelDrag);
svg.addEventListener("lostpointercapture", () => { if (state.pointer !== null) cancelDrag(); });
svg.addEventListener("keydown", (event) => {
  const key = event.target.dataset.vector;
  if (!key || state.invalid || !state.runtime) return;
  const directions = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] };
  const direction = directions[event.key];
  if (!direction) return;
  event.preventDefault();
  stop();
  const vector = sceneVector(key);
  moveVector(vector.map((value, index) => value + direction[index] * (event.shiftKey ? 1 : 0.1)), key);
});
document.addEventListener("visibilitychange", () => { if (document.hidden) { stop(); cancelDrag(); render(); } });
reducedMotion.addEventListener("change", () => { stop(); render(); });
window.addEventListener("resize", draw);
select("#retry").addEventListener("click", start);
renderFitRows();
renderMode();
render();
start();
