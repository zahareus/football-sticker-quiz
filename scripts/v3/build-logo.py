import sys
from PIL import Image, ImageOps
gif, logo, out = sys.argv[1:4]
H, W = 64, 240                       # 2x of 32px header; ratio 3.75 = existing width/height attrs 120x32
CYCLE = 10000                        # ponytail: replay cadence baked into the file, no JS
lg = Image.open(logo).convert('RGBA')
# wordmark = dark pixels right of the old icon
txt = lg.crop((280, 0, lg.width, lg.height))
dark = txt.convert('L').point(lambda v: 255 if v < 128 else 0)
tb = dark.getbbox(); txt = txt.crop(tb)
# make wordmark pure ink on transparent (old file has near-white matte)
from PIL import ImageChops
L = txt.convert('L'); A = ImageChops.multiply(txt.split()[3], ImageOps.invert(L))
txt = Image.new('RGBA', txt.size, (17, 17, 17, 0)); txt.putalpha(A)
gap = 7; tw = W - H - gap; s = tw / txt.width
txt = txt.resize((tw, round(txt.height * s)), Image.LANCZOS)
src = Image.open(gif); box = (94, 103, 533, 547)  # union bbox of all frames
frames, durs = [], []
i = 0
while True:
    try: src.seek(i)
    except EOFError: break
    f = src.convert('L').crop(box).resize((H, H), Image.LANCZOS)
    a = ImageOps.invert(f)                      # white bg -> transparent, grey/shadow keep density
    st = Image.new('RGBA', (H, H), (0, 0, 0, 0)); st.putalpha(a)
    c = Image.new('RGBA', (W, H), (0, 0, 0, 0))
    c.alpha_composite(st, (0, 0)); c.alpha_composite(txt, (H + gap, (H - txt.height) // 2))
    frames.append(c); durs.append(src.info.get('duration', 40)); i += 1
STEP = 2                                        # ponytail: 12.5 fps, halves file size; STEP=1 if motion looks choppy
frames = frames[::STEP]; durs = [sum(durs[i:i+STEP]) for i in range(0, len(durs), STEP)]
HOLD = 147 // STEP                                      # last frame of the applied state, fade-out starts at 148
durs[HOLD] += CYCLE - sum(durs)                 # rest on the applied sticker, then fade + replay -> 10 s cycle
assert sum(durs) == CYCLE, sum(durs)
frames[0].save(out, save_all=True, append_images=frames[1:], duration=durs, loop=0, lossless=True, method=6)
frames[HOLD].save(out.replace('.webp', '-rest.png'))
print(len(frames), 'frames', sum(durs), 'ms')
