"""Regenerate NSIS bitmaps on Windows: python artwork.py (Pillow)."""
from pathlib import Path
from math import atan2, cos, hypot
from PIL import Image, ImageDraw, ImageFont

HERE = Path(__file__).resolve().parent
S = 8
BG = '#101014'


def wave(im, cx, cy, width):
    bars = [5, 10, 17, 9, 6, 15, 28, 19, 9, 5, 11, 22, 34, 25, 12, 7, 16, 23, 12, 7, 4]
    d = ImageDraw.Draw(im)
    for i, height in enumerate(bars):
        t = i / (len(bars) - 1)
        x = (cx + (t - .5) * width) * S
        r = width * S * .014
        h = height * width * S / 240
        color = tuple(round(a + t * (b-a)) for a, b in zip((160, 127, 255), (255, 192, 91)))
        d.rounded_rectangle((x-r, cy*S-h, x+r, cy*S+h), r, color)


def render():
    side = Image.new('RGB', (164*S, 314*S), BG)
    d = ImageDraw.Draw(side)
    font = ImageFont.truetype('seguibl.ttf', 27*S)
    d.text((34*S, 20*S), 'mango', font=font, fill='#FFF9F2', anchor='lt')
    mark = Image.new('RGBA', (13*S, 18*S))
    ImageDraw.Draw(mark).ellipse((0, 0, 13*S-1, 18*S-1), '#AA8BFF')
    mark = mark.rotate(-36, expand=True, resample=Image.Resampling.BICUBIC)
    side.paste(mark, (13*S, 16*S), mark)
    # Integral groove pitch keeps the rings separate at the smallest scale.
    for y in range(58*S, 264*S):
        for x in range(164*S):
            dx, dy = x/S-47, y/S-161
            radius = hypot(dx, dy)
            if radius > 94:
                continue
            angle = atan2(dy, dx)
            light = max(0, cos(2*angle + 1.2))**4
            v = 15 + 21*light + 8*(1+cos(radius*1.66)) if 39 < radius < 91 else 15
            color = (int(v), int(v*.93), int(v*1.38))
            if radius > 92.6:
                color = (157, 130, 231)
            elif radius < 34:
                color = (int(181+dy*.6), int(148+dy*.55), 255)
            if radius < 4.5:
                color = (16, 16, 20)
            side.putpixel((x, y), color)
    wave(side, 82, 282, 88)
    header = Image.new('RGB', (150*S, 57*S), BG)
    wave(header, 75, 28.5, 114)
    for name, img in [('vinyl', side), ('wave', header)]:
        img.resize((img.width//2, img.height//2), Image.Resampling.LANCZOS).save(HERE / (name+'-hd.bmp'))


if __name__ == '__main__':
    render()
