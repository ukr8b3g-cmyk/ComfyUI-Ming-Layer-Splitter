"""Run one background removal model in an isolated process."""
import base64
import io
import json
import sys
from contextlib import redirect_stdout
from pathlib import Path

import torch
from PIL import Image, ImageChops, ImageOps


def load_predictor(mode, checkpoint, device):
    if mode == "ben3":
        import numpy as np
        from ben3_runtime import BEN3Runner

        runner = BEN3Runner(checkpoint_path=checkpoint, device=device, image_size=1024, precision="auto")

        def predict(rgb):
            tensor = torch.from_numpy(np.asarray(rgb, dtype=np.float32) / 255).unsqueeze(0)
            _, alpha = runner.remove_background(tensor, batch_size=1)
            return Image.fromarray(np.rint(alpha[0].cpu().numpy() * 255).astype("uint8"))
    else:
        from transparent_background import Remover

        remover = Remover(mode=mode, ckpt=str(checkpoint), device=str(device))

        def predict(rgb):
            return remover.process(rgb, type="map").convert("L")
    return predict


def make_predictor(mode, checkpoint, device):
    predict = None

    def process(rgb):
        nonlocal predict, device
        try:
            if predict is None:
                predict = load_predictor(mode, checkpoint, device)
            return predict(rgb)
        except torch.cuda.OutOfMemoryError:
            if device.type != "cuda":
                raise
        # Drop GPU model references after leaving the exception handler.
        predict = None
        torch.cuda.empty_cache()
        device = torch.device("cpu")
        print("Ming background removal: retrying on CPU (GPU memory full).", file=sys.stderr, flush=True)
        predict = load_predictor(mode, checkpoint, device)
        return predict(rgb)

    return process


def main():
    output = sys.stdout
    with redirect_stdout(sys.stderr):
        mode, checkpoint, device = sys.argv[1:]
        checkpoint = Path(checkpoint)
        if not checkpoint.is_file():
            raise FileNotFoundError(checkpoint)
        predict = make_predictor(mode, checkpoint, torch.device(device))
        for line in sys.stdin:
            try:
                with Image.open(json.loads(line)) as src:
                    img = ImageOps.exif_transpose(src)
                alpha = None
                if img.mode == "RGB":
                    rgb = img
                else:
                    rgba = img.convert("RGBA")
                    alpha = rgba.getchannel("A")
                    rgb = Image.new("RGB", img.size, "white")
                    rgb.paste(rgba, mask=alpha)
                mask = predict(rgb)
                if alpha is not None:
                    mask = ImageChops.multiply(mask, alpha)
                buf = io.BytesIO()
                mask.save(buf, format="PNG")
                result = {"png": base64.b64encode(buf.getvalue()).decode("ascii")}
            except Exception as exc:
                result = {"error": str(exc)}
            print("MING_RESULT "+json.dumps(result), file=output, flush=True)


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        print("MING_RESULT "+json.dumps({"error": str(exc)}), flush=True)
