#!/usr/bin/env python3
"""
SketchPra 图库压缩与清单生成脚本：
1. 将 raw_images/ 中的原图压缩为长边 <= 1600px、质量 82 的 WebP（自动修正旋转并剥离 EXIF）输出至 images/
2. 扫描 images/ 并合并 sketch-pra-tags.json 中的打标数据，生成供 GitHub Pages 读取的 manifest.json
"""

import json
import os
import re
import time
from pathlib import Path

from PIL import Image, ImageOps

ROOT = Path(__file__).resolve().parent
RAW_DIR = ROOT / "raw_images"
IMG_DIR = ROOT / "images"
MANIFEST_PATH = ROOT / "manifest.json"
MAX_LONG_EDGE = 1600
WEBP_QUALITY = 82
IMAGE_EXTS = {".jpg", ".jpeg", ".png", ".webp", ".gif", ".avif", ".bmp"}


def infer_tags_from_path(rel_path: str) -> dict:
    lower = rel_path.lower()
    clothing = "covered"
    if re.search(r"(^|[\/_\-\s])(nude|naked|裸体|人体裸|无遮挡)([\/_\-\s.]|$)", lower):
        clothing = "nude"

    gender = "female"
    if re.search(r"(^|[\/_\-\s])(male|man|men|boy|男)([\/_\-\s.]|$)", lower):
        gender = "male"
    elif re.search(r"(^|[\/_\-\s])(nonbinary|non-binary|nb|中性)([\/_\-\s.]|$)", lower):
        gender = "nonbinary"

    age = "adult"
    if re.search(r"(^|[\/_\-\s])(baby|infant|婴儿)([\/_\-\s.]|$)", lower):
        age = "baby"
    elif re.search(r"(^|[\/_\-\s])(child|kid|儿童)([\/_\-\s.]|$)", lower):
        age = "child"
    elif re.search(r"(^|[\/_\-\s])(teen|youth|青少年)([\/_\-\s.]|$)", lower):
        age = "teen"

    taxonomies = []
    parts = rel_path.replace("\\", "/").split("/")
    if len(parts) > 1:
        for seg in parts[:-1]:
            clean = seg.strip()
            if clean and not re.match(r"^(images|raw_images|demo|\(根目录\))$", clean, re.I):
                if clean not in taxonomies:
                    taxonomies.append(clean)

    rules = [
        (r"(standing|站)", "Standing"),
        (r"(sitting|kneeling|坐|跪)", "Sitting or kneeling"),
        (r"(lying|卧|躺)", "Lying down"),
        (r"(combat|fight|action|战斗|打斗)", "Combat"),
        (r"(lighting|shadow|光影)", "Dramatic lighting"),
        (r"(prop|sword|weapon|道具)", "Prop"),
        (r"(back|背面)", "Back"),
        (r"(side|侧面)", "Side"),
        (r"(front|正面)", "Front"),
    ]
    for pattern, label in rules:
        if re.search(pattern, lower):
            taxonomies.append(label)

    return {"clothing": clothing, "gender": gender, "age": age, "taxonomies": taxonomies}


def compress_raw_images() -> int:
    if not RAW_DIR.exists():
        return 0

    converted = 0
    for src_path in sorted(RAW_DIR.rglob("*")):
        if not src_path.is_file() or src_path.name.startswith("."):
            continue
        if src_path.suffix.lower() not in IMAGE_EXTS:
            continue

        rel = src_path.relative_to(RAW_DIR)
        dest_path = (IMG_DIR / rel).with_suffix(".webp")
        dest_path.parent.mkdir(parents=True, exist_ok=True)

        if dest_path.exists() and dest_path.stat().st_mtime >= src_path.stat().st_mtime:
            continue

        with Image.open(src_path) as im:
            im = ImageOps.exif_transpose(im)
            if im.mode not in ("RGB", "RGBA"):
                im = im.convert("RGB")
            w, h = im.size
            long_edge = max(w, h)
            if long_edge > MAX_LONG_EDGE:
                scale = MAX_LONG_EDGE / long_edge
                im = im.resize((int(w * scale), int(h * scale)), Image.Resampling.LANCZOS)
            # 保存为 WebP 且不写入 exif，兼顾体积与隐私
            im.save(dest_path, format="WEBP", quality=WEBP_QUALITY, method=4)
            converted += 1
            print(f"[压缩] {rel} -> {dest_path.relative_to(ROOT)}")

    return converted


def load_saved_tags() -> dict:
    merged = {}
    for candidate in (ROOT / "sketch-pra-tags.json", IMG_DIR / "sketch-pra-tags.json"):
        if candidate.exists():
            try:
                data = json.loads(candidate.read_text(encoding="utf-8"))
                tags = data.get("tags", data) if isinstance(data, dict) else {}
                if isinstance(tags, dict):
                    merged.update(tags)
            except Exception as exc:
                print(f"[警告] 读取 {candidate} 失败: {exc}")
    return merged


def build_manifest() -> int:
    IMG_DIR.mkdir(parents=True, exist_ok=True)
    saved_tags = load_saved_tags()
    images_list = []

    for img_path in sorted(IMG_DIR.rglob("*")):
        if not img_path.is_file() or img_path.name.startswith("."):
            continue
        if img_path.suffix.lower() not in IMAGE_EXTS:
            continue

        rel_in_images = img_path.relative_to(IMG_DIR).as_posix()
        folder = str(img_path.relative_to(IMG_DIR).parent.as_posix())
        if folder == ".":
            folder = "(根目录)"

        orientation = "unknown"
        try:
            with Image.open(img_path) as im:
                im = ImageOps.exif_transpose(im)
                w, h = im.size
                orientation = "portrait" if h >= w else "landscape"
        except Exception:
            pass

        saved = saved_tags.get(rel_in_images) or saved_tags.get(f"images/{rel_in_images}")
        inferred = infer_tags_from_path(rel_in_images)

        images_list.append(
            {
                "path": rel_in_images,
                "name": img_path.name,
                "folder": folder,
                "src": f"images/{rel_in_images}",
                "orientation": (saved or {}).get("orientation") or orientation,
                "clothing": (saved or {}).get("clothing") or inferred["clothing"],
                "gender": (saved or {}).get("gender") or inferred["gender"],
                "age": (saved or {}).get("age") or inferred["age"],
                "taxonomies": (saved or {}).get("taxonomies") or inferred["taxonomies"],
                "credit": (saved or {}).get("credit") or "",
                "tagged": bool((saved or {}).get("tagged", False)),
            }
        )

    payload = {
        "version": 1,
        "title": "SketchPra 在线图库",
        "generatedAt": int(time.time() * 1000),
        "count": len(images_list),
        "images": images_list,
    }
    MANIFEST_PATH.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"[完成] 已生成 {MANIFEST_PATH.name}，共收录 {len(images_list)} 张图片。")
    return len(images_list)


if __name__ == "__main__":
    n = compress_raw_images()
    if n:
        print(f"[压缩完成] 本次共处理 {n} 张新图片。")
    build_manifest()
