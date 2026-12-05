"""Makes every app icon from the drawings beside this file: python design/brand/icons.py (needs Pillow and pnpm).

app-icon.svg is the icon; app-icon-small.svg is for 48 px and under, where the gap has to be wider to stay open;
app-icon-mac.svg has the margin around its tile that Mac icons have. mark-small.svg, without a tile, is the Mac's
menu bar icon (it takes the menu bar's color).
"""
import os
import shutil
import struct
import subprocess
import sys
import tempfile
from io import BytesIO

from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(os.path.dirname(HERE))
ICONS = os.path.join(REPO, "src-tauri", "icons")
SMALL = 48


def rendered(name, size, out):
    """One drawing at one size, by Tauri's own icon maker."""
    subprocess.run(["pnpm", "tauri", "icon", os.path.join(HERE, name), "-o", out, "-p", str(size)], cwd=REPO, check=True, capture_output=True, shell=sys.platform == "win32")
    return Image.open(os.path.join(out, f"{size}x{size}.png")).convert("RGBA")


def full(name, out):
    subprocess.run(["pnpm", "tauri", "icon", os.path.join(HERE, name), "-o", out], cwd=REPO, check=True, capture_output=True, shell=sys.platform == "win32")


with tempfile.TemporaryDirectory() as tmp:
    big, mac = os.path.join(tmp, "big"), os.path.join(tmp, "mac")
    full("app-icon.svg", big)
    full("app-icon-mac.svg", mac)
    for f in os.listdir(ICONS):
        if f in os.listdir(big) and f.endswith(".png"):
            shutil.copy(os.path.join(big, f), ICONS)
            size = Image.open(os.path.join(big, f)).width
            if size <= SMALL:
                rendered("app-icon-small.svg", size, os.path.join(tmp, f"s{size}")).save(os.path.join(ICONS, f))
    shutil.copy(os.path.join(mac, "icon.icns"), ICONS)
    # Tauri takes the first one for the tray and the window; 32 stays sharp on high-resolution screens too.
    sizes = [32, 16, 24, 48, 64, 256]
    layers = {s: rendered("app-icon-small.svg" if s <= SMALL else "app-icon.svg", s, os.path.join(tmp, f"i{s}")) for s in sizes}
    blobs = []
    for s in sizes:
        b = BytesIO()
        layers[s].save(b, "PNG")
        blobs.append(b.getvalue())
    head, at = struct.pack("<HHH", 0, 1, len(sizes)), 6 + 16 * len(sizes)
    for s, b in zip(sizes, blobs):
        head += struct.pack("<BBBBHHII", s % 256, s % 256, 0, 0, 1, 32, len(b), at)
        at += len(b)
    with open(os.path.join(ICONS, "icon.ico"), "wb") as f:
        f.write(head + b"".join(blobs))
    rendered("mark-small.svg", 44, os.path.join(tmp, "tray")).save(os.path.join(ICONS, "tray-mac.png"))
print("icons made in", ICONS)
