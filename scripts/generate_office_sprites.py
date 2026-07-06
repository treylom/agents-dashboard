#!/usr/bin/env python3
"""Build Office v2 bot sprite atlases through the local sprite-gen composer."""

from __future__ import annotations

import json
import os
import shutil
import subprocess
from pathlib import Path

from PIL import Image, ImageDraw, ImageEnhance


ROOT = Path(__file__).resolve().parents[1]
SPRITE_GEN_ROOT = Path(os.environ.get("SPRITE_GEN_ROOT", ROOT.parent / "sprite-gen"))
SPRITE_GEN_PYTHON = Path(os.environ.get("SPRITE_GEN_PYTHON", SPRITE_GEN_ROOT / ".venv/bin/python"))
COMPOSE_SCRIPT = SPRITE_GEN_ROOT / "scripts/compose_sprite_atlas.py"
RUN_ROOT = ROOT / "artifacts/office-sprite-runs"
OUT_DIR = ROOT / "assets/agent-sprites"
CELL_WIDTH = 48
CELL_HEIGHT = 64
COLUMNS = 4
STATES = ["idle", "walk", "work", "talk", "sleep"]

BOTS = [
    ("karpathy", "avatar-karpathy.png", "#16a34a"),
    ("konan", "avatar-konan.png", "#2563eb"),
    ("sonseokhee", "avatar-sonseokhee.png", "#f97316"),
    ("strange", "avatar-strange.png", "#9333ea"),
    ("geuljaegyeong", "avatar-geuljaegyeong.png", "#db2777"),
    ("aktofu", "avatar-aktofu.png", "#0891b2"),
    ("hassabis", "avatar-hassabis-profile.png", "#ca8a04"),
]


def load_source(filename: str) -> Image.Image:
    source = ROOT / "assets" / filename
    if not source.is_file():
        profile = source.with_name(source.stem + "-profile.png")
        if profile.is_file():
            source = profile
    if not source.is_file():
        raise FileNotFoundError(source)
    return Image.open(source).convert("RGBA")


def alpha_bbox(image: Image.Image) -> tuple[int, int, int, int]:
    bbox = image.getchannel("A").getbbox()
    if bbox:
        return bbox
    return (0, 0, image.width, image.height)


def fit_avatar(image: Image.Image, max_width: int = 34, max_height: int = 42) -> Image.Image:
    cropped = image.crop(alpha_bbox(image))
    cropped.thumbnail((max_width, max_height), Image.Resampling.LANCZOS)
    return cropped


def hex_to_rgba(hex_color: str, alpha: int = 255) -> tuple[int, int, int, int]:
    value = hex_color.lstrip("#")
    return (int(value[0:2], 16), int(value[2:4], 16), int(value[4:6], 16), alpha)


def paste_avatar(frame: Image.Image, avatar: Image.Image, x_offset: int, y_offset: int, angle: float) -> None:
    posed = avatar.rotate(angle, resample=Image.Resampling.BICUBIC, expand=True)
    x = (CELL_WIDTH - posed.width) // 2 + x_offset
    y = CELL_HEIGHT - posed.height - 12 + y_offset
    frame.alpha_composite(posed, (x, y))


def draw_prop(draw: ImageDraw.ImageDraw, state_name: str, frame_index: int, accent: tuple[int, int, int, int]) -> None:
    if state_name == "work":
        draw.rounded_rectangle((10, 46, 38, 55), radius=3, fill=(31, 41, 55, 230), outline=accent, width=1)
        draw.rectangle((19, 39, 31, 47), fill=(148, 163, 184, 210))
        draw.line((20, 43, 30, 43), fill=(15, 23, 42, 220), width=1)
    elif state_name == "talk":
        bubble_x = 31 + (frame_index % 2)
        draw.rounded_rectangle((bubble_x, 6, bubble_x + 13, 16), radius=5, fill=(255, 255, 255, 220))
        draw.ellipse((bubble_x + 3, 10, bubble_x + 5, 12), fill=accent)
        draw.ellipse((bubble_x + 7, 10, bubble_x + 9, 12), fill=accent)
    elif state_name == "sleep":
        draw.text((33, 5 + frame_index % 2), "z", fill=(226, 232, 240, 230))
        draw.text((38, 0), "z", fill=(226, 232, 240, 180))
    elif state_name == "walk":
        foot_y = 57
        draw.ellipse((13 + frame_index * 2, foot_y, 20 + frame_index * 2, foot_y + 3), fill=accent)


def render_frame(base_avatar: Image.Image, state_name: str, frame_index: int, color: str) -> Image.Image:
    accent = hex_to_rgba(color, 230)
    frame = Image.new("RGBA", (CELL_WIDTH, CELL_HEIGHT), (0, 0, 0, 0))
    draw = ImageDraw.Draw(frame)
    draw.ellipse((12, 54, 36, 60), fill=(0, 0, 0, 65))

    x_offsets = {
        "idle": [0, 0, 0, 0],
        "walk": [-4, -1, 2, 4],
        "work": [0, 0, 0, 0],
        "talk": [0, 1, 0, -1],
        "sleep": [0, 0, 0, 0],
    }
    y_offsets = {
        "idle": [0, -1, 0, 1],
        "walk": [1, -1, 0, -1],
        "work": [0, 0, -1, 0],
        "talk": [0, -1, 0, -1],
        "sleep": [3, 4, 3, 4],
    }
    angles = {
        "idle": [0, -1, 0, 1],
        "walk": [-6, 5, -4, 6],
        "work": [0, 0, -2, 1],
        "talk": [-2, 2, -1, 2],
        "sleep": [-9, -9, -8, -10],
    }

    avatar = base_avatar
    if state_name == "sleep":
        avatar = ImageEnhance.Brightness(base_avatar).enhance(0.58)

    paste_avatar(
        frame,
        avatar,
        x_offsets[state_name][frame_index],
        y_offsets[state_name][frame_index],
        angles[state_name][frame_index],
    )
    draw_prop(draw, state_name, frame_index, accent)
    return frame


def request_json(bot_id: str, base_image: str) -> dict[str, object]:
    return {
        "character": {"id": bot_id, "base_image": base_image},
        "cell": {"width": CELL_WIDTH, "height": CELL_HEIGHT},
        "chroma_key": {"enabled": False},
        "states": {
            state: {"frames": COLUMNS, "fps": 4 if state in {"idle", "sleep"} else 8, "loop": True}
            for state in STATES
        },
    }


def write_bot_run(bot_id: str, source_filename: str, color: str) -> Path:
    run_dir = RUN_ROOT / bot_id
    if run_dir.exists():
        shutil.rmtree(run_dir)
    for state_name in STATES:
        (run_dir / "frames" / state_name).mkdir(parents=True, exist_ok=True)

    source = load_source(source_filename)
    base_avatar = fit_avatar(source)
    for state_name in STATES:
        for frame_index in range(COLUMNS):
            frame = render_frame(base_avatar, state_name, frame_index, color)
            frame.save(run_dir / "frames" / state_name / f"frame-{frame_index}.png")

    request = request_json(bot_id, f"assets/{source_filename}")
    (run_dir / "sprite-request.json").write_text(json.dumps(request, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    frames_manifest = {
        "ok": True,
        "engine": "dashboard-avatar-normalizer",
        "states": {state: {"frames": COLUMNS} for state in STATES},
    }
    (run_dir / "frames" / "frames-manifest.json").write_text(json.dumps(frames_manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    return run_dir


def compose_run(bot_id: str, run_dir: Path) -> None:
    command = [
        str(SPRITE_GEN_PYTHON),
        str(COMPOSE_SCRIPT),
        "--run-dir",
        str(run_dir),
        "--atlas",
        f"{bot_id}-atlas.png",
        "--manifest",
        f"{bot_id}-manifest.json",
        "--min-used-pixels",
        "80",
    ]
    subprocess.run(command, check=True)


def copy_outputs(bot_id: str, run_dir: Path) -> dict[str, object]:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    atlas = run_dir / f"{bot_id}-atlas.png"
    manifest = run_dir / f"{bot_id}-manifest.json"
    atlas_out = OUT_DIR / atlas.name
    manifest_out = OUT_DIR / manifest.name
    shutil.copy2(atlas, atlas_out)
    shutil.copy2(manifest, manifest_out)
    with Image.open(atlas_out) as image:
        return {
            "id": bot_id,
            "atlas": atlas_out.relative_to(ROOT).as_posix(),
            "manifest": manifest_out.relative_to(ROOT).as_posix(),
            "width": image.width,
            "height": image.height,
            "states": STATES,
            "columns": COLUMNS,
            "frameWidth": CELL_WIDTH,
            "frameHeight": CELL_HEIGHT,
        }


def main() -> int:
    if not COMPOSE_SCRIPT.is_file():
        raise SystemExit(f"sprite-gen composer missing: {COMPOSE_SCRIPT}")
    generated = []
    for bot_id, source_filename, color in BOTS:
        run_dir = write_bot_run(bot_id, source_filename, color)
        compose_run(bot_id, run_dir)
        generated.append(copy_outputs(bot_id, run_dir))

    manifest = {
        "ok": True,
        "generator": "scripts/generate_office_sprites.py",
        "sprite_gen_root": str(SPRITE_GEN_ROOT),
        "contract": {
            "states": STATES,
            "columns": COLUMNS,
            "frameWidth": CELL_WIDTH,
            "frameHeight": CELL_HEIGHT,
        },
        "bots": generated,
    }
    (OUT_DIR / "manifest.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(json.dumps({"ok": True, "count": len(generated), "out": str(OUT_DIR)}, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
