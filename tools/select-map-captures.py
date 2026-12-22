"""Turn private RGB565 top-screen captures into ranked, reviewable map photos."""
import argparse
import html
import json
import re
from pathlib import Path

from PIL import Image, ImageChops, ImageFilter, ImageStat


def load_frame(path):
    data = path.read_bytes()
    if len(data) != 400*240*2:
        raise ValueError(f"Incomplete frame: {path.name}")
    rgb = bytearray()
    for low, high in zip(data[::2], data[1::2]):
        value = low | (high << 8)
        rgb.extend(((value >> 11)*255//31, ((value >> 5)&63)*255//63, (value&31)*255//31))
    return Image.frombytes("RGB",(240,400),bytes(rgb)).transpose(Image.Transpose.ROTATE_90)


def image_score(image):
    gray = image.convert("L")
    mean = ImageStat.Stat(gray).mean[0]
    edges = ImageStat.Stat(gray.filter(ImageFilter.FIND_EDGES).crop((3,3,397,237))).mean[0]
    black = sum(gray.histogram()[:21]) / (400*240)
    return edges + 0.10*min(mean,135) - 28*black


def rank(frames):
    chosen = []
    for score, name, image in sorted(frames,key=lambda v:(-v[0],v[1])):
        thumb = image.resize((32,20),Image.Resampling.BOX)
        if any(sum(ImageStat.Stat(ImageChops.difference(thumb,old)).mean)/3 < 3
               for _,_,_,old in chosen):
            continue
        gray = image.convert("L")
        if gray.getextrema()[1] >= 32 and sum(gray.histogram()[:10]) < 0.95*400*240:
            chosen.append((score,name,image,thumb))
    return chosen


def make_gallery(raw, output, overrides):
    output.mkdir(parents=True,exist_ok=True)
    grouped = {}
    for path in sorted(raw.glob("*.raw")):
        match = re.fullmatch(r"([a-z0-9_]+)-([1-6])\.raw",path.name)
        if match:
            im = load_frame(path)
            grouped.setdefault(match[1],[]).append((image_score(im),path.stem,im))
    selected = {}
    gallery = []
    for map_name, frames in sorted(grouped.items()):
        ranked = rank(frames)
        if not ranked:
            raise ValueError(f"No usable images for {map_name}")
        preferred = overrides.get(map_name)
        if preferred:
            pair = next((i for i, frame in enumerate(ranked) if frame[1]+".png" == preferred), None)
            if pair is None:
                raise ValueError(f"Selected alternative missing or duplicate: {preferred}")
            ranked.insert(0,ranked.pop(pair))
        selected[map_name] = ranked[0][1]+".png"
        cards = []
        for index, (score,name,image,_) in enumerate(ranked):
            filename = name+".png"
            image.save(output/filename)
            cards.append(f'<a href="{filename}"><img src="{filename}" loading="lazy"><span>{name}'
                         f'{" · selected" if index == 0 else ""}</span></a>')
        gallery.append(f'<section><h2>{html.escape(map_name)}</h2><div>{"".join(cards)}</div></section>')
    (output/"selected.json").write_text(json.dumps(selected,indent=2)+"\n",encoding="utf-8")
    (output/"index.html").write_text("""<!doctype html><meta charset="utf-8"><title>CS 1.6 map captures</title>
<style>
body{background:#151612;color:#eee4cb;font:16px system-ui;margin:28px}
h1,h2{color:#e2c05b}section{border-top:1px solid #68501e;padding:12px 0}
section div{display:grid;grid-template-columns:repeat(auto-fill,minmax(170px,1fr));gap:12px}
a{color:#eee4cb;text-decoration:none;background:#24231c;display:grid}
img{width:100%;aspect-ratio:5/3}span{padding:7px}
</style><h1>CS 1.6 map captures</h1><p>First image in each group is the current thumbnail. Click any image for the full capture.</p>
""" + "\n".join(gallery),encoding="utf-8")
    print(f"{sum(map(len,grouped.values()))} frames, {len(selected)} chosen maps; alternates in {output}")


if __name__ == "__main__":
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("raw",type=Path)
    parser.add_argument("output",type=Path)
    parser.add_argument("--overrides",type=Path)
    args=parser.parse_args()
    overrides=json.loads(args.overrides.read_text()) if args.overrides else {}
    make_gallery(args.raw,args.output,overrides)
