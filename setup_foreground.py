"""Run explicitly with ComfyUI's Python to install the optional isolated InSPyReNet runtime."""
import argparse
import importlib.util
import json
import os
from pathlib import Path
import subprocess
import sys
import sysconfig
import tempfile

# Embedded Windows Python can omit venv or ensurepip. Run its optional packages
# in a child process with an isolated import path, leaving the host site untouched.
def isolated_command(python, packages, args):
    bootstrap = """
import runpy, site, sys
path, mode, target = sys.argv[1:4]
site.addsitedir(path)
sys.path.remove(path)
sys.path.insert(0, path)
sys.argv = [target, *sys.argv[4:]]
if mode == '-c':
    exec(target)
elif mode == '-m':
    runpy.run_module(target, run_name='__main__', alter_sys=True)
else:
    import os
    sys.path.insert(0, os.path.dirname(target))
    runpy.run_path(target, run_name='__main__')
"""
    return [str(python), "-c", bootstrap, str(packages), *args]


PROBES = {
    "base": "from transparent_background import Remover",
    "ben3": "import cv2, torch; from safetensors.torch import load_file; from transformers import DINOv3ViTConfig, DINOv3ViTModel",
}
REQUIREMENTS = {"base": ["transparent-background==1.3.4"],
                "ben3": ["transformers>=4.56.0", "safetensors", "opencv-python-headless"]}

def runtime_root(user_directory, mode):
    return user_directory / ("ming-ben3-runtime" if mode == "ben3" else "ming-layer-runtime")

def setup_embedded(root, mode):
    packages = root / "packages"
    packages.mkdir(parents=True, exist_ok=True)
    pip = isolated_command(sys.executable, packages, ["-m", "pip", "install"])
    with tempfile.TemporaryDirectory(dir=root) as scratch:
        report = Path(scratch) / "requirements.json"
        subprocess.run([*pip, "--dry-run", "--report", str(report), *REQUIREMENTS[mode]], check=True)
        required = [item["metadata"]["name"] + "==" + item["metadata"]["version"]
                    for item in json.loads(report.read_text(encoding="utf-8"))["install"]]
        if required:
            subprocess.run([*pip, "--target", str(packages), "--upgrade", "--no-deps", *required], check=True)
    subprocess.run(isolated_command(sys.executable, packages, ["-c", PROBES[mode]]), check=True)
    (root / "embedded.ready").touch()

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--mode", choices=PROBES, default="base")
    parser.add_argument("--user-directory", required=True, type=Path, help="ComfyUI user directory")
    args = parser.parse_args()
    mode = args.mode
    root = runtime_root(args.user_directory.resolve(), mode)
    torch_spec = importlib.util.find_spec("torch")
    if torch_spec is None or not torch_spec.origin:
        parser.error("Use the Python interpreter from the ComfyUI installation.")
    host_packages = {Path(torch_spec.origin).resolve().parent.parent, Path(sysconfig.get_path("purelib"))}
    if root.exists() and not any((root / f).is_file() for f in ("pyvenv.cfg","embedded.runtime")):
        parser.error(f"Existing directory is not a virtual environment: {root}")
    embedded = any(Path(sys.executable).parent.glob("python*._pth"))
    if embedded or not importlib.util.find_spec("venv") or not importlib.util.find_spec("ensurepip"):
        root.mkdir(parents=True, exist_ok=True)
        (root / "embedded.runtime").touch()
        setup_embedded(root, mode)
        return
    import venv
    venv.EnvBuilder(with_pip=True).create(root)
    python = root / ("Scripts/python.exe" if os.name == "nt" else "bin/python")
    site = Path(subprocess.check_output([python, "-c", "import sysconfig; print(sysconfig.get_path('purelib'))"], text=True).strip())
    # Borrow installed torch/torchvision and other host packages. New wheels go into this venv.
    (site / "ming_comfy_packages.pth").write_text("".join(str(path) + "\n" for path in sorted(host_packages)), encoding="utf-8")
    subprocess.run([python, "-m", "pip", "install", *REQUIREMENTS[mode]], check=True)
    env = dict(os.environ, NO_ALBUMENTATIONS_UPDATE="1", PYTHONIOENCODING="utf-8")
    subprocess.run([python, "-c", PROBES[mode]], check=True, env=env)
    print(json.dumps({"interpreter":str(python), "verified":True}))

if __name__ == "__main__":
    main()
