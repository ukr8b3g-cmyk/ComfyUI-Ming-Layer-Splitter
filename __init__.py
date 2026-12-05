from pathlib import Path
import asyncio
from collections import deque
import logging

import folder_paths
from nodes import PreviewImage
from aiohttp import web
from server import PromptServer
from .exporting import make_export, resolve_output_folder, write_export
from . import foreground

ROOT = Path(__file__).parent / "splitter"
WEB_DIRECTORY = "./web"
__version__ = "0.9.0"


class MingLayerSplitter:
    @classmethod
    def INPUT_TYPES(cls):
        return {"required": {}}

    CATEGORY = "image/Ming"
    RETURN_TYPES = ()
    FUNCTION = "open_splitter"

    def open_splitter(self):
        return ()


class MingLayerPreview(PreviewImage):
    """Keep only the latest splitter results in ComfyUI's session temp directory."""
    _recent = deque()
    limit = 12

    @classmethod
    def IS_CHANGED(cls, **kwargs):
        # A prior preview may have expired even if upstream tensors are cached.
        return float("nan")

    def save_images(self, images, prompt=None, extra_pnginfo=None):
        result = super().save_images(images, "ming-layer-results/layer", prompt, extra_pnginfo)
        self._recent.append([Path(self.output_dir) / ref["subfolder"] / ref["filename"]
                             for ref in result["ui"]["images"]])
        while len(self._recent) > self.limit:
            for path in self._recent.popleft():
                try:
                    path.unlink(missing_ok=True)
                except OSError as exc:
                    logging.warning("Could not expire Ming Layer Splitter preview %s: %s", path, exc)
        return result


NODE_CLASS_MAPPINGS = {"MingLayerStudio": MingLayerSplitter, "MingForegroundInput": foreground.MingForegroundInput,
                       "MingLayerPreview": MingLayerPreview}
NODE_DISPLAY_NAME_MAPPINGS = {"MingLayerStudio": "Ming Layer Splitter"}
routes = PromptServer.instance.routes


@routes.post("/ming-layer/foreground/{action}")
async def foreground_action(request):
    options = await request.json()
    action = request.match_info["action"]
    mode = options.get("mode", "base")
    try:
        if action == "status":
            return web.json_response(await asyncio.to_thread(foreground.info, mode))
        if action == "delete":
            return web.json_response(await asyncio.to_thread(foreground.delete_checkpoint, mode, options.get("confirmed")))
        if action == "download":
            return web.json_response(await asyncio.to_thread(foreground.download, mode, options.get("confirmed")))
        if action == "setup":
            return web.json_response(await asyncio.to_thread(foreground.setup_runtime, mode, options.get("confirmed")))
        if action == "unload":
            await asyncio.to_thread(foreground.unload)
            return web.json_response(await asyncio.to_thread(foreground.info, mode))
        if action == "preview":
            png = await asyncio.to_thread(foreground.mask_png, options.get("image"), mode, options.get("keep") is True)
            return web.Response(body=png, content_type="image/png", headers={"Cache-Control":"no-store"})
        raise web.HTTPNotFound()
    except (ValueError, OSError, RuntimeError) as exc:
        return web.json_response({"error":{"message":str(exc)}}, status=400)


@routes.get("/ming-layer/")
async def page(request):
    return web.FileResponse(ROOT / "index.html")


@routes.post("/ming-layer/output-folder")
async def output_folder(request):
    try:
        options = await request.json()
        value = options.get("folder") if isinstance(options, dict) else None
        root = Path(folder_paths.get_output_directory()).resolve()
        resolved = resolve_output_folder(root, value)
        return web.json_response({"folder": resolved.relative_to(root).as_posix() if resolved != root else ""})
    except (OSError, ValueError, RuntimeError):
        return web.json_response({"error": {"message": "Choose an existing folder inside the ComfyUI output directory."}}, status=400)


@routes.get("/ming-layer/{asset}")
async def asset(request):
    name = request.match_info["asset"]
    if name not in {"splitter.css", "splitter.js", "viewport.js", "graph.json"}:
        raise web.HTTPNotFound()
    return web.FileResponse(ROOT / name, headers={"X-Ming-Temp-Export": "1",
                                                 "X-Ming-Compact-PSD": "1",
                                                 "X-Ming-Output-Export": "1",
                                                 "X-Ming-History-Limit": str(MingLayerPreview.limit)})


@routes.post("/ming-layer/export")
async def export(request):
    try:
        options = await request.json()
        job = options["prompt_id"]
        if not isinstance(job, str) or not job:
            raise ValueError("分解結果を選んでください。")
        record = PromptServer.instance.prompt_queue.get_history(prompt_id=job).get(job)
        if not record:
            raise ValueError("履歴が見つかりません。もう一度分解してください。")
        refs = record["outputs"]["16"]["images"]
        kind = refs[0]["type"]
        if kind not in {"temp", "output"} or any(ref["type"] != kind for ref in refs):
            raise ValueError("Unexpected result location")
        output_root = Path(folder_paths.get_output_directory()).resolve()
        source = Path(folder_paths.get_temp_directory()) if kind == "temp" else output_root
        destination = None
        if "output_folder" in options and options["format"] in {"webp", "psd"}:
            destination = resolve_output_folder(output_root, options["output_folder"], use_default_if_missing=True)
        data, mime, filename = await asyncio.to_thread(make_export, refs, options, source, kind)
        if destination is not None:
            saved = await asyncio.to_thread(write_export, destination, filename, data)
            return web.json_response({"folder": str(saved.parent), "path": str(saved)})
    except (KeyError, TypeError, IndexError, ValueError, OSError, RuntimeError) as exc:
        raise web.HTTPBadRequest(text=str(exc)) from exc
    return web.Response(body=data, content_type=mime, headers={
        "Content-Disposition": f'attachment; filename="{filename}"'
    })
