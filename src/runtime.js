const baseURL = "https://cdn.jsdelivr.net/pyodide/v314.0.8/full/";
let pendingRuntime;

function loadScript() {
  if (globalThis.loadPyodide) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = `${baseURL}pyodide.js`;
    script.onload = resolve;
    script.onerror = () => { script.remove(); reject(new Error("Python loader unavailable")); };
    document.head.append(script);
  });
}

async function initialize() {
  await loadScript();
  const [runtime, response, mathResponse] = await Promise.all([
    globalThis.loadPyodide({ indexURL: baseURL }),
    fetch(new URL("./python/core.py", import.meta.url)),
    fetch(new URL("./python/lab_math.py", import.meta.url)),
  ]);
  if (!response.ok) throw new Error(`Python source: ${response.status}`);
  if (!mathResponse.ok) throw new Error(`Python mathematics: ${mathResponse.status}`);
  runtime.FS.writeFile("lab_math.py", await mathResponse.text());
  await runtime.runPythonAsync(await response.text());
  return runtime;
}

export async function connectPython() {
  pendingRuntime ??= initialize().catch((error) => { pendingRuntime = undefined; throw error; });
  return pendingRuntime;
}

export function calculateScene(runtime, request) {
  runtime.globals.set("scene_request", JSON.stringify(request));
  return JSON.parse(runtime.runPython("evaluate_json(scene_request)"));
}
