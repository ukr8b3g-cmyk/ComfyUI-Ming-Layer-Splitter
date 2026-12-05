import { viewport } from "./viewport.js";

const $ = id => document.getElementById(id);
const endpoint = path => new URL("../" + path, location.href);
const channel = new BroadcastChannel("ming-layer-status");
let source, sourceKey, job, current, selected = -1, original = true, drawing = false;
let loadVersion = 0, uploading = false, exporting = false, template;
let boxes = [], history = [];
let historyLimit=12;
let useCutout=false, maskFile="", tempResults=false;
let fgVersion=0, fgPreview=null, fgMask=null, fgBusy=false, fgMessage="", fgError="";
let undoBusy=false;
// Scope the workspace to this installation and ComfyUI user. Images stay in ComfyUI.
const appPath=location.pathname.replace(/(?:api\/)?ming-layer\/?$/, "");
let workspaceKey, saved;
try {
  workspaceKey="ming-layer-workspace:"+appPath+":"+(localStorage.getItem("Comfy.userId") || "default");
  saved=JSON.parse(localStorage.getItem(workspaceKey) || "null");
} catch {}
let restoring=!!saved, lastSnapshot;
const client=saved?.job?.client || (crypto.randomUUID?.() ?? String(Date.now()) + Math.random());
const prefsKey = "ming-layer-options";
let prefs = {};
try { prefs = JSON.parse(localStorage.getItem(prefsKey) || "{}") || {}; } catch {}
// Ming-Image process_ratio tables: aspect ratio, height, width.
const buckets512 = [
  [0.25,256,1024], [0.26,256,992], [0.27,256,960], [0.28,256,928], [0.32,288,896],
  [0.33,288,864], [0.35,288,832], [0.4,320,800], [0.42,320,768], [0.48,352,736],
  [0.5,352,704], [0.52,352,672], [0.5455,384,704], [0.57,384,672], [0.6,384,640],
  [0.65,416,640], [0.68,416,608], [0.72,416,576], [0.78,448,576], [0.82,448,544],
  [0.88,480,544], [0.94,480,512], [1.0,512,512], [1.07,512,480], [1.13,544,480],
  [1.21,544,448], [1.29,576,448], [1.38,576,416], [1.46,608,416], [1.5385,640,416],
  [1.67,640,384], [1.75,672,384], [1.8333,704,384], [2.0,704,352], [2.09,736,352],
  [2.4,768,320], [2.5,800,320], [2.89,832,288], [3.0,864,288], [3.11,896,288],
  [3.62,928,256], [3.75,960,256], [3.88,992,256], [4.0,1024,256]
];
const buckets1024 = [
  [0.25,512,2048], [0.26,512,1984], [0.27,512,1920], [0.28,512,1856], [0.32,576,1792],
  [0.33,576,1728], [0.35,576,1664], [0.4,640,1600], [0.42,640,1536], [0.48,704,1472],
  [0.5,704,1408], [0.52,704,1344], [0.5581,768,1376], [0.5625,720,1280], [0.5647,768,1360],
  [0.57,768,1344], [0.6,768,1280], [0.622,816,1312], [0.625,800,1280], [0.65,832,1280],
  [0.6582,832,1264], [0.6667,832,1248], [0.6709,848,1264], [0.68,832,1216], [0.7013,864,1232],
  [0.72,832,1152], [0.7467,896,1200], [0.75,864,1152], [0.7568,896,1184], [0.78,896,1152],
  [0.8,896,1120], [0.8056,928,1152], [0.82,896,1088], [0.88,960,1088], [0.94,960,1024],
  [0.9846,1024,1040], [1.0,1024,1024], [1.07,1024,960], [1.13,1088,960], [1.21,1088,896],
  [1.2414,1152,928], [1.25,1120,896], [1.2807,1168,912], [1.29,1152,896], [1.3333,1152,864],
  [1.3393,1200,896], [1.38,1152,832], [1.46,1216,832], [1.4906,1264,848], [1.5,1248,832],
  [1.6,1280,800], [1.67,1280,768], [1.75,1344,768], [1.7708,1360,768], [1.7778,1280,720],
  [2.0,1408,704], [2.09,1472,704], [2.4,1536,640], [2.5,1600,640], [2.89,1664,576],
  [3.0,1728,576], [3.11,1792,576], [3.62,1856,512], [3.75,1920,512], [3.88,1984,512],
  [4.0,2048,512]
];
function workingSize(img) {
  if ($("resolution").value === "original") {
    return [img.width,img.height].map(n=>Math.ceil(n/16)*16);
  }
  const buckets=$("resolution").value==="512" ? buckets512 : buckets1024;
  const ratio=img.height/img.width;
  const [,h,w]=buckets.reduce((best,next)=>Math.abs(next[0]-ratio)<Math.abs(best[0]-ratio)?next:best);
  return [w,h];
}
const optionIds = ["theme","resolution","steps","cfg","seed","random","language","unet","clip","vae","fgKeep","fgModel","outputFolder","autosaveCutout","autosave"];
for (const id of optionIds.filter(id=>!["unet","clip","vae"].includes(id))) {
  if (prefs[id] !== undefined) {
    if ($(id).type === "checkbox") $(id).checked = prefs[id]; else $(id).value = prefs[id];
  }
}
if (!$("fgModel").value) $("fgModel").value="base";
document.documentElement.dataset.theme = $("theme").value;
function remember() {
  for (const id of optionIds) {
    if ($(id).tagName === "SELECT" && !$(id).options.length) continue;
    prefs[id] = $(id).type === "checkbox" ? $(id).checked : $(id).value;
  }
  document.documentElement.dataset.theme = $("theme").value;
  try { localStorage.setItem(prefsKey,JSON.stringify(prefs)); } catch {}
}
optionIds.forEach(id=>$(id).addEventListener("change",remember));
const stepPresets=[["stepsStandard",12],["stepsFast",8]];
function updateStepPreset(){
  const currentSteps=$("steps").valueAsNumber;
  for(const [id,steps] of stepPresets){
    $(id).setAttribute("aria-pressed",String(currentSteps===steps));
  }
}
for(const [id,steps] of stepPresets){
  $(id).onclick=()=>{
    $("steps").value=String(steps);
    updateStepPreset();
    remember();
  };
}
$("steps").addEventListener("input",updateStepPreset);
updateStepPreset();

const english = {
  "ショートカット":"Keyboard shortcuts",
  "背景削除後の画像を自動保存":"Auto-save background cutout",
  "全レイヤーを自動保存":"Auto-save all layers",
  "前のレイヤー":"Previous layer", "次のレイヤー":"Next layer",
  "選択レイヤーの表示切替":"Toggle selected layer visibility",
  "プレビューを移動":"Pan preview",
  "パネルを閉じる":"Close panel",
  "出力フォルダー":"Output folder",
  "PNGの自動保存とWebP・PSDの書き出しに使います。空欄ならComfyUIの出力先直下に保存します。既存のサブフォルダーも指定できます。":"Used for PNG auto-save and WebP and PSD exports. Leave blank for the ComfyUI output directory, or enter an existing subfolder.",
  "ComfyUIの出力先にあるフォルダーを指定してください。":"Choose an existing folder inside the ComfyUI output directory.",
  "元に戻す":"Undo","やり直す":"Redo","背景削除モデル":"Background removal model",
  "モデルを削除":"Delete model",
  "モデルファイルを削除しますか？":"Delete this model file?","同じファイルを使う他のツールにも影響します。":"This also affects other tools using this file.",
  "BEN3の実行に必要なパッケージを専用環境にインストールします。":"Install the packages needed for BEN3 in a dedicated environment.",
  "ダウンロードを開始しました":"Downloads requested",
  "自動保存（透過PNG）":"Auto-save as PNG",
  "背景削除後の画像":"Background cutout",
  "編集を復元できません":"Could not restore edit",
  "前回の切り抜きがありません。背景を削除してください。":"Previous cutout unavailable. Click Remove Background to recreate it.",
  "切り抜きの自動保存に失敗しました":"Could not auto-save cutout",
  "透過PNGを作成できません":"Could not encode transparent PNG",
  "ComfyUIの出力フォルダーに保存します":"Save to the ComfyUI output folder",
  "自動保存しました":"Auto-saved",
  "背景処理":"Background removal","オフ":"Off","背景処理 · InSPyReNet":"Background removal · InSPyReNet",
  "元の背景もレイヤーとして使う場合は、背景処理をオフにしてください。":"Keep background removal off to split the original background into a layer.",
  "モデルの保持":"Model memory","処理後に解放":"Release after use","次回まで保持":"Keep loaded","今すぐ解放":"Unload now",
  "確認中":"Checking","未配置":"Not installed","使用可能":"Ready","読み込み済み":"Loaded","ダウンロード中":"Downloading",
  "前景を抽出中":"Extracting foreground","背景削除後":"Cutout","背景を削除":"Remove Background",
  "元の背景も分ける場合は「元画像」を選んでください。":"Choose Original to include the original background in the split.",
  "背景を削除しました":"Background removed","履歴の画像が見つかりません":"History image is no longer available",
  "実行環境が必要です":"Runtime required","準備する":"Set up","初回の準備が必要です":"First-time setup required",
  "背景処理の初回準備を開始しますか？":"Set up background removal?",
  "モデルをダウンロード":"Download model",
  "InSPyReNetの公式パッケージ transparent-background を専用環境にインストールします。":"Install the official InSPyReNet package transparent-background in a dedicated environment.",
  "実行環境を準備中…":"Setting up runtime…",
  "ダウンロードしますか？":"Download this model?","画像を選んでください。":"Choose an image.",
  "結果を読み込めません":"Could not load result", "作業を復元できません":"Could not restore workspace",
  "作業状態を保存できません":"Could not save workspace",
  "背景に残すもの":"Background contents", "例：壁と床、床に落ちる影":"Example: the wall, floor and cast shadow",
  "レイヤーに分ける":"Split Layers",
  "拡大":"Zoom in", "縮小":"Zoom out", "等倍":"100%", "等倍表示（1）":"Actual size (1)",
  "人物と背景の例（2枚）": "Person and background (2 layers)",
  "人物のパーツ（5枚）": "Character parts (5 layers)",
  "前髪・後ろ髪（6枚）": "Front and back hair (6 layers)",
  "Live2D向け（11枚）": "Live2D (11 layers)",
  "画像別の指示を作る": "Plan layers for a specific image",
  "画像を読めるモデルに、元画像とこの指示文を渡します。返ってきたレイヤー指定を上の欄に貼り付けてください。": "Give the source image and this prompt to a vision model, then paste its layer specification into the instructions above.",
  "指示文を保存 (.txt)": "Save planning prompt (.txt)",
  "画像を変更": "Change image",
  "レイヤー数": "Layers",
  "分け方を指定": "Layer instructions",
  "設定": "Settings",
  "分け方の指示": "Instructions",
  "PSDを軽量化": "Compact PSD",
  "ごく薄い透明画素を取り除き、レイヤーの位置を保って保存します。": "Removes near-transparent pixels and preserves layer positions.",
  "例：人物、見出し、背景": "Example: person, headline, background",
  "枠を描く": "Draw box",
  "残りを背景にする": "Use the rest as background",
  "元画像": "Original",
  "分解結果": "Result",
  "選択範囲を色表示": "Highlight selected layer",
  "画像プレビュー": "Image preview",
  "画像をドロップ": "Drop an image",
  "またはクリックして選択": "or click to choose",
  "全体表示（F）": "Fit to view (F)",
  "全体表示": "Fit",
  "透過部分の背景": "Transparency background",
  "市松": "Checkerboard",
  "白": "White",
  "黒": "Black",
  "レイヤー": "Layers",
  "分解履歴": "Run history",
  "書き出し形式": "Export format",
  "透過PNG": "PNG (alpha)",
  "透過WebP": "WebP (alpha)",
  "対象": "Export range",
  "すべてのレイヤー": "All layers",
  "選択したレイヤー": "Selected layers",
  "書き出し": "Export",
  "画像を選んでください": "Choose an image",
  "停止": "Stop",
  "閉じる": "Close",
  "外観": "Appearance",
  "ダーク": "Dark",
  "ライト": "Light",
  "言語": "Language",
  "自動": "Auto",
  "分解設定": "Sampling",
  "ステップ数": "Steps",
  "標準 12": "Standard 12",
  "高速 8": "Fast 8",
  "シード": "Seed",
  "毎回ランダム": "Randomize each run",
  "モデル": "Models",
  "本体": "Diffusion model",
  "テキストエンコーダー": "Text encoder",
  "処理解像度": "Resolution",
  "オリジナル": "Original size",
  "処理サイズ": "Processing",
  "結果": "Result",
  "処理の進み具合": "Run progress",
  "待機中": "Queued",
  "分解中": "Splitting",
  "分解完了": "Finished",
  "分解完了（履歴から表示）": "Finished (see run history)",
  "保存中": "Preparing output",
  "枚": " layers",
  "枠": "Box",
  "対象名": "Object name",
  "削除": "Remove",
  "モデルを選択": "Choose a model",
  "画像を読み込みました": "Image loaded",
  "画像を読み込めません": "Could not load image",
  "背景": "Background",
  "シードは符号なし64ビット整数を入力してください。": "Enter an unsigned 64-bit seed.",
  "設定で使用するモデルを選択してください。": "Choose the models in Settings.",
  "指定した対象数に合わせてレイヤー数を増やしてください。": "Increase the layer count to include every selected object.",
  "接続待ち　分解履歴を再確認します": "Reconnecting to check run history",
  "停止しました。": "Stopped.",
  "処理が停止しました。": "The run stopped.",
  "結果の枚数が一致しません。": "The number of output layers did not match the request.",
  "レイヤーの寸法が一致しません。": "The layer dimensions do not match.",
  "キューと履歴に対象の処理がありません。": "This job is missing from the queue and history.",
  "キューへ送信中": "Submitting",
  "書き出しました": "Exported",
  "書き出しエラー": "Export failed",
  "WebP・PSDを出力先に保存するにはComfyUIを再起動してください。": "Restart ComfyUI to save WebP and PSD files to its output folder.",
  "初期化エラー": "Initialization failed",
  "設定値を確認してください": "Check this setting",
  "レイヤー数の指定が一致しません。": "The layer counts in the instructions disagree."
};
let hostLocale="en";
function language() {
  const choice=$("language").value;
  return choice==="auto" ? (/^ja(?:[-_]|$)/i.test(hostLocale)?"ja":"en") : choice;
}
function t(ja) { return language()==="en" ? english[ja] ?? ja : ja; }
const labels=[];
const walker=document.createTreeWalker(document.body,NodeFilter.SHOW_TEXT);
while(walker.nextNode()) {
  const node=walker.currentNode, raw=node.data, ja=raw.trim();
  if(Object.hasOwn(english,ja)) labels.push(()=>{node.data=raw.replace(ja,t(ja));});
}
for(const el of document.querySelectorAll("[aria-label],[title],[placeholder]")) {
  for(const attr of ["aria-label","title","placeholder"]) {
    const ja=el.getAttribute(attr);
    if(Object.hasOwn(english,ja)) labels.push(()=>el.setAttribute(attr,t(ja)));
  }
}
let statusKey="画像を選んでください", statusDetail="";
function status(message,detail="") {
  statusKey=message; statusDetail=detail;
  let suffix=detail;
  if(typeof detail==="number")suffix=String(detail)+t("枚");
  else if(detail && typeof detail.count==="number"){
    suffix=[detail.count+t("枚"),detail.folder].filter(Boolean).join(" · ");
  }
  const value=[t(message),suffix].filter(Boolean).join("  ");
  if($("status").textContent!==value) {
    $("status").textContent=value; channel.postMessage(value);
  }
}
function localize() {
  document.documentElement.lang=language();
  labels.forEach(update=>update());
  renderShortcuts();
  for(const id of ["unet","clip","vae"]) if($(id).options.length) $(id).options[0].text=t("モデルを選択");
  status(statusKey,statusDetail);
  renderHistory();renderLayers();renderBoxes();refresh();
  if($("fgSettings").open)refreshForegroundSettings();
}
$("language").addEventListener("change",localize);
channel.onmessage = ({data})=>{
  if(data?.query) channel.postMessage($("status").textContent);
  if(typeof data?.locale==="string" && hostLocale!==data.locale) {
    hostLocale=data.locale;
    if($("language").value==="auto") localize();
  }
};
async function request(url, options) {
  const response = await fetch(url,options);
  if (!response.ok) {
    const msg=await response.text();
    try {
      const data=JSON.parse(msg);
      throw new Error([data.error?.message,...Object.values(data.node_errors || {}).flatMap(n=>n.errors.map(err=>err.details || err.message))].filter(Boolean).join(" ／ ") || msg);
    } catch (e) { throw e instanceof SyntaxError ? new Error(msg || response.statusText) : e; }
  }
  return response;
}
const read = async path => (await request(endpoint(path))).json();
const post = (path,body) => request(endpoint(path),{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});
async function saveFolder(value){
  if(!value.trim())return "";
  try{return (await (await post("ming-layer/output-folder",{folder:value})).json()).folder;}
  catch{throw new Error(t("ComfyUIの出力先にあるフォルダーを指定してください。"));}
}
$("outputFolder").addEventListener("change",async()=>{
  const field=$("outputFolder"), feedback=$("folderStatus"), value=field.value;
  try{
    const folder=await saveFolder(value);
    if(field.value!==value)return;
    field.removeAttribute("aria-invalid");
    feedback.hidden=true;
    field.value=folder;
    remember();
  }catch(error){
    if(field.value!==value)return;
    field.setAttribute("aria-invalid","true");
    feedback.textContent=error.message;
    feedback.hidden=false;
  }
});

function image(url) {
  const img=new Image(); img.src=url;
  return img.decode().then(()=>img).catch(async error=>{
    if(url instanceof URL){
      const response=await fetch(url,{method:"HEAD",cache:"no-store"});
      if(response.status===404)throw Object.assign(new Error(t("履歴の画像が見つかりません")+" · "+url.searchParams.get("filename")),{status:404});
    }
    throw error;
  });
}
function viewURL(ref) {
  const url=endpoint("view");
  for (const key of ["filename","subfolder","type"]) url.searchParams.set(key,ref[key] || "");
  return url;
}
function loadSource(key) {
  const cut=key.lastIndexOf("/");
  return image(viewURL({type:"input",filename:key.slice(cut+1),subfolder:key.slice(0,Math.max(0,cut))}));
}
const fgPost=(action,options)=>post("ming-layer/foreground/"+action,options);
const modelName=mode=>mode==="ben3"?"BEN3":"InSPyReNet Base";
async function modelInfo(mode){
  return (await fgPost("status",{mode})).json();
}
let settingsVersion=0;
async function refreshForegroundSettings(){
  const version=++settingsVersion, mode=$("fgModel").value;
  for(const id of ["fgDelete","fgUnload","fgSetup"]) $(id).disabled=true;
  $("fgModels").textContent=t("確認中");
  try{
    const model=await modelInfo(mode);
    if(version!==settingsVersion)return;
    $("fgModels").textContent=modelName(mode)+" · "+t(model.loaded===mode?"読み込み済み":!model.available?"未配置":model.runtime_ready?"使用可能":"実行環境が必要です");
    if(fgError)$("fgModels").textContent+=" · "+fgError;
    $("fgDelete").disabled=fgBusy || !model.installed;
    $("fgSetup").disabled=fgBusy || (model.available && model.runtime_ready);
    $("fgUnload").disabled=fgBusy || !model.loaded;
  }catch(e){if(version===settingsVersion)$("fgModels").textContent=e.message;}
}
function foregroundCutout(img,mask){
  const canvas=document.createElement("canvas");
  canvas.width=img.width;canvas.height=img.height;
  const ctx=canvas.getContext("2d",{willReadFrequently:true});
  ctx.drawImage(mask,0,0,canvas.width,canvas.height);
  const alpha=ctx.getImageData(0,0,canvas.width,canvas.height).data;
  ctx.clearRect(0,0,canvas.width,canvas.height);
  ctx.drawImage(img,0,0);
  const pixels=ctx.getImageData(0,0,canvas.width,canvas.height);
  // The server mask already includes any original transparency.
  for(let i=0;i<alpha.length;i+=4)pixels.data[i+3]=alpha[i];
  ctx.putImageData(pixels,0,0);
  return canvas;
}
async function cutoutFromMask(img,blob){
  const bitmap=await createImageBitmap(blob);
  try{return foregroundCutout(img,bitmap);}
  finally{bitmap.close();}
}
function resetForeground(){
  ++fgVersion; fgPreview=null; fgMask=null; maskFile=""; useCutout=false; fgBusy=false; fgMessage=""; fgError="";
}
const undoStack=[], redoStack=[];
function recordEdit(undo,redo){
  undoStack.push({undo,redo});
  if(undoStack.length>8)undoStack.shift();
  redoStack.length=0;
}
async function applyEdit(back){
  const from=back?undoStack:redoStack, to=back?redoStack:undoStack;
  if(!from.length || undoBusy || fgBusy || job || uploading || restoring)return;
  const edit=from.at(-1);
  undoBusy=true;refresh();
  try{
    if(back)await edit.undo();else await edit.redo();
    if(from.at(-1)!==edit)return;
    from.pop();to.push(edit);
    workBefore=workValues();renderBoxes();renderLayers();saveWorkspace();
  }catch(error){status("編集を復元できません",error.message);}
  finally{undoBusy=false;refresh();}
}
$("undoEdit").onclick=()=>applyEdit(true);
$("redoEdit").onclick=()=>applyEdit(false);
function cutoutState(){
  // Keep the compressed mask in edit history, rather than a full-resolution canvas.
  return {blob:fgMask, mask:maskFile, active:useCutout, original, selected};
}
async function applyCutout(state){
  const token=fgVersion;
  const preview=state.blob?await cutoutFromMask(source,state.blob):null;
  if(token!==fgVersion)return;
  fgPreview=preview;fgMask=state.blob;maskFile=state.mask;useCutout=state.active;
  original=state.original;selected=state.selected;fgError="";fgMessage=useCutout?"背景を削除しました":"";
}
const cutoutFilename=key=>key.split("/").pop().replace(/\.[^.]+$/,"")+"-cutout.png";

async function autoSaveCutout(canvas,key,token,folder){
  try{
    const subfolder=await saveFolder(folder);
    const blob=await new Promise(resolve=>canvas.toBlob(resolve,"image/png"));
    if(!blob)throw new Error(t("透過PNGを作成できません"));
    if(token!==fgVersion)return;
    const form=new FormData();
    form.append("image",blob,cutoutFilename(key));
    form.append("type","output");
    if(subfolder)form.append("subfolder",subfolder);
    const saved=await (await request(endpoint("upload/image"),{method:"POST",body:form})).json();
    if(token===fgVersion){
      status("自動保存しました",[saved.subfolder,saved.name].filter(Boolean).join("/"));
    }
  }catch(e){
    if(token===fgVersion)status("切り抜きの自動保存に失敗しました",e.message);
  }
}

async function prepareForeground({setupOnly=false}={}){
  if(fgBusy)return;
  const previous=cutoutState(), token=++fgVersion;
  const mode=$("fgModel").value;
  const saveAfterRun=!setupOnly && $("autosaveCutout").checked;
  const outputFolder=$("outputFolder").value;
  fgMessage="確認中";fgError="";fgBusy=true;
  $("progress").removeAttribute("value");
  refresh();

  try{
    let meta=await modelInfo(mode);
    if(token!==fgVersion)return;
    if(!meta.available || !meta.runtime_ready){
      const actions=[];
      const needsDownload=!meta.available;
      if(!meta.runtime_ready)actions.push(t(mode==="ben3"?"BEN3の実行に必要なパッケージを専用環境にインストールします。":"InSPyReNetの公式パッケージ transparent-background を専用環境にインストールします。"));
      if(needsDownload)actions.push(t("モデルをダウンロード")+" · "+modelName(mode)+" · "+Math.round(meta.size/1e6)+" MB\n"+meta.path);
      if(!window.confirm(t("背景処理の初回準備を開始しますか？")+"\n\n"+actions.join("\n\n"))){
        fgMessage="";saveWorkspace();return;
      }
      if(!meta.runtime_ready){
        fgMessage="実行環境を準備中…";refresh();
        meta=await (await fgPost("setup",{mode,confirmed:true})).json();
        if(token!==fgVersion)return;
      }
      if(!meta.available){
        if(!needsDownload){fgMessage="初回の準備が必要です";return;}
        fgMessage="ダウンロード中";refresh();
        meta=await (await fgPost("download",{mode,confirmed:true})).json();
        if(token!==fgVersion)return;
      }
    }
    if(setupOnly || !source){fgMessage="使用可能";return;}
    fgMessage="前景を抽出中";refresh();
    const res=await fgPost("preview",{mode,image:sourceKey,keep:$("fgKeep").value==="keep"});
    const blob=await res.blob();
    if(token!==fgVersion)return;
    const cutout=await cutoutFromMask(source,blob);
    if(token!==fgVersion)return;
    const form=new FormData();
    form.append("image",blob,mode+"-"+sourceKey.split("/").pop()+".png");
    form.append("type","temp");form.append("subfolder","ming-layer-masks");
    const ref=await (await request(endpoint("upload/image"),{method:"POST",body:form})).json();
    if(token!==fgVersion)return;
    maskFile=[ref.subfolder,ref.name].filter(Boolean).join("/")+" [temp]";
    fgPreview=cutout;fgMask=blob;useCutout=true;
    original=true;selected=-1;renderLayers();
    const next=cutoutState();
    recordEdit(()=>applyCutout(previous),()=>applyCutout(next));
    fgMessage="背景を削除しました";
    if(saveAfterRun){
      refresh();
      await autoSaveCutout(fgPreview,sourceKey,token,outputFolder);
    }
  }catch(e){if(token===fgVersion){fgError=e.message;fgMessage="";}}
  finally{
    if(token===fgVersion){
      fgBusy=false;refresh();saveWorkspace();
      if($("fgSettings").open)refreshForegroundSettings();
    }
  }
}
$("fgPrepare").onclick=()=>prepareForeground();
$("fgModel").onchange=$("fgSetup").onclick=()=>prepareForeground({setupOnly:true});
$("fgDelete").onclick=async()=>{
  if(fgBusy)return;
  const mode=$("fgModel").value;
  fgBusy=true;refresh();
  try{
    const meta=await modelInfo(mode);
    if(meta.installed && window.confirm(t("モデルファイルを削除しますか？")+"\n"+modelName(mode)+"\n"+meta.path+"\n\n"+t("同じファイルを使う他のツールにも影響します。"))){
      await fgPost("delete",{mode,confirmed:true});fgMessage="";
    }
  }catch(e){fgError=e.message;}
  finally{fgBusy=false;refresh();await refreshForegroundSettings();}
};
$("fgSettings").ontoggle=()=>{if($("fgSettings").open)refreshForegroundSettings();};
$("fgUnload").onclick=async()=>{
  try{await fgPost("unload",{});await refreshForegroundSettings();}
  catch(e){$("fgModels").textContent=e.message;}
};
$("fgKeep").addEventListener("change",()=>{if($("fgKeep").value==="release")$("fgUnload").onclick();});
async function loadHistoryItem(item) {
  try{
    const img=item.source || (sourceKey===item.sourceKey && source ? source : await loadSource(item.sourceKey));
    const images=await Promise.all(item.layers.map(layer=>layer.image || image(viewURL(layer.ref))));
    item.source=img;
    item.layers.forEach((layer,i)=>{layer.image=images[i];});
  }catch(error){
    if(error.status===404){
      history=history.filter(h=>h.id!==item.id);
      renderHistory();
    }
    throw error;
  }
}
const view = viewport($("stage"),()=>({
  source:original && useCutout && fgPreview ? fgPreview : source, layers:current?.layers || [], original, selected, tint:$("tint").checked,
  back:$("back").value, boxes:$("spec").hidden ? [] : boxes, drawing
}),rect=>{
  const box={rect,name:""};
  recordEdit(()=>boxes.splice(boxes.indexOf(box),1),()=>boxes.push(box));
  boxes.push(box); renderBoxes(); drawMode(false);
},zoom=>{
  const ratio=original || !current ? 1 : source.width/current.layers[0].image.width;
  $("zoom").value=Math.round(zoom*ratio*100)+"%";
});
function drawMode(flag) {
  drawing=flag; $("boxMode").setAttribute("aria-pressed",String(flag));
  $("stage").style.cursor=flag?"crosshair":"";
  if (flag) original=true;
  refresh();
}
function renderBoxes() {
  syncInstructions();
  $("boxes").replaceChildren();
  boxes.forEach((box,i)=>{
    const label=document.createElement("label"); label.textContent=t("枠")+" "+(i+1)+" ";
    const input=document.createElement("input"); input.placeholder=t("対象名"); input.value=box.name;
    let nameBefore=box.name;
    input.onfocus=()=>{nameBefore=box.name;};
    input.oninput=()=>{box.name=input.value;};
    input.onchange=()=>{
      const before=nameBefore, after=box.name;
      if(before!==after)recordEdit(()=>{box.name=before;},()=>{box.name=after;});
      nameBefore=after;refresh();
    };
    const remove=document.createElement("button"); remove.textContent=t("削除"); remove.type="button";
    remove.onclick=()=>{recordEdit(()=>boxes.splice(i,0,box),()=>boxes.splice(i,1));boxes.splice(i,1);renderBoxes();refresh();};
    label.append(input,remove); $("boxes").append(label);
  });
}
function specifiedCounts(description) {
  return [...description.matchAll(/(?:^Number of layers:\s*|^Decompose this image into\s+)(\d+)\b/gim)].map(match=>Number(match[1]));
}
const instructionExamples=["personExample","characterExample","hairExample","live2dExample"];
function syncInstructions() {
  const text=$("description").value.trim(), counts=specifiedCounts(text);
  $("count").readOnly=counts.length>0;
  if(counts.length) $("count").value=counts[0];
  $("backgroundField").hidden=!$("background").checked;
}
$("description").addEventListener("input",syncInstructions);
$("background").addEventListener("change",syncInstructions);
$("personExample").onclick=()=>{
  $("description").value=[
    "Decompose this image into 2 layers with the following specifications:",
    "Number of layers: 2",
    "Layer 1: The entire person as one foreground element, including their hair, clothing, limbs, and anything they are holding.",
    "Layer 2: The remaining background."
  ].join("\n");
  syncInstructions();
};
const characterPlanner=`
Inspect the supplied image and write an English layer specification for Ming-Image Design Layer. Select the primary foreground character. Use only features actually visible in the image. Describe each target using its observed colors, shapes, boundaries and position. Assign each visible part to exactly one target. Keep the original pose and placement. Describe skin only where visible in the source.
Use these five groups in this comparison, in order:
1. Hair, head ornaments and held items (describe the complete item and attached strap if present).
2. Facial skin, features and ears, ending at the chin.
3. Visible skin below the face. Name the separate visible patches and where they meet fabric. Leave missing or fully covered parts out.
4. All worn garments and footwear. Name the actual upper and lower pieces, sleeves, cuffs, hems, trim, belts and legwear that are visible.
5. The rest of the scene. Describe its colors and objects, distant people and cast shadows when present.
Return just the two header lines and one English instruction per layer:
Decompose this image into 5 layers with the following specifications:
Number of layers: 5
Layer 1: ...
Layer 2: ...
Layer 3: ...
Layer 4: ...
Layer 5: ...
`.trim();
$("plannerDownload").href="data:text/plain;charset=utf-8,"+encodeURIComponent(characterPlanner+"\n");
function applyCharacterPlan(splitHair) {
  const parts=[
    splitHair ? "Front hair and ornaments. Only the bangs and locks that overlap the face or clothing, together with visible bows and head ornaments. Follow the foreground contours."
              : "Hair and objects. All visible hair, head ornaments and any item the main character holds, in their original positions.",
    "Face. The facial skin and features together, from the hairline to the chin, with the visible ears.",
    "Outfit. The visible fabric of the entire outfit, including the sleeves, lower garments, legwear and shoes that are present. The openings at the neck and wrists are transparent.",
    "Exposed skin below the chin. Only the separate visible patches of skin at the neck, arms, hands, legs or feet, in place on transparency. End each patch at the clothing edge."
  ];
  if(splitHair) parts.push("Back hair. The long hair behind the head, shoulders, torso and sleeves, following the length and color of each lock to its tips.");
  parts.push("Background. The complete setting and ground shadows behind the main character.");
  applyLayerPlan(parts);
}
function applyLayerPlan(parts) {
  $("description").value=[
    "Decompose this image into "+parts.length+" layers with the following specifications:",
    "Number of layers: "+parts.length,
    ...parts.map((part,i)=>`Layer ${i+1}: ${part}`)
  ].join("\n");
  syncInstructions();
}
$("characterExample").onclick=()=>applyCharacterPlan(false);
$("hairExample").onclick=()=>applyCharacterPlan(true);
$("live2dExample").onclick=()=>applyLayerPlan([
  "Front hair. Bangs and locks in front of the forehead, face or outfit. Put locks behind the head and shoulders in Back hair.",
  "Eyes. Both visible eyes with their irises, pupils, whites, highlights, eyelids and eyelashes.",
  "Eyebrows. The visible brows alone, with the surrounding skin in Face and neck.",
  "Mouth. The lips and visible mouth interior. Keep the nose and surrounding facial skin in Face and neck.",
  "Face and neck. The face base, nose, chin, ears and visible skin down to the neckline. Keep hair, eyes, eyebrows and mouth in their own layers.",
  "Topwear. The torso fabric, collar, chest trim and fastenings above the waist. Put sleeves with Arms and hands and keep the neck with Face and neck.",
  "Arms and hands. Both visible arms and hands, with any sleeves, cuffs and wristwear. Keep them at their source positions.",
  "Bottomwear. Visible skirt, shorts or trousers and waist trim. Keep legwear and shoes in Legs and footwear.",
  "Legs and footwear. Visible parts of both legs, any legwear and any shoes. Keep them at their source positions.",
  "Back hair. The locks behind the head, shoulders and outfit, with any ties attached to those locks.",
  "Background. The remaining scene behind the character, including its cast shadows. Split only parts visible in the input and leave layers for absent parts transparent."
]);
function toggleSpec() {
  $("spec").hidden=!$("spec").hidden;
  $("specButton").setAttribute("aria-expanded",String(!$("spec").hidden));
  drawMode(false);
}
$("specButton").onclick=toggleSpec; $("boxMode").onclick=()=>drawMode(!drawing);
$("settingsButton").onclick=()=>{
  const settings=$("settings");
  $("fgSettings").open=true;
  $("splitModels").open=true;
  settings.showModal();
  settings.scrollTop=0;
  refreshForegroundSettings();
};
$("resolution").addEventListener("change",refresh);
$("closeSettings").onclick=()=>$("settings").close();
$("closeSpec").onclick=()=>{toggleSpec();$("specButton").focus();};
$("closeWindow").onclick=()=>{
  saveWorkspace();
  // The launcher opens a script-owned child tab. Standalone bookmarks return to the editor.
  const editor=new URL(location.href);
  editor.pathname=editor.pathname.replace(/(?:api\/)?ming-layer\/?$/, "");
  editor.search=""; editor.hash="";
  if(window.opener || window.name==="MingLayerSplitter") {
    window.close();
    setTimeout(()=>{if(!window.closed)location.replace(editor.href);},150);
  } else location.replace(editor.href);
};
$("choose").onclick=$("dropHint").onclick=()=>$("file").click();
$("fit").onclick=view.fit;
$("zoomIn").onclick=()=>view.zoomBy(1.25);
$("zoomOut").onclick=()=>view.zoomBy(1/1.25);
$("actualSize").onclick=view.actualSize;
$("original").onclick=()=>{original=true;useCutout=false;selected=-1;renderLayers();refresh();};
$("cutout").onclick=()=>{original=true;useCutout=true;selected=-1;renderLayers();refresh();};
$("result").onclick=()=>{original=false;drawMode(false);};
$("tint").onchange=$("back").onchange=view.draw;

let modelsReady=false, compactPsdAvailable=false, outputExportAvailable=false;
async function init() {
  const graphResponse=await request("graph.json");
  tempResults=graphResponse.headers.get("X-Ming-Temp-Export")==="1";
  compactPsdAvailable=graphResponse.headers.get("X-Ming-Compact-PSD")==="1";
  outputExportAvailable=graphResponse.headers.get("X-Ming-Output-Export")==="1";
  // Older backends always save to output and can only export from that location.
  if(!tempResults){$("autosave").checked=true;$("autosave").disabled=true;}
  if(tempResults)historyLimit=Number(graphResponse.headers.get("X-Ming-History-Limit")) || historyLimit;
  template=await graphResponse.json();
  await Promise.all([["unet","1","unet_name"],["clip","23","clip_name"],["vae","14","vae_name"]].map(async ([id,n,key])=>{
    const node=template[n], info=await read("object_info/"+node.class_type);
    const spec=info[node.class_type].input.required[key];
    const names=Array.isArray(spec[0]) ? spec[0] : spec[1].options;
    const preferred=prefs[id] || node.inputs[key];
    const leaf=name=>name.split(/[\\/]/).pop();
    const matches=names.filter(name=>leaf(name)===leaf(preferred));
    const choice=names.includes(preferred)?preferred:matches.length===1?matches[0]:"";
    $(id).add(new Option(t("モデルを選択"),""));
    for(const name of names) $(id).add(new Option(name,name));
    $(id).value=choice;
  }));
  modelsReady=true;refresh();
}
function refresh() {
  $("dropHint").hidden=!!source;
  $("run").disabled=!source || !!job || uploading || restoring || !modelsReady || fgBusy || undoBusy;
  const message=fgMessage==="背景を削除しました" && !useCutout?"":fgMessage;
  $("fgState").hidden=!message && !fgError;
  $("fgState").textContent=fgError || t(message);
  $("fgPrepare").disabled=!source || !!job || fgBusy || undoBusy || uploading || restoring;
  $("cutout").disabled=!fgPreview;
  const locked=!!job || fgBusy || undoBusy || uploading || restoring;
  $("fgModel").disabled=locked;$("fgKeep").disabled=locked;
  if(fgBusy){
    for(const id of ["fgDelete","fgUnload","fgSetup"])$(id).disabled=true;
    if($("fgSettings").open)$("fgModels").textContent=fgError || t(fgMessage);
  }
  $("undoEdit").disabled=locked || !undoStack.length;
  $("redoEdit").disabled=locked || !redoStack.length;
  $("cutout").setAttribute("aria-pressed",String(original && useCutout));
  $("tint").parentElement.hidden=original || selected<0;
  $("boxMode").disabled=!source;
  for(const id of ["fit","zoomIn","zoomOut","actualSize"]) $(id).disabled=!source;
  $("stop").hidden=!job?.id;
  $("result").disabled=!current;
  $("original").setAttribute("aria-pressed",String(original && !useCutout));
  $("result").setAttribute("aria-pressed",String(!original));
  const size=current?.layers[0].image;
  $("dimensions").textContent=source ? t("元画像")+" "+source.width+" × "+source.height+"　"+t("処理サイズ")+" "+workingSize(source).join(" × ")+(size?"　"+t("結果")+" "+size.width+" × "+size.height:""):"";
  $("progress").hidden=!job && !fgBusy;
  updateExport();view.draw();
}
async function loadFile(file) {
  if (!file) return;
  const version=++loadVersion;
  undoStack.length=redoStack.length=0;
  resetForeground();
  uploading=true;refresh();
  const url=URL.createObjectURL(file);
  try {
    const img=await image(url);
    if (version!==loadVersion)return;
    const form=new FormData();form.append("image",file,file.name);form.append("subfolder","ming-layer");
    const uploaded=await (await request(endpoint("upload/image"),{method:"POST",body:form})).json();
    if (version!==loadVersion)return;
    sourceKey=[uploaded.subfolder,uploaded.name].filter(Boolean).join("/");
    releaseHistoryImages();source=img; current=null; original=true; selected=-1; boxes=[]; drawing=false;
    $("description").value="";$("background").checked=false;$("backgroundDetail").value="";$("boxMode").setAttribute("aria-pressed","false");
    $("stage").style.cursor=""; renderBoxes(); renderHistory(); renderLayers();view.fit();
    status("画像を読み込みました");saveWorkspace();
  } catch(e) {if(version===loadVersion)status("画像を読み込めません",e.message);}
  finally { URL.revokeObjectURL(url); if(version===loadVersion){uploading=false;refresh();} }
}
$("file").onchange=e=>{loadFile(e.target.files[0]); e.target.value="";};
const stage=$("stage");
stage.ondragover=e=>{e.preventDefault();stage.classList.add("dragging");};
stage.ondragleave=()=>stage.classList.remove("dragging");
stage.ondrop=e=>{e.preventDefault();stage.classList.remove("dragging");loadFile(e.dataTransfer.files[0]);};

function number(id) {
  const el=$(id), n=Number(el.value);
  if (!el.value.trim() || !Number.isFinite(n) || !el.checkValidity()) throw new Error(t("設定値を確認してください")+" ("+el.parentElement.textContent.trim()+")");
  return n;
}
function build() {
  const description=$("description").value.trim();
  const counts=specifiedCounts(description);
  if(counts.some(n=>n!==counts[0])) throw new Error(t("レイヤー数の指定が一致しません。"));
  if(counts.length) $("count").value=counts[0];
  const count=number("count");
  if (boxes.length+Number($("background").checked)>count) throw new Error("指定した対象数に合わせてレイヤー数を増やしてください。");
  const graph=structuredClone(template);
  const names=Array(count).fill(null);
  const instructions=[];
  const [width,height]=workingSize(source);
  const native=$("resolution").value==="original";
  boxes.forEach(({rect,name},i)=>{
    const bounds=native ? [width,height] : [source.width,source.height];
    const xy=rect.map((p,j)=>Math.max(0,Math.min(999,Math.round(999*p/bounds[j%2]))));
    const label=name.trim();
    if (label) names[i]=label;
    instructions.push("Layer "+(i+1)+": The foreground element at bbox ["+xy.join(", ")+"] (normalized 0-999 xyxy coordinates)."+(label?" Target: "+label+".":""));
  });
  if ($("background").checked) {
    const detail=$("backgroundDetail").value.trim() || "The remaining background.";
    instructions.push("Layer "+count+": "+detail);
  }
  if(description) instructions.unshift(description);
  // A complete specification from the Space already contains its own introduction.
  if(counts.length) graph["77"].inputs.f_string="{b}";
  else if(boxes.length) graph["77"].inputs.f_string="Decompose this image into {a} layers with the following specifications:\nNumber of layers: {a}\n{b}";
  const seed=$("random").checked ? String(crypto.getRandomValues(new Uint32Array(1))[0]) : $("seed").value.trim();
  if (!/^\d+$/.test(seed) || BigInt(seed)>18446744073709551615n) throw new Error("シードは符号なし64ビット整数を入力してください。");
  for (const [id,n,key] of [["unet","1","unet_name"],["clip","23","clip_name"],["vae","14","vae_name"]]) {
    if (!$(id).value) throw new Error("設定で使用するモデルを選択してください。");
    graph[n].inputs[key]=$(id).value;
  }
  graph["49"].inputs.image=sourceKey; graph["75"].inputs.value=count;
  graph["76"].inputs.value=instructions.join("\n"); graph["26"].inputs.noise_seed=BigInt(seed).toString();
  const sameSize=width===source.width && height===source.height;
  if(sameSize) {
    delete graph["74"];
    graph["57"].inputs["images.image_1"]=["49",0];
    graph["73"].inputs.image=["49",0];
  } else if(native) {
    // Preserve source pixels on the latent grid, then trim only the added border.
    const right=width-source.width, bottom=height-source.height;
    graph["74"]={class_type:"ImagePadForOutpaint",inputs:{image:["49",0],left:0,top:0,right,bottom,feathering:0}};
    graph["81"]={class_type:"ImageCrop",inputs:{image:["78",0],width:source.width,height:source.height,x:0,y:0}};
    graph["16"].inputs.images=["81",0];
  } else {
    Object.assign(graph["74"].inputs,{width,height});
  }
  graph["21"].inputs.steps=number("steps"); graph["63"].inputs.cfg=number("cfg");
  if(useCutout){
    if(!fgPreview || !maskFile)throw new Error(t("前景を抽出中"));
    // One matte conditions Ming on the foreground and clips each saved alpha plane.
    graph["82"]={class_type:"LoadImage",inputs:{image:maskFile}};
    graph["83"]={class_type:"ImageToMask",inputs:{image:["82",0],channel:"red"}};
    graph["84"]={class_type:"EmptyImage",inputs:{width:source.width,height:source.height,batch_size:1,color:0xffffff}};
    graph["85"]={class_type:"LoadImage",inputs:{image:sourceKey}};
    graph["49"]={class_type:"ImageCompositeMasked",inputs:{destination:["84",0],source:["85",0],mask:["83",0],x:0,y:0,resize_source:false}};
    const decoded=graph["16"].inputs.images;
    let matte=["83",0];
    if(!native && !sameSize){
      graph["86"]={class_type:"ImageScale",inputs:{image:["82",0],upscale_method:"bilinear",width,height,crop:"disabled"}};
      graph["87"]={class_type:"ImageToMask",inputs:{image:["86",0],channel:"red"}};
      matte=["87",0];
    }
    graph["88"]={class_type:"ImageToMask",inputs:{image:decoded,channel:"alpha"}};
    graph["89"]={class_type:"MaskComposite",inputs:{destination:["88",0],source:matte,x:0,y:0,operation:"multiply"}};
    graph["90"]={class_type:"InvertMask",inputs:{mask:["89",0]}};
    graph["91"]={class_type:"JoinImageWithAlpha",inputs:{image:decoded,alpha:["90",0]}};
    graph["16"].inputs.images=["91",0];
  }
  if(tempResults && !$("autosave").checked)graph["16"]={class_type:"MingLayerPreview",inputs:{images:graph["16"].inputs.images}};
  return {graph,names,background:$("background").checked,seed,sourceKey,version:loadVersion,source};
}

const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
let socket;
function connect() {
  const url=endpoint("ws");url.protocol=location.protocol==="https:"?"wss:":"ws:";url.searchParams.set("clientId",client);
  socket=new WebSocket(url);
  socket.onmessage=e=>{
    if (!job?.id || typeof e.data!=="string")return;
    const {type,data}=JSON.parse(e.data);
    if (data?.prompt_id!==job.id)return;
    if(type==="executing" && data.node===null){
      if(job.wakeHistory)job.wakeHistory();
      else job.historyReady=true;
    }

    if(type==="progress" && data.max>0) {
      $("progress").max=data.max; $("progress").value=data.value;
      status("分解中",data.value+" / "+data.max);
    }
    if(type==="execution_start")status("分解中");
    if(type==="executing" && ["15","78","16"].includes(data.node)) {
      $("progress").removeAttribute("value"); status("保存中");
    }
  };
  socket.onclose=()=>setTimeout(connect,2000);
}
function renderHistory() {
  const h=$("history");h.replaceChildren(new Option(t("分解履歴"),""));
  for(const item of history) h.add(new Option(item.layers.length+t("枚")+" · seed "+item.seed+" · "+item.stamp,item.id));
  h.value=current?.id || "";h.disabled=!history.length;
}
function releaseHistoryImages(keep){
  for(const item of history){
    if(item===keep)continue;
    delete item.source;
    for(const layer of item.layers)delete layer.image;
  }
}
function show(item) {
  undoStack.length=redoStack.length=0;
  releaseHistoryImages(item);
  if(sourceKey!==item.sourceKey){resetForeground();}
  if(sourceKey!==item.sourceKey){boxes=[];$("description").value="";$("background").checked=false;$("backgroundDetail").value="";renderBoxes();}
  source=item.source;sourceKey=item.sourceKey;current=item;original=false;selected=-1;drawing=false;
  $("boxMode").setAttribute("aria-pressed","false");stage.style.cursor="";
  renderHistory();renderLayers();refresh();
}
$("history").onchange=async()=>{
  const item=history.find(x=>x.id===$("history").value);
  if(!item)return;
  const version=++loadVersion;
  uploading=false;
  try {
    await loadHistoryItem(item);
    if(version===loadVersion){show(item);view.fit();saveWorkspace();}
  } catch(e){if(version===loadVersion){renderHistory();status("結果を読み込めません",e.message);}}
};
function waitForHistory(ticket){
  if(ticket.historyReady){
    ticket.historyReady=false;
    return Promise.resolve();
  }
  return new Promise(resolve=>{
    function finish(){
      clearTimeout(timer);
      ticket.wakeHistory=null;
      resolve();
    }
    const timer=setTimeout(finish,1100);
    ticket.wakeHistory=finish;
  });
}
async function monitor(ticket) {
  let misses=0;
  while (job===ticket) {
    let record,queue;
    try {
      record=(await read("history/"+ticket.id))[ticket.id];
      if(!record)queue=await read("queue");
    } catch {status("接続待ち　分解履歴を再確認します");await delay(2000);continue;}
    if(record) {
      const failure=record.status?.messages?.find(([t])=>t==="execution_error" || t==="execution_interrupted");
      if(failure || record.status?.status_str==="error")throw new Error(failure?.[1]?.exception_message || "処理が停止しました。");
      const refs=record.outputs?.["16"]?.images || [];
      if(refs.length!==ticket.names.length)throw new Error("結果の枚数が一致しません。");
      const layers=await Promise.all(refs.map(async(ref,index)=>({
        image:await image(viewURL(ref)),ref,name:ticket.names[index],visible:true,exported:true
      })));
      if(layers.some(l=>l.image.width!==layers[0].image.width || l.image.height!==layers[0].image.height)) throw new Error("レイヤーの寸法が一致しません。");
      if(!ticket.source) ticket.source=sourceKey===ticket.sourceKey && source ? source : await loadSource(ticket.sourceKey);
      const result={id:ticket.id,sourceKey:ticket.sourceKey,source:ticket.source,seed:ticket.seed,background:ticket.background,layers,stamp:new Date().toLocaleTimeString()};
      history.unshift(result);history.length=Math.min(history.length,historyLimit);
      if(ticket.version===loadVersion)show(result);else {releaseHistoryImages(current);renderHistory();}
      if(current===result && refs.every(ref=>ref.type==="output")){
        status("自動保存しました",{count:layers.length,folder:refs[0].subfolder});
      }else status(current===result?"分解完了":"分解完了（履歴から表示）",layers.length);
      return;
    }
    if(queue.queue_running.some(row=>row[1]===ticket.id) && ["待機中","接続待ち　分解履歴を再確認します"].includes(statusKey))status("分解中");
    const present=[...queue.queue_running,...queue.queue_pending].some(row=>row[1]===ticket.id);
    misses=present?0:misses+1;
    if(misses>2)throw new Error(ticket.stopping?"停止しました。":"キューと履歴に対象の処理がありません。");
    await waitForHistory(ticket);
  }
}
$("run").onclick=async()=>{
  if(job)return;
  try {
    const ticket=build();
    job=ticket;$("progress").removeAttribute("value");refresh();status("キューへ送信中");
    const writer=ticket.graph["16"];
    if(writer.class_type==="SaveImage"){
      const folder=await saveFolder($("outputFolder").value);
      if(folder)writer.inputs.filename_prefix=folder+"/"+writer.inputs.filename_prefix;
    }
    ticket.id=crypto.randomUUID?.();saveWorkspace();
    // Send the Python integer exactly, including seeds beyond JavaScript's safe range.
    const payload=JSON.stringify({prompt:ticket.graph,client_id:client,prompt_id:ticket.id}).replace(/"noise_seed":"(\d+)"/, '"noise_seed":$1');
    const response=await (await request(endpoint("prompt"),{method:"POST",headers:{"Content-Type":"application/json"},body:payload})).json();
    ticket.id=response.prompt_id;refresh();status("待機中");saveWorkspace();await monitor(ticket);
  } catch(e) {status(e.message);}
  finally {job=null;refresh();saveWorkspace();}
};
$("stop").onclick=async()=>{
  const ticket=job;
  if(!ticket?.id)return;
  try {
    ticket.stopping=true;
    await post("queue",{delete:[ticket.id]});
    await post("interrupt",{prompt_id:ticket.id});
  }catch(e){status(e.message);}
};

function eye(visible) {
  return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/>'+(visible?'':'<path d="m3 3 18 18"/>')+'</svg>';
}
function layerName(layer,i) {
  if(layer.name) return layer.name;
  if(current.background && i===current.layers.length-1) return t("背景");
  return (language()==="ja"?"レイヤー":"Layer ")+(i+1);
}
function renderLayers() {
  const list=$("layers");list.replaceChildren();
  current?.layers.forEach((layer,i)=>{
    const displayName=layerName(layer,i);
    const row=document.createElement("div");row.className="layer"+(i===selected?" active":"");
    const check=document.createElement("input");check.type="checkbox";check.checked=layer.exported;
    check.hidden=$("scope").value!=="selected";check.setAttribute("aria-label",language()==="ja"?displayName+"を書き出す":"Export "+displayName);
    check.onchange=()=>{
      const before=layer.exported, after=check.checked;
      recordEdit(()=>{layer.exported=before;},()=>{layer.exported=after;});
      layer.exported=after;
      refresh();
    };
    const pick=document.createElement("button");pick.className="pick";
    pick.setAttribute("aria-pressed",String(i===selected));pick.setAttribute("aria-label",language()==="ja"?displayName+"を確認":"Inspect "+displayName);
    const thumb=document.createElement("img");thumb.className="thumb";thumb.src=layer.image.src;thumb.alt="";
    const name=document.createElement("span");name.textContent=displayName; pick.append(thumb,name);
    pick.onclick=()=>{selected=selected===i?-1:i;original=false;drawMode(false);renderLayers();list.children[i].querySelector(".pick").focus({preventScroll:true});};
    const toggle=document.createElement("button");toggle.className="eye";toggle.innerHTML=eye(layer.visible);
    toggle.setAttribute("aria-pressed",String(layer.visible));toggle.setAttribute("aria-label",language()==="ja"?displayName+"の表示":"Show "+displayName);
    toggle.onclick=()=>{const before=layer.visible;recordEdit(()=>{layer.visible=before;},()=>{layer.visible=!before;});layer.visible=!before;refresh();toggle.setAttribute("aria-pressed",String(layer.visible));toggle.innerHTML=eye(layer.visible);view.draw();};
    row.append(check,pick,toggle);list.append(row);
  });
}
function exportLayers() {
  return (current?.layers || []).map((l,index)=>({index,name:layerName(l,index),visible:l.visible,include:l.exported})).filter(x=>$("scope").value==="all" || x.include);
}
const format=()=>document.querySelector("input[name=format]:checked").value;
function updateExport() {
  const n=exportLayers().length;
  $("compactPsdOption").hidden=!compactPsdAvailable || format()!=="psd";
  $("save").textContent=n ? (language()==="ja" ? (format()==="psd"?n+"レイヤーをPSD保存":n+"枚を"+format().toUpperCase()+"保存") : "Export "+n+" · "+format().toUpperCase()) : t("書き出し");
  $("save").disabled=exporting || !n;
}
document.querySelectorAll("input[name=format]").forEach(el=>el.onchange=updateExport);
$("scope").onchange=()=>{renderLayers();updateExport();};
$("save").onclick=async()=>{
  if(!current || exporting)return;
  const promptId=current.id, kind=format(), layers=exportLayers();
  const savesToOutput=kind==="webp" || kind==="psd";
  if(savesToOutput && !outputExportAvailable){
    status("WebP・PSDを出力先に保存するにはComfyUIを再起動してください。");
    return;
  }
  const destinationOptions=savesToOutput ? {output_folder:$("outputFolder").value} : {};
  const psdOptions=kind==="psd" && compactPsdAvailable && $("compactPsd").checked ? {compact:true} : {};
  const files=kind==="psd" ? [layers] : layers.map(layer=>[layer]);
  if(!layers.length)return;
  exporting=true;updateExport();
  let requested=0;
  try {
    let filename;
    const destinations=new Set();
    for(const group of files){
      const response=await post("ming-layer/export",{prompt_id:promptId,format:kind,layers:group,...psdOptions,...destinationOptions});
      if(savesToOutput){
        const saved=await response.json();
        destinations.add(saved.folder);
        filename=saved.path;
        requested++;
        continue;
      }
      const file=URL.createObjectURL(await response.blob());
      const link=document.createElement("a");
      filename=response.headers.get("Content-Disposition")?.match(/filename="([^"]+)"/)?.[1] ||
        (kind==="psd"?"ming-layers.psd":"layer-"+String(group[0].index+1).padStart(2,"0")+"."+kind);
      link.href=file;link.download=filename;
      link.click();setTimeout(()=>URL.revokeObjectURL(file),60000);
      requested++;
    }
    if(files.length===1)status("書き出しました",filename);
    else if(savesToOutput)status("書き出しました",requested+" · "+kind.toUpperCase()+" · "+[...destinations].join(" · "));
    else status("ダウンロードを開始しました",requested+" · "+kind.toUpperCase());
  }catch(e){status("書き出しエラー",requested+"/"+files.length+" · "+e.message);}
  finally {exporting=false;updateExport();}
};
const workFields=["count","description","background","backgroundDetail","tint","back","scope","compactPsd"];
function workValues(){
  return Object.fromEntries(workFields.map(id=>[id,$(id).type==="checkbox"?$(id).checked:$(id).value]));
}
function restoreWorkValues(values){
  for(const id of workFields){
    if(values[id]===undefined)continue;
    if($(id).type==="checkbox")$(id).checked=values[id];else $(id).value=values[id];
  }
}
function recordWorkChange(before,after){
  if(Object.keys(after).some(id=>before[id]!==after[id])){
    recordEdit(()=>restoreWorkValues(before),()=>restoreWorkValues(after));
    refresh();
  }
}
let workBefore;
for(const id of workFields){
  $(id).addEventListener("focus",()=>{workBefore=workValues();});
  $(id).addEventListener("change",()=>{
    const after=workValues();
    if(workBefore)recordWorkChange(workBefore,after);
    workBefore=after;
  });
}
for(const id of instructionExamples){
  const apply=$(id).onclick;
  $(id).onclick=()=>{
    const before=workValues(), oldBoxes=boxes;
    apply();
    $("background").checked=false;
    const after=workValues();
    if(!oldBoxes.length && Object.keys(after).every(key=>before[key]===after[key]))return;
    boxes=[];
    recordEdit(()=>{
      boxes=oldBoxes;
      restoreWorkValues(before);
    },()=>{
      boxes=[];
      restoreWorkValues(after);
    });
    renderBoxes();
    drawMode(false);
  };
}
function workspaceJSON() {
  const fields=workValues();
  const items=history.map(item=>({
    id:item.id,sourceKey:item.sourceKey,stamp:item.stamp,seed:item.seed,background:item.background,
    layers:item.layers.map(({ref,name,visible,exported})=>({ref,name,visible,exported}))
  }));
  const pending=job?.id && !history.some(item=>item.id===job.id) ? {
    id:job.id,client,sourceKey:job.sourceKey,names:job.names,background:job.background,
    seed:job.seed,version:job.version,stopping:job.stopping
  } : null;
  return JSON.stringify({sourceKey,currentId:current?.id,items,job:pending,loadVersion,
    original,inspected:selected,useCutout,maskFile,boxes,fields,specOpen:!$("spec").hidden,format:format(),
    position:view.getPosition(),scroll:$("layers").scrollTop,statusKey,statusDetail});
}
function saveWorkspace() {
  if(restoring || !workspaceKey)return;
  const json=workspaceJSON();
  if(json===lastSnapshot)return;
  try { localStorage.setItem(workspaceKey,json);lastSnapshot=json; }
  catch(e){status("作業状態を保存できません",e.message);}
}
let saveTimer;
function scheduleSave() {
  clearTimeout(saveTimer);
  saveTimer=setTimeout(saveWorkspace,150);
}
for(const event of ["input","change","click","pointerup","wheel","keyup"]) {
  document.addEventListener(event,scheduleSave,{passive:true});
}
window.addEventListener("pagehide",saveWorkspace);
document.addEventListener("visibilitychange",()=>{if(document.hidden)saveWorkspace();});

async function restoreCutout(state,version){
  const key=typeof state.maskFile==="string" &&
    state.maskFile.match(/^(ming-layer-masks\/[^/\\]+) \[temp\]$/)?.[1];
  let mask, preview;
  if(key){
    try{
      const filename=key.slice(key.lastIndexOf("/")+1);
      const url=viewURL({filename,subfolder:"ming-layer-masks",type:"temp"});
      mask=await (await request(url,{cache:"no-store"})).blob();
      if(version===loadVersion)preview=await cutoutFromMask(source,mask);
    }catch{}
  }
  if(version!==loadVersion)return;
  if(preview){
    fgPreview=preview;
    fgMask=mask;
    maskFile=state.maskFile;
    useCutout=state.useCutout===true;
  }
  if(state.useCutout){
    fgMessage=preview?"背景を削除しました":"前回の切り抜きがありません。背景を削除してください。";
  }
}

async function restoreWorkspace(state) {
  if(!state){lastSnapshot=workspaceJSON();return;}
  let ticket;
  try {
    history=Array.isArray(state.items)?state.items.slice(0,historyLimit):[];
    loadVersion=state.loadVersion || 0;
    const version=loadVersion;
    ticket=job=state.job || null;
    restoreWorkValues(state.fields || {});
    const radio=Array.from(document.querySelectorAll("input[name=format]")).find(el=>el.value===state.format);
    if(radio)radio.checked=true;
    boxes=state.boxes || [];
    $("spec").hidden=!state.specOpen;
    $("specButton").setAttribute("aria-expanded",String(!!state.specOpen));
    renderBoxes();renderHistory();
    if(state.sourceKey) {
      const img=await loadSource(state.sourceKey);
      if(version===loadVersion) {
        sourceKey=state.sourceKey;source=img;
        const item=history.find(h=>h.id===state.currentId);
        if(item)await loadHistoryItem(item);
        if(version===loadVersion) {
          current=item || null;
          selected=item && Number.isInteger(state.inspected) && state.inspected>=0 && state.inspected<item.layers.length?state.inspected:-1;
          original=!item || state.original;
          renderLayers();renderHistory();
          await restoreCutout(state,version);
          if(version===loadVersion){
            view.restorePosition(state.position);
            $("layers").scrollTop=state.scroll || 0;
          }
        }
      }
    }
    if(version===loadVersion)status(state.statusKey || "画像を選んでください",state.statusDetail ?? "");
  } catch(e){status("作業を復元できません",e.message);}
  finally {restoring=false;refresh();saveWorkspace();}
  if(ticket) {
    try {await monitor(ticket);}catch(e){status(e.message);}
    finally {job=null;refresh();saveWorkspace();}
  }
}
async function syncHostLocale() {
  let locale;
  try { locale=window.opener?.app?.ui?.settings?.getSettingValue("Comfy.Locale"); } catch {}
  if(!locale) {
    try {
      const user=localStorage.getItem("Comfy.userId");
      const response=await request(endpoint("settings/Comfy.Locale"),user?{headers:{"Comfy-User":user}}:{});
      locale=await response.json();
    } catch {}
  }
  if(typeof locale!=="string" || !locale) return;
  const next=locale;
  if(next!==hostLocale) {
    hostLocale=next;
    if($("language").value==="auto")localize();
  }
}
function inspectAdjacentLayer(delta){
  const rows=$("layers").querySelectorAll(".pick");
  const next=selected<0?(delta>0?0:rows.length-1):selected+delta;
  rows[next]?.click();
}

const shortcuts=[
  {id:"choose", label:"画像を変更", key:"mod+o", display:"Mod+O"},
  {id:"undoEdit", label:"元に戻す", key:"mod+z", display:"Mod+Z"},
  {id:"redoEdit", label:"やり直す", key:"mod+shift+z", alternate:"mod+y", display:"Mod+Shift+Z / Mod+Y"},
  {id:"fgPrepare", label:"背景を削除", key:"b", display:"B"},
  {id:"run", label:"レイヤーに分ける", key:"mod+enter", display:"Mod+Enter"},
  {id:"save", label:"書き出し", key:"mod+s", display:"Mod+S"},
  {id:"original", label:"元画像", key:"o", display:"O"},
  {id:"cutout", label:"背景削除後", key:"c", display:"C"},
  {id:"result", label:"分解結果", key:"r", display:"R"},
  {id:"specButton", label:"分け方を指定", key:"i", display:"I"},
  {id:"boxMode", label:"枠を描く", key:"d", display:"D", run:()=>{
    if(!source)return;
    if($("spec").hidden)toggleSpec();
    $("boxMode").click();
  }},
  {id:"fit", label:"全体表示", key:"f", display:"F"},
  {id:"actualSize", label:"等倍", key:"1", display:"1"},
  {id:"zoomIn", label:"拡大", key:"+", alternate:"=", display:"+ / ="},
  {id:"zoomOut", label:"縮小", key:"-", display:"−"},
  {label:"プレビューを移動", display:"Space + Drag"},
  {label:"前のレイヤー", key:"arrowup", display:"↑", run:()=>inspectAdjacentLayer(-1)},
  {label:"次のレイヤー", key:"arrowdown", display:"↓", run:()=>inspectAdjacentLayer(1)},
  {label:"選択レイヤーの表示切替", key:"v", display:"V", run:()=>$("layers").children[selected]?.querySelector(".eye")?.click()},
  {id:"tint", label:"選択範囲を色表示", key:"h", display:"H"},
  {id:"autosaveCutout", label:"背景削除後の画像を自動保存", key:"shift+b", display:"Shift+B"},
  {id:"autosave", label:"全レイヤーを自動保存", key:"shift+l", display:"Shift+L"},
  {id:"settingsButton", label:"設定", key:"mod+,", display:"Mod+,"},
  {id:"shortcutsButton", label:"ショートカット", key:"?", display:"?"},
  {id:"stop", label:"停止", key:"shift+x", display:"Shift+X"},
  {label:"パネルを閉じる", key:"escape", display:"Esc", run:()=>{
    if(drawing)drawMode(false);else if(!$("spec").hidden)$("closeSpec").click();
  }},
  {id:"closeWindow", label:"閉じる", key:"alt+w", display:"Alt+W"}
];
const mac=/Mac|iPhone|iPad/.test(navigator.platform);
function renderShortcuts(){
  const list=$("shortcutList");
  list.replaceChildren();
  for(const shortcut of shortcuts){
    const keys=shortcut.display.replaceAll("Mod",mac?"Cmd":"Ctrl").replace("Space + Drag",language()==="ja"?"Space＋ドラッグ":"Space + Drag");
    const label=t(shortcut.label);
    const term=document.createElement("dt"), value=document.createElement("dd"), key=document.createElement("kbd");
    term.textContent=label;key.textContent=keys;value.append(key);list.append(term,value);
    if(shortcut.id)$(shortcut.id).title=label+" ("+keys+")";
  }
}
$("shortcutsButton").onclick=()=>$("shortcuts").showModal();
$("closeShortcuts").onclick=()=>$("shortcuts").close();

window.addEventListener("keydown",event=>{
  if(event.defaultPrevented || event.isComposing || event.getModifierState("AltGraph"))return;
  if(document.querySelector("dialog[open]"))return;
  const key=event.key.toLowerCase();
  const mod=event.ctrlKey || event.metaKey;
  const target=event.target;
  if(!(target instanceof HTMLElement))return;
  const textEntry=target.isContentEditable || target.matches("textarea,input:not([type]),input[type=text],input[type=search]");
  if(mod && (key==="z" || key==="y") && textEntry)return;
  if(!mod && key!=="escape" && (textEntry || target.matches("input[type=number],select")))return;
  const shift=event.shiftKey && /^[a-z0-9]$/.test(key)?"shift+":"";
  const combo=(mod?"mod+":"")+(event.altKey?"alt+":"")+shift+key;
  const shortcut=shortcuts.find(entry=>entry.key===combo || entry.alternate===combo);
  if(!shortcut)return;
  if(key==="escape" && !drawing && $("spec").hidden)return;
  event.preventDefault();
  if(event.repeat && !["+","=","-","arrowup","arrowdown"].includes(key))return;
  if(shortcut.run)shortcut.run();
  else if(!$(shortcut.id).hidden && !$(shortcut.id).disabled)$(shortcut.id).click();
});

window.addEventListener("focus",syncHostLocale);
localize();syncHostLocale();connect();restoreWorkspace(saved);saved=null;
init().catch(e=>status("初期化エラー",e.message));
