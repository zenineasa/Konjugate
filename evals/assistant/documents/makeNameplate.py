# Copyright © 2026 Zenin Easa Panthakkalakath
#
# The photo the assistant evaluation's picture case points to (docs/proposals/assistantDocuments.md, stage 2): an invented tank's
# nameplate, drawn here from nothing with Pillow, so there is nothing to license. A picture with no text in it for a PDF reader to find:
# the model reads it from the picture. Run it again after changing it: python3 evals/assistant/documents/makeNameplate.py

from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

here = Path(__file__).resolve().parent
image = Image.new('RGB', (900, 560), (92, 98, 104))
draw = ImageDraw.Draw(image)
# The plate: brushed steel, four rivets, a border.
draw.rounded_rectangle((40, 40, 860, 520), radius=24, fill=(205, 208, 210), outline=(60, 62, 64), width=6)
for x, y in ((70, 70), (830, 70), (70, 490), (830, 490)):
    draw.ellipse((x - 12, y - 12, x + 12, y + 12), fill=(150, 152, 154), outline=(70, 72, 74), width=3)
title = ImageFont.load_default(size=46)
body = ImageFont.load_default(size=34)
draw.text((450, 110), 'SUCTION TANK T-1', font=title, fill=(25, 25, 28), anchor='mm')
draw.line((110, 150, 790, 150), fill=(40, 40, 44), width=3)
rows = [('Volume', '0.8 m3'), ('Design pressure', '6 bar'), ('Surface pressure', '1.5 bar'), ('Test pressure', '9 bar'), ('Year', '2024')]
for index, (name, value) in enumerate(rows):
    y = 200 + index * 58
    draw.text((120, y), name, font=body, fill=(25, 25, 28), anchor='lm')
    draw.text((780, y), value, font=body, fill=(25, 25, 28), anchor='rm')
image.save(here / 'tank-t1-nameplate.png', optimize=True)
