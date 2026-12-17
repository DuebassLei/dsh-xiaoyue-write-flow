#!/usr/bin/env python3
"""从 handraw-style 资源包生成画室内置缩略图（vendor/handraw-style/thumbs）。

依赖 Pillow：pip install pillow
用法：python scripts/build-studio-thumbs.py --source D:/aicode/handraw-style-master
"""

import argparse
from pathlib import Path

from PIL import Image

THUMB_SIZE = 200
THUMB_QUALITY = 60


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--source", required=True, help="handraw-style 仓库根目录")
    parser.add_argument(
        "--out",
        default=str(Path(__file__).resolve().parent.parent / "vendor" / "handraw-style" / "thumbs"),
    )
    args = parser.parse_args()

    src = Path(args.source) / "images"
    out = Path(args.out)
    files = sorted(src.rglob("*.webp"))
    if not files:
        raise SystemExit(f"未找到图片：{src}")

    total = 0
    for source in files:
        target = out / source.relative_to(src)
        target.parent.mkdir(parents=True, exist_ok=True)
        with Image.open(source) as image:
            thumb = image.copy()
            thumb.thumbnail((THUMB_SIZE, THUMB_SIZE))
            thumb.save(target, "WEBP", quality=THUMB_QUALITY, method=4)
        total += target.stat().st_size
    print(f"generated {len(files)} thumbs, {total / 1024 / 1024:.2f} MB -> {out}")


if __name__ == "__main__":
    main()
