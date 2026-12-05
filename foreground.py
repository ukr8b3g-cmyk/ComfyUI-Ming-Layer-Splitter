"""InSPyReNet preprocessing for Ming. Source images and output history stay independent."""
import atexit
import base64
import hashlib
import io
import json
import os
import subprocess
import sys
import tempfile
import threading
from functools import lru_cache
from pathlib import Path
from urllib.request import urlopen

import folder_paths
from comfy import model_management
import numpy as np
import torch
from PIL import Image, ImageOps
from .setup_foreground import isolated_command, PROBES, runtime_root

CHECKPOINTS = {
    "base": ("ckpt_base.pth", 367520613, "md5", "d692e3dd5fa1b9658949d452bebf1cda"),
    "ben3": ("ben3_fp16.safetensors", 232253756, "sha256", "0779bb349b951906bdf301314982e2b08ff9015e55dac2978cdf176ec90b7939"),
}
BEN3_RELEASE = "https://huggingface.co/StudioYebisu-ship-it/BEN3-safetensors-ComfyUI/resolve/main"
RELEASE = "https://github.com/plemeri/transparent-background/releases/download/1.2.12"
_model_lock = threading.Lock()
_download_lock = threading.Lock()
_setup_lock = threading.Lock()
_verified_python = set()
_worker = None
_loaded = None
_mask_key = None
_mask_png = None

def model_path(mode):
    if mode not in CHECKPOINTS:
        raise ValueError("Unknown background removal model")
    filename = CHECKPOINTS[mode][0]
    categories = ("background_removal", "rembg") if mode == "ben3" else ("rembg",)
    folders = []
    for category in categories:
        if category in folder_paths.folder_names_and_paths:
            folders.extend(Path(root) for root in folder_paths.get_folder_paths(category))
        folders.append(Path(folder_paths.models_dir) / category)
    return next((root / filename for root in folders if (root / filename).is_file()), folders[0] / filename)

def input_path(key):
    if not isinstance(key, str):
        raise ValueError("Select an input image")
    root = Path(folder_paths.get_input_directory()).resolve()
    path = (root / key).resolve()
    if not path.is_relative_to(root) or not path.is_file():
        raise ValueError("Input image is unavailable")
    return path

@lru_cache(maxsize=8)
def checksum(path, modified, size, algorithm):
    with path.open("rb") as stream:
        digest = hashlib.new(algorithm)
        for block in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(block)
        return digest.hexdigest()

def available(path, mode):
    if not path.is_file():
        return False
    st = path.stat()
    _, size, algorithm, expected = CHECKPOINTS[mode]
    return st.st_size == size and checksum(path, st.st_mtime_ns, st.st_size, algorithm) == expected

def runtime_ready(mode):
    python = runtime_python(mode)
    if (mode, python) in _verified_python:
        return True
    try:
        check = subprocess.run(runtime_command(mode, ["-c", PROBES[mode]]),
                               timeout=90, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                               env={**os.environ, "NO_ALBUMENTATIONS_UPDATE":"1"},
                               creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
    except (OSError, subprocess.TimeoutExpired):
        return False
    if check.returncode == 0:
        _verified_python.add((mode, python))
        return True
    return False

def info(mode):
    path = model_path(mode)
    return {"mode": mode, "available": available(path, mode), "runtime_ready": runtime_ready(mode), "loaded": _loaded,
            "path": str(path), "installed": path.is_file(), "size": CHECKPOINTS[mode][1]}

def setup_runtime(mode, confirmed):
    if confirmed is not True:
        raise ValueError("Confirm runtime installation first")
    model_path(mode)
    with _setup_lock:
        if not runtime_ready(mode):
            if mode == "base" and os.environ.get("MING_INSPYRENET_PYTHON"):
                raise ValueError("The Python selected by MING_INSPYRENET_PYTHON cannot import InSPyReNet.")
            result = subprocess.run(
                [sys.executable, str(Path(__file__).with_name("setup_foreground.py")),
                 "--mode", mode, "--user-directory", folder_paths.get_user_directory()],
                stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, encoding="utf-8", errors="replace",
                env={**os.environ, "PYTHONIOENCODING":"utf-8", "PIP_NO_INPUT":"1", "PIP_DISABLE_PIP_VERSION_CHECK":"1"},
                creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
            if result.returncode:
                print(result.stdout, flush=True)
                errors = [line for line in result.stdout.splitlines() if "error:" in line.lower() or "Error:" in line]
                raise RuntimeError((errors or ["Background removal setup failed; see the ComfyUI console."])[0][:500])
        state = info(mode)
        if not state["runtime_ready"]:
            raise RuntimeError("Could not load the selected runtime after setup")
        return state

def download(mode, confirmed):
    if confirmed is not True:
        raise ValueError("Confirm the model download first")
    path = model_path(mode)
    with _download_lock:
        if available(path, mode):
            return info(mode)
        if path.exists():
            raise ValueError("The existing checkpoint failed verification: " + str(path))
        path.parent.mkdir(parents=True, exist_ok=True)
        tmp = None
        try:
            with tempfile.NamedTemporaryFile(dir=path.parent, suffix=".part", delete=False) as out:
                tmp = Path(out.name)
                with urlopen((BEN3_RELEASE if mode == "ben3" else RELEASE) + "/" + path.name, timeout=60) as response:
                    for block in iter(lambda: response.read(1024 * 1024), b""):
                        out.write(block)
                        if out.tell() > CHECKPOINTS[mode][1]:
                            raise ValueError("Unexpected model size")
            if not available(tmp, mode):
                raise ValueError("Checkpoint verification failed")
            os.replace(tmp, path)
        finally:
            if tmp:
                tmp.unlink(missing_ok=True)
    return info(mode)

def _stop():
    global _worker, _loaded
    proc, _worker, _loaded = _worker, None, None
    if proc:
        try:
            proc.stdin.close()
        except BrokenPipeError:
            pass
        try:
            proc.wait(timeout=5)
        except subprocess.TimeoutExpired:
            proc.kill()
            proc.wait()
        proc.stdout.close()

def unload():
    with _model_lock:
        _stop()

def delete_checkpoint(mode, confirmed):
    global _mask_key, _mask_png
    if confirmed is not True:
        raise ValueError("Confirm model deletion first")
    with _download_lock, _model_lock:
        path = model_path(mode)
        if _loaded == mode:
            _stop()
        if _mask_key and _mask_key[-1] == mode:
            _mask_key = _mask_png = None
        path.unlink(missing_ok=True)
    return info(mode)

atexit.register(unload)

def runtime_python(mode):
    if mode == "base" and os.environ.get("MING_INSPYRENET_PYTHON"):
        return os.environ["MING_INSPYRENET_PYTHON"]
    env = runtime_root(Path(folder_paths.get_user_directory()), mode)
    python = env / ("Scripts/python.exe" if os.name == "nt" else "bin/python")
    return str(python) if python.is_file() else sys.executable

def runtime_command(mode, args):
    root = runtime_root(Path(folder_paths.get_user_directory()), mode)
    python = runtime_python(mode)
    if not (mode == "base" and os.environ.get("MING_INSPYRENET_PYTHON")) and (root / "embedded.ready").is_file():
        return isolated_command(python, root / "packages", args)
    if args[0] == "script":
        return [python, "-u", *args[1:]]
    return [python, *args]

def mask_png(key, mode, keep):
    global _worker, _loaded, _mask_key, _mask_png
    path = input_path(key)
    checkpoint = model_path(mode)
    if not available(checkpoint, mode):
        raise ValueError("Install the selected background removal model first")
    st = path.stat()
    cache_key = (path, st.st_mtime_ns, st.st_size, mode)
    with _model_lock:
        try:
            if cache_key == _mask_key:
                return _mask_png
            if _loaded != mode or not _worker or _worker.poll() is not None:
                _stop()
                device = model_management.get_torch_device()
                worker_device = str(device) if device.type == "cuda" else "cpu"
                _worker = subprocess.Popen(
                    runtime_command(mode, ["script", str(Path(__file__).with_name("foreground_worker.py")),
                                           mode, str(checkpoint), worker_device]),
                    stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True, encoding="utf-8",
                    env={**os.environ, "PYTHONIOENCODING":"utf-8", "NO_ALBUMENTATIONS_UPDATE":"1"},
                    creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
            _worker.stdin.write(json.dumps(str(path)) + "\n")
            _worker.stdin.flush()
            for line in _worker.stdout:
                if line.startswith("MING_RESULT "):
                    reply = json.loads(line[len("MING_RESULT "):])
                    break
                print(line.rstrip(), file=sys.stderr)
            else:
                raise ValueError("Background removal runtime stopped. Check the ComfyUI console.")
            if "error" in reply:
                raise ValueError(mode + ": " + reply["error"])
            _mask_png = base64.b64decode(reply["png"], validate=True)
            _mask_key, _loaded = cache_key, mode
            return _mask_png
        except Exception:
            _stop()
            raise
        finally:
            if not keep:
                _stop()

class MingForegroundInput:
    CATEGORY = "image/Ming"
    FUNCTION = "prepare"
    RETURN_TYPES = ("IMAGE",)

    @classmethod
    def INPUT_TYPES(cls):
        return {"required": {"image": ("STRING",), "mode": (list(CHECKPOINTS),),
                             "keep": ("BOOLEAN", {"default": False})}}

    @classmethod
    def VALIDATE_INPUTS(cls, mode):
        # Accept the retired widget value in saved ComfyUI workflows.
        return True if mode in CHECKPOINTS or mode == "fast" else "Unknown background removal model"

    @classmethod
    def IS_CHANGED(cls, image, mode, keep):
        st = input_path(image).stat()
        return (st.st_mtime_ns, st.st_size)

    def prepare(self, image, mode, keep):
        data = mask_png(image, "base" if mode == "fast" else mode, keep)
        with Image.open(input_path(image)) as f:
            rgb = ImageOps.exif_transpose(f).convert("RGB")
        with Image.open(io.BytesIO(data)) as mask:
            canvas = Image.new("RGB", rgb.size, "white")
            canvas.paste(rgb, mask=mask)
        return (torch.from_numpy(np.asarray(canvas, dtype=np.float32) / 255).unsqueeze(0),)
