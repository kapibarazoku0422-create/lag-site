#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
世界一重いサイト  ---  重量アセット生成スクリプト

阿部寛のホームページ (約 27KB) の対極を目指し、
「圧縮できない」「パースが遅い」「スタイル解決が終わらない」アセットを機械生成する。

    python build.py            # 既定 (約 20MB)
    python build.py --mb 200   # 本気モード (GitHub Pages は 1GB まで)
    python build.py --clean    # 生成物を全部消す

サイト本体はこのスクリプトを実行しなくても動く。
実行するとブラウザ側の生成に加えて「転送量」という軸でも重くなる。
"""

import argparse
import json
import os
import random
import shutil  # noqa: F401
import struct
import sys
import zlib

ROOT = os.path.dirname(os.path.abspath(__file__))
ASSETS = os.path.join(ROOT, "assets")
CSSDIR = os.path.join(ROOT, "css")

NL = "\n"

# ---------------------------------------------------------------- PNG 生成
# 中身を完全なランダムノイズにすることで zlib も gzip も Brotli も一切効かない。
# 「転送量」という軸で確実に重くするための、最も正直な手段。

def _chunk(tag, data):
    return (struct.pack(">I", len(data)) + tag + data
            + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF))


def write_noise_png(path, w, h):
    """w x h の 24bit ランダムノイズ PNG を無圧縮で書き出す。"""
    row_bytes = w * 3
    body = os.urandom(row_bytes * h)
    raw = bytearray()
    for y in range(h):
        raw.append(0)                                   # filter type: None
        raw += body[y * row_bytes:(y + 1) * row_bytes]

    png = b"\x89PNG\r\n\x1a\n"
    png += _chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 2, 0, 0, 0))
    png += _chunk(b"IDAT", zlib.compress(bytes(raw), 0))   # level 0 = 無圧縮
    png += _chunk(b"IEND", b"")

    with open(path, "wb") as f:
        f.write(png)
    return len(png)


# ---------------------------------------------------------------- CSS 生成
# 効かせたいのは転送量ではなく「スタイル解決の回数」。
# 1ルールを短く保って、バイト数あたりのセレクタ数を稼ぐ。
# 右端が span[data-n] なので、span を1つ足すたびに全ルールが候補になる。

PROPS = [
    "box-shadow:{a}px {b}px {c}px #{h}",
    "background:linear-gradient({deg}deg,#{h},#{h2})",
    "border-radius:{a}px {b}px {c}px {a}px",
    "text-shadow:{a}px {b}px {c}px #{h}",
    "filter:hue-rotate({deg}deg)",
    "outline:{b}px dotted #{h}",
    "letter-spacing:.0{a}em",
    "background-position:{a}px {b}px",
]


def write_heavy_css(path, target_bytes):
    """target_bytes に収まるだけルールを詰め、(サイズ, セレクタ数) を返す。"""
    rng = random.Random(1226)
    written = 0
    n = 0
    sel_tpl = '.g{0} .heavy-{1}>span[data-n="{2}"]:not(.abe-{3})'
    with open(path, "w", encoding="utf-8", newline=NL) as f:
        f.write("/* 自動生成: 開かないでください */" + NL)
        buf = []
        while written < target_bytes:
            n += 1
            sel = sel_tpl.format(n, rng.randrange(9999),
                                 rng.randrange(99999), rng.randrange(999))
            decl = PROPS[n % len(PROPS)].format(
                a=rng.randrange(1, 40), b=rng.randrange(1, 40),
                c=rng.randrange(1, 60), deg=rng.randrange(360),
                h="%06x" % rng.randrange(0x1000000),
                h2="%06x" % rng.randrange(0x1000000))
            rule = sel + "{" + decl + "}" + NL
            buf.append(rule)
            written += len(rule)
            if len(buf) >= 8000:
                f.write("".join(buf))
                buf = []
        f.write("".join(buf))
    return os.path.getsize(path), n


# ---------------------------------------------------------------- JSON 生成
# JSON.parse を主スレッドで走らせて固まらせるための燃料。

def write_heavy_json(path, target_bytes):
    rng = random.Random(721)
    rows = []
    size = 0
    n = 0
    while size < target_bytes:
        n += 1
        rows.append({
            "id": n,
            "name": "重量物 #{0}".format(n),
            "hash": "%032x" % rng.getrandbits(128),
            "vector": [round(rng.random(), 12) for _ in range(16)],
            "note": "阿部寛のホームページはこれを 1 バイトも読み込まない",
        })
        size += 420
    with open(path, "w", encoding="utf-8", newline=NL) as f:
        json.dump({"generated": True, "rows": rows}, f, ensure_ascii=False)
    return os.path.getsize(path), n


# ---------------------------------------------------------------- 補助

def human(n):
    for unit in ("B", "KB", "MB", "GB"):
        if n < 1024:
            return "{0:.1f} {1}".format(n, unit)
        n /= 1024.0
    return "{0:.1f} TB".format(n)


def clean():
    # OneDrive や起動中のサーバがフォルダを掴んでいると rmdir が失敗するので、
    # ディレクトリは残して中身だけ消す。
    if os.path.isdir(ASSETS):
        for name in os.listdir(ASSETS):
            try:
                os.remove(os.path.join(ASSETS, name))
            except OSError as e:
                print("削除できません:", name, "-", e)
        print("削除: assets/ の中身")
    for p in (os.path.join(CSSDIR, "heavy.css"),
              os.path.join(ROOT, "assets-manifest.json")):
        if os.path.exists(p):
            os.remove(p)
            print("削除:", os.path.relpath(p, ROOT))


# ---------------------------------------------------------------- main

def main():
    ap = argparse.ArgumentParser(
        description="世界一重いサイトの重量アセットを生成する")
    ap.add_argument("--mb", type=float, default=20.0,
                    help="生成する合計サイズ (MB)。既定 20")
    ap.add_argument("--clean", action="store_true", help="生成物を削除して終了")
    args = ap.parse_args()

    if args.clean:
        clean()
        return 0

    total_target = int(args.mb * 1024 * 1024)
    if total_target < 1024 * 1024:
        print("1MB 未満は軽すぎます。それは阿部寛のホームページの領域です。")
        return 1

    os.makedirs(ASSETS, exist_ok=True)
    os.makedirs(CSSDIR, exist_ok=True)

    img_budget = int(total_target * 0.55)
    css_budget = int(total_target * 0.35)
    json_budget = int(total_target * 0.10)

    manifest = {"images": [], "css": [], "json": [], "total": 0}
    total = 0

    # --- 画像 (圧縮不能) -------------------------------------------
    n_img = 4
    per = img_budget // n_img
    side = max(256, int((per / 3.0) ** 0.5))     # 24bit なので 1px = 約3バイト
    print("画像を生成中: {0} 枚 x {1}x{1}px ...".format(n_img, side))
    for i in range(n_img):
        name = "noise-{0:02d}.png".format(i)
        sz = write_noise_png(os.path.join(ASSETS, name), side, side)
        total += sz
        manifest["images"].append({"src": "assets/" + name, "bytes": sz,
                                   "w": side, "h": side})
        print("  {0}  {1}".format(name, human(sz)))

    # --- CSS (セレクタ物量) ----------------------------------------
    print("巨大 CSS を生成中 ...")
    sz, nrules = write_heavy_css(os.path.join(CSSDIR, "heavy.css"), css_budget)
    total += sz
    manifest["css"].append({"src": "css/heavy.css", "bytes": sz,
                            "selectors": nrules})
    print("  css/heavy.css  {0}  ({1:,} セレクタ)".format(human(sz), nrules))

    # --- JSON (パース時間) -----------------------------------------
    print("巨大 JSON を生成中 ...")
    sz, nrows = write_heavy_json(os.path.join(ASSETS, "ballast.json"), json_budget)
    total += sz
    manifest["json"].append({"src": "assets/ballast.json", "bytes": sz,
                             "rows": nrows})
    print("  assets/ballast.json  {0}  ({1:,} 行)".format(human(sz), nrows))

    manifest["total"] = total
    with open(os.path.join(ROOT, "assets-manifest.json"), "w",
              encoding="utf-8", newline=NL) as f:
        json.dump(manifest, f, ensure_ascii=False, indent=2)

    abe = 27 * 1024      # 阿部寛のホームページ ≒ 27KB
    print("")
    print("合計: {0}".format(human(total)))
    print("阿部寛のホームページ比: 約 {0:,.0f} 倍".format(total / float(abe)))
    return 0


if __name__ == "__main__":
    sys.exit(main())
