#!/usr/bin/env python3
"""Render docs/demo.gif from REAL RemoteGuard CLI output (dev-only, not shipped).

Every line in the GIF is produced by running the commands below against examples/shop
(the eval fixture v01: a shop remote that trusts the client's price). Nothing is typed in by hand.

    npm run build
    python3 docs/demo/make_demo.py            # needs Pillow and DejaVu Sans Mono

The script puts a `remoteguard-mcp` shim (node dist/index.js) on PATH, so the command shown
is the command that ran, as if the package were installed with `npm i -g remoteguard-mcp`.
"""
import os
import stat
import subprocess
import sys
import tempfile
import textwrap

from PIL import Image, ImageDraw, ImageFont

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
OUT = os.path.join(ROOT, "docs", "demo.gif")
COMMANDS = [
    ("remoteguard-mcp scan examples/shop --min-severity critical", 9.5),
    ("remoteguard-mcp fix examples/shop/src/server/Shop.server.luau", 10.0),
]
COLS, ROWS = 104, 43
FONT = "/usr/share/fonts/truetype/dejavu/DejaVuSansMono.ttf"
BOLD = "/usr/share/fonts/truetype/dejavu/DejaVuSansMono-Bold.ttf"
SIZE = 14
BG = (24, 26, 33)
FG = (208, 212, 220)
DIM = (128, 134, 148)
GREEN = (126, 211, 133)
RED = (240, 113, 120)
CYAN = (110, 196, 232)
YELLOW = (236, 200, 110)
SQUARES = {"🟥": (230, 72, 72), "🟧": (240, 150, 60), "🟨": (230, 200, 70), "🟦": (80, 140, 230), "⬜": (200, 200, 200)}


def run(cmd: str) -> list[str]:
    shim_dir = tempfile.mkdtemp()
    shim = os.path.join(shim_dir, "remoteguard-mcp")
    with open(shim, "w") as f:
        f.write(f'#!/bin/sh\nexec node "{ROOT}/dist/index.js" "$@"\n')
    os.chmod(shim, os.stat(shim).st_mode | stat.S_IEXEC)
    env = dict(os.environ, PATH=shim_dir + os.pathsep + os.environ["PATH"])
    p = subprocess.run(cmd, shell=True, cwd=ROOT, env=env, capture_output=True, text=True)
    text = p.stdout + p.stderr  # stderr (the exit summary) prints last, as in a terminal
    lines = []
    for raw in text.rstrip("\n").split("\n"):
        lines.extend(textwrap.wrap(raw, COLS, replace_whitespace=False, drop_whitespace=False) or [""])
    lines.append(f"[exit code {p.returncode}]")
    return lines


def color_for(line: str, in_diff: bool) -> tuple:
    if line.startswith("[exit code"):
        return DIM
    if in_diff:
        if line.startswith("+") and not line.startswith("+++"):
            return GREEN
        if line.startswith("-") and not line.startswith("---"):
            return RED
        if line.startswith("@@"):
            return CYAN
    if line.startswith("#"):
        return CYAN
    if line.startswith("**What could happen") or line.startswith("**Attack"):
        return YELLOW
    if line.startswith("remoteguard:"):
        return RED
    return FG


class Term:
    def __init__(self):
        self.font = ImageFont.truetype(FONT, SIZE)
        self.bold = ImageFont.truetype(BOLD, SIZE)
        box = self.font.getbbox("M")
        self.cw = self.font.getlength("M")
        self.ch = int(SIZE * 1.35)
        self.pad = 16
        self.w = int(self.cw * COLS + self.pad * 2)
        self.h = int(self.ch * ROWS + self.pad * 2 + 26)
        self.lines: list[tuple[str, tuple, bool]] = []

    def frame(self) -> Image.Image:
        img = Image.new("RGB", (self.w, self.h), BG)
        d = ImageDraw.Draw(img)
        # window bar
        d.rectangle([0, 0, self.w, 26], fill=(36, 39, 48))
        for i, c in enumerate([(237, 106, 94), (245, 191, 79), (98, 197, 84)]):
            d.ellipse([12 + i * 20, 8, 24 + i * 20, 20], fill=c)
        d.text((self.w / 2 - 60, 5), "RemoteGuard CLI", font=self.font, fill=DIM)
        y = 26 + self.pad
        for text, col, bold in self.lines[-ROWS:]:
            x = self.pad
            for chunk in split_squares(text):
                if chunk in SQUARES:
                    s = self.ch - 6
                    d.rectangle([x + 1, y + 3, x + 1 + s, y + 3 + s], fill=SQUARES[chunk])
                    x += self.cw * 2
                else:
                    d.text((x, y), chunk, font=self.bold if bold else self.font, fill=col)
                    x += self.font.getlength(chunk)
            y += self.ch
        return img

    def add(self, text: str, col=FG, bold=False):
        self.lines.append((text, col, bold))


def split_squares(text: str) -> list[str]:
    out, buf = [], ""
    for ch in text:
        if ch in SQUARES:
            if buf:
                out.append(buf)
                buf = ""
            out.append(ch)
        else:
            buf += ch
    if buf:
        out.append(buf)
    return out


def main():
    if not os.path.exists(os.path.join(ROOT, "dist", "index.js")):
        sys.exit("Run `npm run build` first.")
    t = Term()
    frames: list[tuple[Image.Image, int]] = []

    def snap(ms: int):
        frames.append((t.frame(), ms))

    for n, (cmd, hold) in enumerate(COMMANDS):
        out = run(cmd)
        if n:
            t.lines.clear()
        prompt = "$ "
        t.add(prompt, GREEN, True)
        snap(500)
        # type the command
        for i in range(0, len(cmd) + 1, 3):
            t.lines[-1] = (prompt + cmd[:i], GREEN, True)
            snap(45)
        t.lines[-1] = (prompt + cmd, GREEN, True)
        snap(350)
        in_diff = False
        step = 3
        for i, line in enumerate(out):
            if line.startswith("--- a/"):
                in_diff = True
            elif in_diff and line == "":
                in_diff = False
            t.add(line, color_for(line, in_diff), line.startswith("#"))
            if i % step == step - 1:
                snap(70)
        snap(int(hold * 1000))

    total = sum(ms for _, ms in frames) / 1000
    print(f"{len(frames)} frames, {total:.1f}s")
    if total >= 30:
        sys.exit("GIF would be 30s or longer; shorten the holds.")
    imgs = [f.convert("P", palette=Image.ADAPTIVE, colors=32) for f, _ in frames]
    imgs[0].save(OUT, save_all=True, append_images=imgs[1:], duration=[ms for _, ms in frames], loop=0, optimize=True, disposal=1)
    print(f"wrote {OUT} ({os.path.getsize(OUT) // 1024} KB)")


if __name__ == "__main__":
    main()
