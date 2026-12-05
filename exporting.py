from io import BytesIO
from pathlib import Path
from struct import pack

from PIL import Image


def resolve_output_folder(root, value, *, use_default_if_missing=False):
    message = "Choose an existing folder inside the ComfyUI output directory."
    if not isinstance(value, str):
        raise ValueError(message)
    folder = Path(value.strip().replace("\\", "/"))
    tokens = ("width", "height", "year", "month", "day", "hour", "minute", "second")
    if folder.drive or folder.root or ".." in folder.parts or any(f"%{name}%" in str(folder) for name in tokens):
        raise ValueError(message)
    resolved = (root / folder).resolve()
    if not resolved.is_relative_to(root):
        raise ValueError(message)
    if resolved.is_dir():
        return resolved
    if use_default_if_missing and root.is_dir():
        return root
    raise ValueError(message)


def write_export(folder, filename, data):
    original = folder / filename
    destination = original
    sequence = 1
    while True:
        try:
            stream = destination.open("xb")
        except FileExistsError:
            sequence += 1
            destination = original.with_stem(f"{original.stem}-{sequence:03d}")
            continue
        try:
            with stream:
                stream.write(data)
        except OSError:
            destination.unlink(missing_ok=True)
            raise
        return destination


def section(data):
    return pack(">I", len(data)) + data


def compact_psd_layer(image):
    alpha = image.getchannel("A").point([0] * 4 + list(range(4, 256)))
    box = alpha.getbbox()
    if box is None:
        return Image.new("RGBA", (1, 1)), (0, 0, 1, 1)
    patch = image.crop(box)
    patch.putalpha(alpha.crop(box))
    return patch, box


def assemble_psd(
    layer_count: int, header: bytes, records: bytes, pixels: bytes, preview: bytes, alpha: bytes
) -> bytes:
    layer_length = 2 + len(records) + len(pixels)
    padding = layer_length % 2
    inner_length = layer_length + padding
    # The outer section contains the layer info size and the empty global mask size.
    return b"".join((
        header, bytes(8), pack(">IIh", inner_length + 8, inner_length, -layer_count),
        records, pixels, bytes(padding + 6), preview, alpha,
    ))


def layered_psd(layers, compact=False):
    """PSD v1: 8-bit RGB pixel layers, normal blend, uncompressed channels."""
    width, height = layers[0][1].size
    if max(width, height) > 30000 or len(layers) > 32767:
        raise ValueError("PSD形式の寸法またはレイヤー数の上限を超えています。")
    records = BytesIO()
    pixels = BytesIO()
    merged = Image.new("RGBA", (width, height))
    # PSD layer records are stored from bottom to top.
    for index, image, name, visible in reversed(layers):
        if image.size != merged.size:
            raise ValueError("レイヤー寸法が一致しません。")
        if compact:
            image, (left, top, right, bottom) = compact_psd_layer(image)
        else:
            left, top, right, bottom = 0, 0, width, height
        if visible:
            merged.alpha_composite(image, dest=(left, top))
        records.write(pack(">iiiiH", top, left, bottom, right, 4))
        channel_size = image.width * image.height + 2
        for channel_id, plane in zip((0, 1, 2, -1), image.split()):
            records.write(pack(">hI", channel_id, channel_size))
            pixels.write(b"\0\0")
            pixels.write(plane.tobytes())
        records.write(b"8BIMnorm" + bytes([255, 0, 0 if visible else 2, 0]))
        fallback = f"Layer {index + 1}".encode("ascii")
        pascal = bytes([len(fallback)]) + fallback
        utf16 = name.encode("utf-16-be")
        unicode_name = pack(">I", len(utf16) // 2) + utf16
        extra = bytes(8) + pascal + bytes(-len(pascal) % 4)
        extra += b"8BIMluni" + section(unicode_name)
        records.write(section(extra))
    header = b"8BPS" + pack(">H6xHIIHH", 1, 4, height, width, 8, 3)
    # PSD stores the merged RGB preview against a white matte and its alpha separately.
    preview = Image.new("RGB", merged.size, "white")
    alpha = merged.getchannel("A")
    preview.paste(merged.convert("RGB"), mask=alpha)
    return assemble_psd(
        len(layers), header, records.getvalue(), pixels.getvalue(),
        b"".join(channel.tobytes() for channel in preview.split()), alpha.tobytes(),
    )


def make_export(refs, options, root, ref_type="output"):
    kind = options["format"]
    if kind not in {"png", "webp", "psd"}:
        raise ValueError("保存形式を選んでください。")
    choices = options["layers"]
    if not isinstance(choices, list) or not choices or len(choices) > len(refs):
        raise ValueError("保存するレイヤーを選んでください。")
    if kind != "psd" and len(choices) != 1:
        raise ValueError("Request one layer per PNG or WebP file.")
    layers = []
    seen = set()
    root = root.resolve()
    for item in sorted(choices, key=lambda item: item["index"]):
        index = item["index"]
        if type(index) is not int or not 0 <= index < len(refs) or index in seen:
            raise ValueError("保存対象が正しくありません。")
        seen.add(index)
        ref = refs[index]
        path = (root / ref["subfolder"] / ref["filename"]).resolve()
        if ref["type"] != ref_type or not path.is_relative_to(root) or path.suffix.lower() != ".png":
            raise ValueError("結果PNGが見つかりません。")
        with Image.open(path) as src:
            if src.format != "PNG" or src.mode != "RGBA":
                raise ValueError("RGBAの結果PNGが必要です。")
            if kind == "psd":
                layers.append((index, src.copy(), str(item["name"]), bool(item["visible"])))
                continue
            if kind == "png":
                data = path.read_bytes()
            else:
                encoded = BytesIO()
                src.save(encoded, "WEBP", lossless=True, exact=True)
                data = encoded.getvalue()
        return data, f"image/{kind}", f"layer-{index + 1:02d}.{kind}"
    return layered_psd(layers, compact=options.get("compact") is True), "image/vnd.adobe.photoshop", "ming-layers.psd"
