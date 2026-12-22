"""Pack replaceable front-menu tiles from the user's PPTX into a local SD asset."""

from argparse import ArgumentParser
from io import BytesIO
import json
from pathlib import Path
from struct import pack
from zipfile import ZipFile

from PIL import Image, ImageChops, ImageEnhance, ImageOps


TILES = ("image1.png", "image2.png", "image3.png", "image6.png",
         "image7.png", "image8.png", "image1.png")
SIZES = ((296, 92), (144, 70), (144, 70), (96, 90), (96, 90), (96, 90), (116, 70))


MAP_SIZE = (120, 78)


def pixels565(tile):
    return b"".join(pack("<H", ((r & 248) << 8) | ((g & 252) << 3) | (b >> 3))
                    for r, g, b in tile.convert("RGB").getdata())


def map_tile(path: Path):
    background = Image.new("RGB", MAP_SIZE, (25, 28, 28))
    if not path.is_file():
        return background
    with Image.open(path) as overview:
        photo = overview.convert("RGB")
    # The original GoldSrc radar overview uses pure green as its transparent key.
    red, green, blue = photo.split()
    key = ImageChops.multiply(red.point(lambda v: 255 if v == 0 else 0),
                              green.point(lambda v: 255 if v == 255 else 0))
    key = ImageChops.multiply(key, blue.point(lambda v: 255 if v == 0 else 0))
    alpha = ImageOps.invert(key)
    bounds = alpha.getbbox()
    if not bounds:
        return background
    photo.putalpha(alpha)
    thumbnail = ImageOps.contain(photo.crop(bounds), (112, 72), Image.Resampling.LANCZOS)
    background.paste(thumbnail, ((120-thumbnail.width)//2, (78-thumbnail.height)//2), thumbnail)
    return background


def menu_art(deck: Path, game: Path, destination: Path, captures: Path | None) -> None:
    selected = json.loads((captures/"selected.json").read_text()) if captures else {}
    brightness = captures/"brightness.json" if captures else None
    gamma = json.loads(brightness.read_text()) if brightness and brightness.is_file() else {}
    output = bytearray(b"CZMENU04" if captures else b"CZMENU03")
    with ZipFile(deck) as slides:
        for name, size in zip(TILES, SIZES):
            with Image.open(BytesIO(slides.read(f"ppt/media/{name}"))) as image:
                position = (0.5, 0.0) if name in ("image6.png", "image7.png") else (0.5, 0.5)
                photo = ImageOps.fit(image.convert("RGB"), size, Image.Resampling.LANCZOS,
                                     centering=position)
                output.extend(pixels565(ImageEnhance.Color(photo).enhance(0.86)))
    names = sorted(file.stem for file in (game / "maps").glob("*.bsp")
                   if file.stem.isascii() and file.stem.replace("_", "").isalnum()
                   and file.stem.islower())
    for name in names:
        identifier = name.encode("ascii")
        if len(identifier) >= 32:
            raise ValueError(f"Map name too long: {name}")
        output.extend(identifier.ljust(32, bytes(1)))
        output.extend(pixels565(map_tile(game / "overviews" / f"{name}.bmp")))
    if captures:
        for name in names:
            shot = selected.get(name)
            if not shot or Path(shot).name != shot or not shot.startswith(name+"-"):
                raise ValueError(f"No matching capture selected for {name}")
            with Image.open(captures/shot) as image:
                scene = image.convert("RGB")
                # A gentle lift gives dark original scenes enough contrast at thumbnail size.
                photo = ImageOps.fit(scene, MAP_SIZE, Image.Resampling.LANCZOS)
                photo = photo.point(lambda channel: round(255*(channel/255)**gamma.get(name, 0.78)))
                output.extend(name.encode("ascii").ljust(32, bytes(1)))
                output.extend(pixels565(photo))
    destination.write_bytes(output)


if __name__ == "__main__":
    parser = ArgumentParser(description=__doc__)
    parser.add_argument("deck", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("--game", type=Path, default=Path("Half-Life/cstrike"))
    parser.add_argument("--captures", type=Path)
    args = parser.parse_args()
    menu_art(args.deck, args.game, args.output, args.captures)
