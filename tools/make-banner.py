"""Makes the HOME menu banner of the .cia from the project's icon.

The upstream Xash3DS banner.bnr supplies the 3D scene: a flat 256x128 RGBA4444 picture. Only
that picture is replaced, and its sound is silenced.
Usage: python tools/make-banner.py <upstream banner.bnr> <out banner.bnr> [<preview.png>]
"""
import struct, sys
from PIL import Image, ImageDraw, ImageFont

W, H, BYTES = 256, 128, 256 * 128 * 2


def unpack_lz11(data):
    assert data[0] == 0x11
    size = int.from_bytes(data[1:4], 'little')
    i, out = 4, bytearray()
    while len(out) < size:
        flags = data[i]; i += 1
        for bit in range(8):
            if len(out) >= size:
                break
            if not flags & (0x80 >> bit):
                out.append(data[i]); i += 1
                continue
            kind = data[i] >> 4
            if kind == 0:
                length = (((data[i] & 15) << 4) | (data[i + 1] >> 4)) + 0x11; i += 1
            elif kind == 1:
                length = (((data[i] & 15) << 12) | (data[i + 1] << 4) | (data[i + 2] >> 4)) + 0x111; i += 2
            else:
                length = kind + 1
            back = (((data[i] & 15) << 8) | data[i + 1]) + 1; i += 2
            for _ in range(length):
                out.append(out[-back])
    return out


def pack_lz11(data):
    """Matches of 3 to 16 bytes are enough for a picture that is mostly empty."""
    out, i, seen = bytearray([0x11]) + len(data).to_bytes(3, 'little'), 0, {}
    while i < len(data):
        flags, chunk = 0, bytearray()
        for bit in range(8):
            if i >= len(data):
                break
            key, length, back = bytes(data[i:i + 3]), 0, 0
            last = seen.get(key)
            if last is not None and i - last <= 4096:
                while length < 16 and i + length < len(data) and data[last + length] == data[i + length]:
                    length += 1
                back = i - last
            if length >= 3:
                flags |= 0x80 >> bit
                chunk += bytes([((length - 1) << 4) | ((back - 1) >> 8), (back - 1) & 255])
                step = length
            else:
                chunk.append(data[i]); step = 1
            for at in range(i, i + step):
                seen[bytes(data[at:at + 3])] = at
            i += step
        out.append(flags); out += chunk
    return out


def tiled():
    """Pixel places in storage order: 8x8 tiles, Morton order inside each."""
    for top in range(0, H, 8):
        for left in range(0, W, 8):
            for n in range(64):
                x = (n & 1) | (n >> 1 & 2) | (n >> 2 & 4)
                y = (n >> 1 & 1) | (n >> 2 & 2) | (n >> 3 & 4)
                yield left + x, top + y


def picture():
    image = Image.new('RGBA', (W, H), (0, 0, 0, 0))
    art = Image.open('native/cstrike/cs3ds_art.png').convert('RGBA')
    art.thumbnail((100, 100), Image.LANCZOS)
    image.alpha_composite(art, (8, (H - art.height) // 2))
    draw = ImageDraw.Draw(image)
    big = ImageFont.truetype('C:/Windows/Fonts/arialbd.ttf', 27)
    small = ImageFont.truetype('C:/Windows/Fonts/arialbd.ttf', 14)
    for y, text, font in ((34, 'CS 3DS', big), (64, 'EDITION', big), (98, 'Counter-Strike 1.6', small)):
        draw.text((116, y), text, font=font, fill=(255, 255, 255, 255), anchor='lm',
                  stroke_width=2, stroke_fill=(20, 40, 70, 255))
    return image


def main(source, target, preview=None):
    bnr = bytearray(open(source, 'rb').read())
    cgfx_at, sound_at = struct.unpack_from('<I', bnr, 8)[0], struct.unpack_from('<I', bnr, 0x84)[0]
    cgfx = unpack_lz11(bnr[cgfx_at:sound_at])
    assert cgfx[:4] == b'CGFX'
    at = len(cgfx) - BYTES   # the picture's pixels end the file
    image = picture()
    pixels = image.load()
    for i, (x, y) in enumerate(tiled()):
        r, g, b, a = (v >> 4 for v in pixels[x, y])
        struct.pack_into('<H', cgfx, at + 2 * i, r << 12 | g << 8 | b << 4 | a)
    packed = pack_lz11(cgfx)
    assert unpack_lz11(packed) == cgfx
    sound = bytearray(bnr[sound_at:])
    data = sound.find(b'DATA')
    assert sound[:4] == b'CWAV' and data > 0
    sound[data + 32:] = bytes(len(sound) - data - 32)
    head = bnr[:cgfx_at]
    body = head + packed
    body += bytes(-len(body) % 16)
    struct.pack_into('<I', head, 0x84, len(body))
    body[0x84:0x88] = head[0x84:0x88]
    open(target, 'wb').write(body + sound)
    if preview:
        shown = Image.new('RGBA', (W, H), (235, 235, 235, 255))
        shown.alpha_composite(image)
        shown.resize((W * 3, H * 3), Image.NEAREST).save(preview)


main(*sys.argv[1:])
