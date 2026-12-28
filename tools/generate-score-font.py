"""Writes native/cstrike/cz_score_font.h: the score display's letters, from DejaVu Sans Bold
(free licence, shipped with matplotlib), as 8-bit coverage."""
import pathlib
import matplotlib
from PIL import Image, ImageDraw, ImageFont

FONT = pathlib.Path(matplotlib.get_data_path()) / "fonts/ttf/DejaVuSans-Bold.ttf"
SIZES = (8, 11, 14, 17)
out = ["/* Made by tools/generate-score-font.py from DejaVu Sans Bold (Bitstream Vera licence). */",
       "typedef struct { unsigned short at; signed char left, top; unsigned char w, h, advance; } ScoreGlyph;"]
for size in SIZES:
    font = ImageFont.truetype(str(FONT), size)
    bits, glyphs = [], []
    for code in range(32, 127):
        c = chr(code)
        x0, y0, x1, y1 = font.getbbox(c, anchor="ls")
        w, h = max(0, x1 - x0), max(0, y1 - y0)
        glyphs.append("{%d,%d,%d,%d,%d,%d}" % (len(bits), x0, y0, w, h, round(font.getlength(c))))
        if w and h:
            image = Image.new("L", (w, h))
            ImageDraw.Draw(image).text((-x0, -y0), c, font=font, fill=255, anchor="ls")
            bits.extend(image.tobytes())
    out.append("static const unsigned char scoreBits%d[] = {" % size)
    out += [",".join(map(str, bits[i:i + 32])) + "," for i in range(0, len(bits), 32)]
    out.append("};")
    out.append("static const ScoreGlyph scoreGlyphs%d[95] = {%s};" % (size, ",".join(glyphs)))
pathlib.Path("native/cstrike/cz_score_font.h").write_text("\n".join(out) + "\n", newline="\n")
