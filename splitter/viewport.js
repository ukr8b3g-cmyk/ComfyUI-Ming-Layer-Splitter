export function viewport(stage, getScene, onBox, onZoom) {
  const canvas = stage.querySelector("canvas");
  const ctx = canvas.getContext("2d");
  let zoom = 1, cx = 0, cy = 0, autoFit = true, drag, space = false;
  let tintImage, tintSource;
  const tile = document.createElement("canvas");
  tile.width = tile.height = 16;
  const t = tile.getContext("2d");
  t.fillStyle = "#d9dcdd"; t.fillRect(0,0,16,16);
  t.fillStyle = "#adb2b5"; t.fillRect(0,0,8,8); t.fillRect(8,8,8,8);

  function point(x, y) {
    return [(x-cx)/zoom, (y-cy)/zoom];
  }
  function fit() {
    autoFit = true;
    draw();
  }
  function draw() {
    const {source, layers, original, selected, tint, back, boxes} = getScene();
    if(original || !tint || !layers[selected]?.visible){tintImage=null;tintSource=null;}
    const w = stage.clientWidth, h = stage.clientHeight, dpr = devicePixelRatio || 1;
    if (canvas.width !== Math.round(w*dpr) || canvas.height !== Math.round(h*dpr)) {
      canvas.width = Math.round(w*dpr); canvas.height = Math.round(h*dpr);
    }
    ctx.setTransform(dpr,0,0,dpr,0,0);
    ctx.clearRect(0,0,w,h);
    if (!source) return;
    const sw = source.width, sh = source.height;
    if (autoFit) {
      zoom = Math.max(.001, Math.min((w-12)/sw,(h-12)/sh));
      cx = (w-sw*zoom)/2; cy = (h-sh*zoom)/2;
    }
    onZoom(zoom);
    ctx.save();
    ctx.translate(cx,cy);
    ctx.scale(zoom,zoom);
    ctx.fillStyle = back === "grid" ? ctx.createPattern(tile,"repeat") : back;
    ctx.fillRect(0,0,sw,sh);
    if (original || !layers.length) ctx.drawImage(source,0,0,sw,sh);
    else {
      for (let i=layers.length-1; i>=0; i--) {
        if (layers[i].visible) ctx.drawImage(layers[i].image,0,0,sw,sh);
      }
      const item = layers[selected];
      if (tint && item?.visible) {
        if (tintSource !== item.image) {
          tintSource = item.image;
          tintImage = document.createElement("canvas");
          tintImage.width = tintSource.width; tintImage.height = tintSource.height;
          const c = tintImage.getContext("2d");
          c.drawImage(tintSource,0,0); c.globalCompositeOperation = "source-in";
          c.fillStyle = "rgba(0,229,223,.37)"; c.fillRect(0,0,tintImage.width,tintImage.height);
        }
        ctx.drawImage(tintImage,0,0,sw,sh);
      }
    }
    if (original) {
      const outlines = boxes.map(box => box.rect);
      if (drag?.kind === "box") outlines.push([...drag.start,...drag.end]);
      ctx.lineWidth = 2/zoom; ctx.setLineDash([6/zoom,4/zoom]); ctx.strokeStyle="#06dcd6";
      outlines.forEach(([x,y,r,b])=>ctx.strokeRect(x,y,r-x,b-y));
    }
    ctx.restore();
  }
  function scaleAt(x,y,next) {
    const [ix,iy] = point(x,y);
    autoFit=false; zoom=Math.max(.01,Math.min(64,next));
    cx=x-ix*zoom; cy=y-iy*zoom; draw();
  }
  function local(e) {
    const r=stage.getBoundingClientRect();
    return [e.clientX-r.left,e.clientY-r.top];
  }
  stage.addEventListener("wheel",e=>{
    if (!getScene().source) return;
    e.preventDefault();
    const [x,y]=local(e);
    scaleAt(x,y,zoom*Math.exp(-Math.sign(e.deltaY)*.13));
  },{passive:false});
  stage.onpointerdown=e=>{
    const scene=getScene();
    if (!scene.source) return;
    const [x,y]=local(e);
    if (e.button===1 || (e.button===0 && (space || !scene.drawing))) {
      drag={kind:"pan",dx:x-cx,dy:y-cy};
    } else if (e.button===0 && scene.drawing) {
      drag={kind:"box",start:point(x,y),end:point(x,y)};
    } else return;
    e.preventDefault(); stage.setPointerCapture(e.pointerId);
  };
  stage.onpointermove=e=>{
    if (!drag) return;
    const [x,y]=local(e);
    if (drag.kind==="pan") { autoFit=false; cx=x-drag.dx; cy=y-drag.dy; }
    else drag.end=point(x,y);
    draw();
  };
  stage.onpointerup=e=>{
    const current=drag;
    drag=null;
    if (current?.kind==="box") {
      const [x,y]=current.start,[r,b]=point(...local(e));
      const {width,height}=getScene().source;
      const rect=[Math.max(0,Math.min(x,r)),Math.max(0,Math.min(y,b)),Math.min(width,Math.max(x,r)),Math.min(height,Math.max(y,b))];
      if (rect[2]-rect[0]>=1 && rect[3]-rect[1]>=1) onBox(rect);
    }
    draw();
  };
  stage.onpointercancel=()=>{drag=null;draw();};
  window.addEventListener("blur",()=>{space=false;drag=null;});
  window.addEventListener("keydown",e=>{
    if (e.isComposing || e.ctrlKey || e.metaKey || e.altKey || e.target.closest("input,textarea,select,dialog,[contenteditable=true]")) return;
    if (!getScene().source) return;
    if (e.code==="Space" && !e.target.closest("button")) {space=true;e.preventDefault();}
  });
  window.addEventListener("keyup",e=>{if(e.code==="Space")space=false;});
  new ResizeObserver(draw).observe(stage);
  function zoomBy(factor) { scaleAt(stage.clientWidth/2,stage.clientHeight/2,zoom*factor); }
  function actualSize() {
    const {source,original,layers}=getScene();
    if(source) scaleAt(stage.clientWidth/2,stage.clientHeight/2,original || !layers.length?1:layers[0].image.width/source.width);
  }
  function getPosition() {
    return autoFit ? null : {zoom, center:point(stage.clientWidth/2,stage.clientHeight/2)};
  }
  function restorePosition(position) {
    if(!position || !(position.zoom>0) || !position.center?.every(Number.isFinite)) return fit();
    autoFit=false; zoom=position.zoom;
    cx=stage.clientWidth/2-position.center[0]*zoom;
    cy=stage.clientHeight/2-position.center[1]*zoom;
    draw();
  }
  return {draw,fit,zoomBy,actualSize,getPosition,restorePosition};
}
