import { app } from "../../scripts/app.js";
import { api } from "../../scripts/api.js";

const widgetName = "ming_layer_launcher";
const statuses = new Map();
let lastStatus = "";
const launcherLanguage=()=>{
  let choice="auto";
  try { choice=JSON.parse(localStorage.getItem("ming-layer-options") || "{}")?.language || "auto"; } catch {}
  const locale=choice==="auto"?app.ui.settings.getSettingValue("Comfy.Locale"):choice;
  return /^ja(?:[-_]|$)/i.test(locale || "en")?"ja":"en";
};
const channel = new BroadcastChannel("ming-layer-status");
channel.onmessage = ({ data }) => {
  if (typeof data !== "string") return;
  lastStatus = data;
  for (const status of statuses.values()) status.textContent = data;
};

function install(node) {
  if (node.type !== "MingLayerStudio" && node.comfyClass !== "MingLayerStudio") return;
  if (node.widgets?.some(widget => widget.name === widgetName)) return;

  const panel = document.createElement("div");
  panel.style.cssText = "display:flex;flex-direction:column;gap:5px;width:100%;box-sizing:border-box;padding:3px 8px;font:13px sans-serif";
  const launch = document.createElement("button");
  launch.type = "button";
  const updateLanguage=()=>{
    const ja=launcherLanguage()==="ja";
    launch.textContent=ja?"Ming Layer Splitter を開く":"Open Ming Layer Splitter";
    if(!lastStatus) status.textContent=ja?"待機中":"Ready";
  };
  launch.style.cssText = "min-height:25px;cursor:pointer;border:1px solid var(--border-color,#666);border-radius:4px;background:var(--comfy-input-bg,#242424);color:var(--input-text,#eee)";
  launch.onclick = () => window.open(api.apiURL("/ming-layer/"), "MingLayerSplitter");
  const status = document.createElement("div");
  status.setAttribute("role", "status");
  status.textContent = lastStatus;
  updateLanguage();
  window.addEventListener("focus",updateLanguage);
  window.addEventListener("storage",updateLanguage);
  app.ui.settings.addEventListener("Comfy.Locale.change",updateLanguage);
  status.style.cssText = "flex:none;line-height:18px;padding:2px 7px;background:var(--comfy-input-bg,#242424);color:var(--input-text,#eee);overflow:hidden;text-overflow:ellipsis;white-space:nowrap";
  panel.append(launch, status);
  const widget = node.addDOMWidget(widgetName, "ming-layer-launcher", panel, {
    serialize: false, hideOnZoom: false, getMinHeight: () => 84, getMaxHeight: () => 84
  });
  widget.serialize = false;
  if (!statuses.has(node)) {
    const removed = node.onRemoved;
    node.onRemoved = function (...args) {
      window.removeEventListener("focus",updateLanguage);
      window.removeEventListener("storage",updateLanguage);
      app.ui.settings.removeEventListener("Comfy.Locale.change",updateLanguage);
      statuses.delete(this);
      return removed?.apply(this, args);
    };
  }
  statuses.set(node, status);
  channel.postMessage({ query: true });
  node.setSize([Math.max(300,node.size[0]), Math.max(92,node.size[1])]);
  node.setDirtyCanvas(true, true);
}

app.registerExtension({
  name: "ming.layer.splitter",
  setup() {
    app.ui.settings.addEventListener("Comfy.Locale.change",({detail})=>{
      channel.postMessage({locale:detail.value});
    });
  },
  nodeCreated: install,
  loadedGraphNode: install,
  afterConfigureGraph() {
    for (const node of app.graph?._nodes ?? []) install(node);
  }
});
