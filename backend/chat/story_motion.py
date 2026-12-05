"""Validate and compose ordered static and animated overlays for stories."""

import json
import math
import struct
from typing import NamedTuple


STICKER_FPS = 15
PHOTO_MOTION_SECONDS = 5
MAX_ANIMATED_STICKERS = 6
MAX_MOTION_BYTES = 32 * 1024 * 1024
PNG_HEADER = b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR"
MOTION_ERROR = "Не удалось прочитать анимированные слои истории"


class Animation(NamedTuple):
    tile_width: int
    tile_height: int
    frames: int
    columns: int
    width: int
    height: int
    x: int
    y: int
    angle: float

    @classmethod
    def parse(cls, data):
        if not isinstance(data, dict):
            raise ValueError(MOTION_ERROR)
        bounds = {
            "tileWidth": (1, 256), "tileHeight": (1, 256),
            "frames": (2, 5 * STICKER_FPS), "columns": (1, 8),
            "width": (1, 1180), "height": (1, 1180), "x": (0, 720), "y": (0, 1280),
        }
        values = []
        for key, (low, high) in bounds.items():
            value = data.get(key)
            if type(value) is not int or not low <= value <= high:
                raise ValueError(MOTION_ERROR)
            values.append(value)
        angle = data.get("angle")
        if type(angle) not in (int, float) or not -math.tau <= angle <= math.tau:
            raise ValueError(MOTION_ERROR)
        animation = cls(*values, angle)
        if animation.columns != min(animation.frames, 8):
            raise ValueError(MOTION_ERROR)
        return animation

    @property
    def png_size(self):
        rows = (self.frames + self.columns - 1) // self.columns
        return self.tile_width * self.columns, self.tile_height * rows


def read_motion(raw, uploads):
    if raw is None and not uploads:
        return []
    if not isinstance(raw, str) or len(raw) > 4096 or sum(upload.size for upload in uploads) > MAX_MOTION_BYTES:
        raise ValueError(MOTION_ERROR)
    metadata = json.loads(raw)
    if not isinstance(metadata, list) or not 1 <= len(metadata) <= 2 * MAX_ANIMATED_STICKERS + 1:
        raise ValueError(MOTION_ERROR)
    if len(metadata) != len(uploads):
        raise ValueError(MOTION_ERROR)

    parts = []
    animated = 0
    for data, upload in zip(metadata, uploads):
        animation = Animation.parse(data) if data is not None else None
        animated += animation is not None
        header = upload.read(24)
        upload.seek(0)
        expected = animation.png_size if animation else (720, 1280)
        if len(header) != 24 or header[:16] != PNG_HEADER or struct.unpack(">II", header[16:24]) != expected:
            raise ValueError(MOTION_ERROR)
        parts.append((upload, animation))
    if not 1 <= animated <= MAX_ANIMATED_STICKERS:
        raise ValueError(MOTION_ERROR)
    return parts


def motion_filters(framing, image_base, layers):
    if image_base:
        framing += ",loop=loop=-1:size=1:start=0,setpts=N/(30*TB)"
    filters = [f"[0:v]{framing}[base0]"]
    for index, (_, animation) in enumerate(layers, start=1):
        position = "x=0:y=0"
        source = f"{index}:v"
        if animation:
            a = animation
            tick = f"mod(n,{a.frames})"
            x = f"'mod({tick},{a.columns})*{a.tile_width}'"
            y = f"'floor({tick}/{a.columns})*{a.tile_height}'"
            rotation = f"{a.angle:.10f}"
            filters.append(
                f"[{source}]format=rgba,loop=loop=-1:size=1:start=0,setpts=N/({STICKER_FPS}*TB),"
                f"crop={a.tile_width}:{a.tile_height}:{x}:{y}:exact=1,"
                f"scale={a.width}:{a.height},setsar=1,"
                f"rotate={rotation}:ow=ceil(rotw({rotation})):oh=ceil(roth({rotation})):fillcolor=none[sticker{index}]"
            )
            source = f"sticker{index}"
            position = f"x={a.x}-overlay_w/2:y={a.y}-overlay_h/2"
        filters.append(f"[base{index-1}][{source}]overlay={position}:format=auto[base{index}]")
    return ";".join(filters), f"[base{len(layers)}]"
