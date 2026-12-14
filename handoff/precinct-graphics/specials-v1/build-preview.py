import argparse
import hashlib
import json
import math
from functools import lru_cache
from pathlib import Path

from PIL import Image, ImageChops, ImageDraw, ImageFont, ImageOps


ROOT = Path(__file__).resolve().parent
SIZE = (832, 468)
SCALE = SIZE[0] / 1600
GROUND = 820
LANCZOS = Image.Resampling.LANCZOS
PALETTE = ('#241b1b', '#f4e3d3', '#d2a887')
FONT = ImageFont.truetype('/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf', 15)


def pixel(x, y):
    return round(x * SCALE), round(y * SCALE)


def place(image, layer, x, y):
    image.paste(layer, (round(x), round(y)), layer)


def ease(u):
    return u * u * (3 - 2 * u)


def ramp(time, start, end):
    return min(1, max(0, (time - start) / (end - start)))


def lerp(first, last, u):
    return first + (last - first) * u


class Stage:
    def __init__(self, source):
        self.source = source
        self.manifest = json.loads((source / 'manifest.json').read_text())
        self.backdrop = ImageOps.fit(Image.open(source / 'arena.webp').convert('RGB'), SIZE, LANCZOS)
        self.backdrop = Image.blend(self.backdrop, Image.new('RGB', SIZE, '#2b2022'), .13)

    @lru_cache(maxsize=64)
    def cel(self, name, tilt):
        base, index = name.rsplit('-', 1)
        key = 'officerLight' if base == 'officer-light' else base
        frame = self.manifest[key][int(index)]
        scale = frame['scale'] * SCALE
        original = Image.open(self.source / f'{name}.webp').convert('RGBA')
        assert original.size == (frame['width'], frame['height']), name
        sprite = original.resize((round(frame['width'] * scale), round(frame['height'] * scale)), LANCZOS)
        anchor = round(frame['anchorX'] * scale), round(frame['anchorY'] * scale)
        if not tilt:
            return sprite, anchor
        # Rotating the complete game cel around the front boot keeps that foot planted.
        pivot = (round(anchor[0] - 139 * SCALE), anchor[1])
        plate = Image.new('RGBA', (780, 780))
        plate.paste(sprite, (390 - pivot[0], 390 - pivot[1]))
        plate = plate.rotate(tilt, Image.Resampling.BICUBIC)
        bbox = plate.getbbox()
        return plate.crop(bbox), (390 + anchor[0] - pivot[0] - bbox[0], 390 - bbox[1])

    def actor(self, scene, name, x, tilt=0):
        cel, (ax, ay) = self.cel(name, tilt)
        px, gy = pixel(x, GROUND)
        place(scene, cel, px - ax, gy - ay)

    def render(self, boxer, bx, officer, ox, label, tilt=0):
        shot = self.backdrop.copy()
        shade = Image.new('RGBA', SIZE)
        draw = ImageDraw.Draw(shade)
        for center, width in ((bx, 91), (ox, 101)):
            x, y = pixel(center, GROUND + 1)
            draw.ellipse((x-width*SCALE, y-5, x+width*SCALE, y+7), fill=(24, 13, 15, 110))
            draw.ellipse((x-width*SCALE*.62, y-3, x+width*SCALE*.62, y+4), fill=(24, 13, 15, 152))
        shot.paste(shade, (0, 0), shade)
        self.actor(shot, boxer, bx)
        self.actor(shot, officer, ox, tilt)
        draw = ImageDraw.Draw(shot)
        right = 21 + math.ceil(draw.textlength(label, FONT))
        draw.rounded_rectangle((12, 12, right, 39), radius=3, fill=PALETTE[0])
        draw.text((17, 15), label, font=FONT, fill=PALETTE[1])
        return shot


def star(draw, center, size, outer, inner):
    x, y = center
    rays = ((-1, -.02), (-.28, -.16), (-.42, -.85), (-.02, -.36), (.30, -.92),
            (.20, -.24), (1, -.38), (.38, .08), (.59, .54), (.16, .27),
            (-.02, .92), (-.22, .29), (-.64, .62), (-.32, .10))
    draw.polygon([(x + size * dx, y + size * dy) for dx, dy in rays], fill=outer)
    draw.polygon([(x + size * .59 * dx, y + size * .59 * dy) for dx, dy in rays], fill=inner)


def guard(scene, x, y, age):
    if not 0 <= age < 110:
        return
    px, py = pixel(x, y)
    radius = 16 + age / 12
    draw = ImageDraw.Draw(scene)
    bounds = (px - radius, py - radius, px + radius, py + radius)
    draw.arc(bounds, -123, 123, fill='#a1d1d1', width=3)
    draw.arc((px-radius+4, py-radius+4, px+radius-4, py+radius-4), -66, 66, fill='#f4ebe0', width=2)


def shot_frame(stage, time, down):
    ox, bx = (1120, 630) if down else (1170, 416)
    fire = 190
    elapsed = time - fire
    contact = 190 if down else 330
    muzzle = (ox - (170.13 if down else 188.32), GROUND - (317.79 if down else 461.17))
    expected_end = (676, muzzle[1] + (muzzle[0] - 676) * .85) if down else (muzzle[0] - 600, muzzle[1])
    if time < 0: officer = 'officer-0'
    elif time < 100: officer = 'officer-8'
    elif time < fire: officer = 'officer-9'
    elif time < 285: officer = 'officer-19' if down else 'officer-10'
    elif time < 330: officer = 'officer-9'
    elif time < 380: officer = 'officer-8'
    else: officer = 'officer-1'
    boxer = 'boxer-5' if down or 110 <= elapsed < 480 else 'boxer-0'
    if down and elapsed >= contact:
        boxer = 'boxer-6' if elapsed < contact + 260 else 'boxer-0'
        bx -= 49 * ease(ramp(elapsed, contact + 20, contact + 220))
    canvas = stage.render(boxer, bx, officer, ox, 'Вниз · попадание в приседе' if down else 'Прямой · присед после вспышки')
    draw = ImageDraw.Draw(canvas)
    if 0 <= elapsed <= 58:
        star(draw, pixel(*muzzle), 19 - elapsed / 5, '#d87b47', '#fff0bd')
    if 0 <= elapsed < contact:
        u = elapsed / contact
        x = lerp(muzzle[0], expected_end[0], u)
        y = lerp(muzzle[1], expected_end[1], u)
        past = max(0, u - .11)
        tail = pixel(lerp(muzzle[0], expected_end[0], past), lerp(muzzle[1], expected_end[1], past))
        head = pixel(x, y)
        draw.line((tail, head), fill='#8e4d43', width=5)
        draw.line((tail, head), fill='#f6b77c', width=2)
        draw.ellipse((head[0]-3, head[1]-3, head[0]+4, head[1]+3), fill='#fff0b8', outline='#733e33')
    if down and contact <= elapsed < contact + 85:
        star(draw, pixel(*expected_end), 16 - (elapsed-contact)/10, '#d88257', '#fdf2d1')
    return canvas


@lru_cache(maxsize=40)
def folder_sprite(angle, foreshorten):
    folder = Image.new('RGBA', (68, 46))
    draw = ImageDraw.Draw(folder)
    draw.polygon([(6, 8), (24, 8), (27, 4), (42, 4), (47, 8), (62, 8), (62, 39), (6, 39)], fill='#9f6946', outline='#352324', width=2)
    draw.polygon([(10, 11), (58, 11), (57, 34), (11, 34)], fill='#ead5ae', outline='#785947', width=1)
    draw.line((12, 13, 57, 13), fill='#a38065')
    draw.polygon([(8, 19), (62, 17), (61, 40), (7, 42)], fill='#c09565', outline='#352324', width=2)
    draw.line((11, 38, 57, 36), fill='#9a6c4d', width=2)
    draw.polygon([(18, 23), (36, 22), (37, 28), (18, 29)], fill='#e9cfaa')
    draw.line((21, 25, 30, 25), fill='#8e5743')
    folder = folder.resize((68, round(46 * foreshorten)), LANCZOS)
    return folder.rotate(angle, Image.Resampling.BICUBIC, expand=True)


def draw_folder(scene, x, y, angle, foreshorten):
    sprite = folder_sprite(angle, foreshorten)
    px, py = pixel(x, y)
    place(scene, sprite, px - sprite.width/2, py - sprite.height/2)


def paper_burst(scene, center, age, blocked):
    if not 0 <= age < 295:
        return
    for n, (vx, vy) in enumerate(((-.54, -.44), (-.17, -.73), (.31, -.65), (.57, -.31), (-.66, .22))):
        px, py = pixel(center[0] + age*vx, center[1] + age*vy + .0013*age*age)
        paper = Image.new('RGBA', (20, 15))
        draw = ImageDraw.Draw(paper)
        fill = '#ccb0a0' if blocked else '#e8d2b1'
        draw.polygon([(1, 3), (16, 1), (18, 11), (4, 13)], fill=fill, outline='#6d4e42')
        draw.line((5, 6, 14, 4), fill='#aa8872')
        draw.line((6, 9, 14, 7), fill='#aa8872')
        paper = paper.rotate((22 + n * 68 + age*.56) % 360, Image.Resampling.BICUBIC, expand=True)
        place(scene, paper, px - paper.width/2, py - paper.height/2)


def folder_frame(stage, time, blocked):
    ox, bx, release, travel = 1140, 466, 200, 470
    elapsed = time - release
    end = (bx + (110 if blocked else 76), 371)
    if time < 0: officer = 'officer-0'
    elif time < release: officer = 'officer-light-3'
    elif elapsed < 72: officer = 'officer-light-4'
    elif elapsed < 160: officer = 'officer-light-2'
    else: officer = 'officer-1'
    defender = 'boxer-4' if blocked and 270 <= elapsed < travel+180 else 'boxer-0'
    if elapsed >= travel:
        if not blocked and elapsed < travel + 195:
            defender = 'boxer-6'
        bx -= (19 if blocked else 67) * ease(ramp(elapsed, travel, travel + 170))
    canvas = stage.render(defender, bx, officer, ox, 'Папка · блок' if blocked else 'Папка · попадание')
    if 0 <= time < release:
        u = ease(ramp(time, 0, release))
        draw_folder(canvas, lerp(ox - 109, ox - 138, u), lerp(403, 386, u), round(lerp(-17, 7, u)), .87)
    if 0 <= elapsed < travel:
        u = elapsed/travel
        draw_folder(canvas, lerp(ox - 218, end[0], u), lerp(389, end[1], u) - 13 * math.sin(math.pi*u),
                    round(-13 + 19*math.sin(5*math.pi*u)), round(.39+.61*abs(math.cos(3.5*math.pi*u)), 2))
    if elapsed >= travel:
        age = elapsed - travel
        if blocked:
            guard(canvas, *end, age)
        elif age < 66:
            star(ImageDraw.Draw(canvas), pixel(*end), 14 - age/9, '#c67756', '#f1d8b5')
        paper_burst(canvas, end, age, blocked)
    return canvas


def slide_frame(stage, time, outcome):
    start = 1170
    boxer = 471
    blocked, miss = outcome == 'block', outcome == 'whiff'
    slide_start, strike = 190, 400
    # Block stops the slide earlier than a free travel. The contact remains in front of the defender.
    travel = 191 if blocked else 246
    slide = ramp(time, slide_start, strike)
    ox = start - travel * (1 - (1 - slide)**1.37)
    if miss:
        ox -= 24 * ease(ramp(time, strike, strike + 140))
    defender = 'boxer-0'
    if time < 0:
        officer, tilt = 'officer-0', 0
    elif time < 105:
        officer, tilt = 'officer-20', 0
    elif time < slide_start:
        officer, tilt = 'officer-21', 0
    elif time < 337:
        officer, tilt = 'officer-27', 2
    elif time < strike + 94:
        officer, tilt = 'officer-22', 7
    elif time < strike + 190:
        officer, tilt = 'officer-24', 3
    elif time < strike + 296:
        officer, tilt = 'officer-23', 0
    else:
        officer, tilt = 'officer-1', 0
    if blocked and 265 <= time < strike + 245:
        defender = 'boxer-4'
    if miss:
        boxer -= 157 * ease(ramp(time, 240, strike + 25))
        if 245 <= time < strike + 45:
            defender = 'boxer-10'
    elif time >= strike:
        boxer -= (35 if blocked else 101) * ease(ramp(time, strike + 40, strike + 285))
        if not blocked and time < strike + 285:
            defender = 'boxer-6'
    title = {'hit': 'Выпад · попадание', 'block': 'Выпад · блок', 'whiff': 'Выпад · промах'}[outcome]
    canvas = stage.render(defender, boxer, officer, ox, title, tilt)
    if slide_start <= time < strike + 105:
        draw = ImageDraw.Draw(canvas)
        for dx, dy, length in ((118, 4, 30), (143, 9, 42), (171, 15, 21)):
            x, y = pixel(ox + dx, GROUND + dy)
            draw.line((x, y, x + length*slide, y), fill='#ab8274', width=1)
    if blocked:
        guard(canvas, 566, 367, time - strike)
    elif not miss and strike <= time < strike + 91:
        star(ImageDraw.Draw(canvas), pixel(532, 370), 23 - (time-strike)/9, '#d6865a', '#fff0c6')
    return canvas


# Each sample's time is an animation clock. Contact/hold lengths are intentional GIF beats.
CLIPS = {
    'shot-straight': (shot_frame, False, 745, (110, 190, 350, 480), ('Прицел', 'Вспышка', 'Полёт', 'Присед под пулей')),
    'shot-down': (shot_frame, True, 760, (110, 190, 310, 380), ('Прицел', 'Вспышка', 'Полёт', 'Попадание')),
    'folder-hit': (folder_frame, False, 1020, (130, 200, 460, 700), ('Замах', 'Выпуск', 'Вращение', 'Листы и реакция')),
    'folder-block': (folder_frame, True, 1020, (130, 200, 560, 700), ('Замах', 'Выпуск', 'Блок до контакта', 'Рассыпавшиеся листы')),
    'slide-hit': (slide_frame, 'hit', 1040, (140, 280, 400, 530), ('Подготовка', 'Скольжение', 'Попадание', 'Восстановление')),
    'slide-block': (slide_frame, 'block', 1040, (140, 280, 400, 530), ('Подготовка', 'Скольжение', 'Блок', 'Восстановление')),
    'slide-whiff': (slide_frame, 'whiff', 1040, (140, 280, 400, 530), ('Подготовка', 'Скольжение', 'Промах', 'Восстановление')),
}


def sample_times(end):
    beats = {0, 100, 105, 110, 140, 190, 200, 265, 270, 277, 280, 285, 290, 310, 330, 337,
             350, 380, 400, 460, 480, 490, 530, 560, 670, 700, 750, 900, end}
    # GIF timings use centiseconds. Keep onset/impact exact and animate moving parts every 30 ms.
    return [-500, *sorted({time for time in beats if time < end and time % 10 == 0} |
                          set(range(0, end, 30)) | {round(end/10)*10})]


def squeeze(samples):
    frames, durations = [], []
    for frame, duration in samples:
        if frames and ImageChops.difference(frames[-1], frame).getbbox() is None:
            durations[-1] += duration
        else:
            frames.append(frame)
            durations.append(duration)
    return frames, durations


def save_gifs(key, frames, durations):
    # One palette per clip, derived from the arena and representative action frames.
    selected = frames[::max(1, len(frames)//12)]
    atlas = Image.new('RGB', (416, 234*len(selected)))
    for pos, frame in enumerate(selected):
        atlas.paste(frame.resize((416, 234), LANCZOS), (0, pos*234))
    palette = atlas.quantize(colors=256, method=Image.Quantize.MEDIANCUT)
    indexed = [frame.quantize(palette=palette, dither=Image.Dither.NONE) for frame in frames]
    first, *rest = indexed
    results = {}
    for speed in (1, 4):
        path = ROOT / f'{key}{"-slow" if speed == 4 else ""}.gif'
        first.save(path, append_images=rest, save_all=True, duration=[hold*speed for hold in durations], loop=0, disposal=1, optimize=True)
        with Image.open(path) as gif:
            holds = []
            for i in range(gif.n_frames):
                gif.seek(i)
                holds.append(gif.info['duration'])
            assert gif.size == SIZE and gif.info['loop'] == 0 and sum(holds) == sum(durations)*speed
            assert gif.n_frames >= 8
            results[str(speed)] = {'frames': len(holds), 'duration_ms': sum(holds), 'sha256': hashlib.sha256(path.read_bytes()).hexdigest()}
    return results


def decoded_at(key, clock):
    with Image.open(ROOT / f'{key}.gif') as gif:
        elapsed = -500
        for i in range(gif.n_frames):
            gif.seek(i)
            elapsed += gif.info['duration']
            if elapsed > clock:
                return gif.convert('RGB')
        raise ValueError(f'{key}: {clock}')


def build(source):
    stage = Stage(source)
    timings = {}
    width, height = 306, 172
    sheet = Image.new('RGB', (width*4, (height+28)*len(CLIPS)), '#2c2121')
    draw = ImageDraw.Draw(sheet)
    for row, (key, (make, variant, end, stamps, captions)) in enumerate(CLIPS.items()):
        samples = sample_times(end)
        frames, durations = squeeze((make(stage, time, variant), (samples[i+1]-time if i+1 < len(samples) else 680)) for i, time in enumerate(samples))
        timings[key] = {'links': save_gifs(key, frames, durations), 'contact_sheet_ms': stamps}
        for col, (time, label) in enumerate(zip(stamps, captions, strict=True)):
            x, y = col*width, row*(height+28)
            sheet.paste(decoded_at(key, time).resize((width, height), LANCZOS), (x, y))
            draw.text((x+10, y+height+4), f'{label} · {time} мс', font=FONT, fill=PALETTE[1])
    sheet.save(ROOT / 'contact-sheet.jpg', quality=94, subsampling=0)
    release_file = source / 'release.json'
    release = json.loads(release_file.read_text())['revision'] if release_file.exists() else None
    inputs = {path.name: hashlib.sha256(path.read_bytes()).hexdigest() for path in sorted(source.glob('*.webp'))}
    (ROOT / 'timelines.json').write_text(json.dumps({'art_revision': release, 'canvas': SIZE, 'assets_sha256': inputs, 'clips': timings}, indent=2) + '\n')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description='Render Officer special-move GIF prototypes.')
    parser.add_argument('source', type=Path, help='Directory with release WebP assets and fight/manifest.json')
    build(parser.parse_args().source)
