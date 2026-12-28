"""Makes the two still game pictures of the welcome tour from screenshots of the top screen.
The pictures are of the user's own game files, so they stay out of Git: both the screenshots and
the result live in reports/local/welcome-art/. A build without them shows the wallpaper instead.

    python tools/generate-welcome-art.py team.png play.png
"""
import sys
import zlib
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / 'reports/local/welcome-art'


def main():
    if len(sys.argv) != 3:
        sys.exit(__doc__)
    OUT.mkdir(parents=True, exist_ok=True)
    for name, source in zip(('team', 'play'), sys.argv[1:]):
        image = Image.open(source).convert('RGB')
        if image.size != (400, 240):
            sys.exit(f'{source}: the top screen is 400x240, not {image.size}')
        # The 3DS framebuffer: columns, each from the bottom up, five-six-five.
        data = bytearray()
        for x in range(400):
            for y in range(239, -1, -1):
                r, g, b = image.getpixel((x, y))
                pixel = (r >> 3) << 11 | (g >> 2) << 5 | b >> 3
                data += pixel.to_bytes(2, 'little')
        packed = zlib.compress(bytes(data), 9)
        (OUT / f'cz_welcome_{name}.bin').write_bytes(packed)
        print(name, len(packed), 'bytes')


if __name__ == '__main__':
    main()
