export function createWorkspaceLayout({ document, media, beforeChange, afterChange }) {
  const select = (selector) => document.querySelector(selector);
  const examples = [
    ["#presets", "变换预设", ["transform", "area", "eigen", "compose", "inverse", "basis"]],
    ["#basis-presets", "坐标基", ["basis"]],
    ["#basis-diagonal-example", "矩阵表示", ["basis"]],
    ["#composition-example", "复合示例", ["compose"]],
    ["#inverse-example", "恢复示例", ["inverse"]],
    ["#projection-presets", "投影示例", ["projection"]],
    ["#system-presets", "方程组示例", ["system"]],
    ["#fit-presets", "拟合示例", ["least_squares"]],
  ];
  const results = ["#transform-result", "#combination-result", "#analysis-card", "#eigen-card", "#basis-map-card", "#composition-result", "#inverse-card", "#elimination-card", "#projection-result", "#least-squares-result"];
  const records = [...examples.map(([id]) => id), ...results, ".canvas-readout", "#playback", "#observation"].map((id) => {
    const node = select(id);
    const anchor = document.createElement("span");
    anchor.hidden = true;
    anchor.dataset.layoutAnchor = id;
    node.before(anchor);
    return {id, node, anchor};
  });
  let currentMode;
  let libraryTab = "modules";
  let dockTab = "results";
  const record = (id) => records.find((item) => item.id === id);
  const restore = () => records.forEach(({node, anchor}) => anchor.after(node));

  function showLibrary() {
    select("#module-library").hidden = media.matches && libraryTab !== "modules";
    select("#example-library").hidden = !media.matches || libraryTab !== "examples";
    document.querySelectorAll("[data-library-tab]").forEach((button) => button.setAttribute("aria-pressed", String(button.dataset.libraryTab === libraryTab)));
  }

  function showDock() {
    select("#dock-main").hidden = dockTab !== "results";
    select("#dock-explanation").hidden = dockTab !== "explanation";
    document.querySelectorAll("[data-dock-tab]").forEach((button) => button.setAttribute("aria-pressed", String(button.dataset.dockTab === dockTab)));
  }

  function sync(mode) {
    const changed = mode !== currentMode;
    currentMode = mode;
    restore();
    select("#example-content").replaceChildren();
    document.body.dataset.layout = media.matches ? "editor" : "page";
    select("#process-dock").hidden = !media.matches;
    if (media.matches) {
      const active = examples.filter(([, , modes]) => modes.includes(mode));
      const prioritized = [...active.filter(([id]) => id !== "#presets"), ...active.filter(([id]) => id === "#presets")];
      for (const [id, title] of prioritized) {
        const group = document.createElement("section");
        group.className = "example-group";
        const heading = document.createElement("h2");
        heading.textContent = title;
        group.append(heading, record(id).node);
        select("#example-content").append(group);
      }
      const count = select("#example-content").querySelectorAll("button").length;
      select("#example-count").textContent = String(count);
      select("#example-empty").hidden = count > 0;
      select("#example-module-name").textContent = select("#workspace-title").textContent;
      results.forEach((id) => select("#dock-results").append(record(id).node));
      select("#dock-summary").append(record(".canvas-readout").node);
      select("#dock-transport").append(record("#playback").node);
      select("#dock-explanation").append(record("#observation").node);
      if (changed) {
        dockTab = "results";
        select("#dock-results").scrollTop = 0;
        select("#dock-results").scrollLeft = 0;
        select("#dock-transport").scrollTop = 0;
      }
    }
    showLibrary();
    showDock();
  }

  function update() {
    const playback = !select("#playback").hidden;
    select("#dock-main").dataset.playback = String(playback);
    select("#dock-transport").hidden = !playback;
  }

  document.querySelectorAll("[data-library-tab]").forEach((button) => button.addEventListener("click", () => {
    libraryTab = button.dataset.libraryTab;
    showLibrary();
  }));
  document.querySelectorAll("[data-dock-tab]").forEach((button) => button.addEventListener("click", () => {
    dockTab = button.dataset.dockTab;
    showDock();
  }));
  media.addEventListener("change", () => {
    beforeChange();
    sync(currentMode);
    update();
    afterChange();
  });
  return {sync, update, get desktop() { return media.matches; }};
}
