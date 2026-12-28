"""Draws fictional documents: flat pages without perspective, one image each."""

import math
import random
from collections.abc import Callable
from dataclasses import dataclass, field
from functools import lru_cache
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFont

from .words import amount, date, invented_name, number, paragraph, script_of, sentence, words

LONG_SIDE = 960
A4 = 210 / 297


@dataclass(frozen=True)
class Assets:
    """Fonts by script, plus photos (cut from CC0 surfaces and environments)."""

    fonts: dict[str, list[str]]
    photos: list[Path] = field(default_factory=list)


@dataclass
class Page:
    rng: random.Random
    image: Image.Image
    draw: ImageDraw.ImageDraw
    assets: Assets
    language: str
    font_path: str
    heading_path: str
    ink: tuple[int, int, int]
    accent: tuple[int, int, int]
    margin: int

    @property
    def width(self) -> int:
        return self.image.width

    @property
    def height(self) -> int:
        return self.image.height

    def text(self, x: float, y: float, text: str, size: float, *, heading=False, fill=None) -> int:
        """Draws one line and returns its height."""
        font = load_font(self.heading_path if heading else self.font_path, int(size))
        self.draw.text((x, y), text, font=font, fill=fill or self.ink)
        return int(size * 1.35)

    def measure(self, text: str, size: float) -> float:
        return load_font(self.font_path, int(size)).getlength(text)

    def block(self, x: float, y: float, width: float, text: str, size: float, bottom=None) -> float:
        """Wraps text into a column and returns the y below it."""
        limit = bottom if bottom is not None else self.height - self.margin
        dense = self.language in ("japanese", "chinese")
        units, joiner = (list(text), "") if dense else (text.split(), " ")
        leading = size * self.rng.uniform(1.25, 1.5)
        line = ""
        for unit in units:
            candidate = f"{line}{joiner}{unit}" if line else unit
            if line and self.measure(candidate, size) > width:
                if y + size > limit:
                    return y
                self.text(x, y, line, size)
                y += leading
                line = unit
            else:
                line = candidate
        if line and y + size <= limit:
            self.text(x, y, line, size)
            y += leading
        return y

    def rule(self, x0: float, y0: float, x1: float, y1: float, width: int = 1, fill=None) -> None:
        self.draw.line((x0, y0, x1, y1), fill=fill or self.ink, width=width)

    def photo(self, box: tuple[float, float, float, float]) -> None:
        x0, y0, x1, y1 = (int(v) for v in box)
        if x1 - x0 < 4 or y1 - y0 < 4:
            return
        if not self.assets.photos or self.rng.random() < 0.2:
            self.draw.rectangle(box, fill=random_colour(self.rng))
            return
        with Image.open(self.rng.choice(self.assets.photos)) as source:
            photo = source.convert("RGB").resize((x1 - x0, y1 - y0))
        self.image.paste(photo, (x0, y0))

    def logo(self, x: float, y: float, size: float) -> None:
        shape = self.rng.choice(["ellipse", "rectangle", "triangle", "ring"])
        box = (x, y, x + size, y + size)
        if shape == "ellipse":
            self.draw.ellipse(box, fill=self.accent)
        elif shape == "ring":
            self.draw.ellipse(box, outline=self.accent, width=max(2, int(size / 6)))
        elif shape == "rectangle":
            self.draw.rectangle(box, fill=self.accent)
        else:
            self.draw.polygon(
                [(x, y + size), (x + size / 2, y), (x + size, y + size)], fill=self.accent
            )


@lru_cache(maxsize=2000)
def load_font(path: str, size: int) -> ImageFont.FreeTypeFont:
    return ImageFont.truetype(path, max(6, size))


def random_colour(rng: random.Random) -> tuple[int, int, int]:
    return (rng.randint(0, 255), rng.randint(0, 255), rng.randint(0, 255))


# Layouts. Each draws one page; none of them is shared between training and the held-out set.


def letter(p: Page) -> None:
    m, s = p.margin, p.rng.uniform(13, 17)
    y = float(m)
    if p.rng.random() < 0.7:
        p.logo(m, y, 44)
    p.text(p.width * 0.6, y, invented_name(p.rng), s * 1.3, heading=True)
    y += 90
    for line in (invented_name(p.rng), words(p.rng, p.language, 2), number(p.rng, 4)):
        y += p.text(m, y, line, s)
    y += 30
    p.text(p.width * 0.6, y, date(p.rng), s)
    y += 50
    y += p.text(m, y, words(p.rng, p.language, 4), s * 1.15, heading=True) + 12
    for _ in range(p.rng.randint(1, 5)):
        y = p.block(m, y, p.width - 2 * m, paragraph(p.rng, p.language, 4), s) + s
    if y < p.height - 130:
        signature(p, m, y + 20)


def signature(p: Page, x: float, y: float) -> None:
    points = [(x + i * 7, y + 20 + p.rng.uniform(-16, 16)) for i in range(p.rng.randint(8, 22))]
    p.draw.line(points, fill=(30, 40, 120), width=2, joint="curve")


def table_rows(p: Page, y: float, rows: int, columns: list[float], s: float, style: str) -> float:
    m, inner = p.margin, p.width - 2 * p.margin
    edges = [m + inner * c for c in columns]
    row = s * p.rng.uniform(1.6, 2.4)
    for index in range(rows + 1):
        if y + row > p.height - m:
            break
        if index == 0 or (style == "striped" and index % 2 == 0):
            shade = p.accent if index == 0 else tuple(int(230 + c * 0.09) for c in p.accent)
            p.draw.rectangle((m, y, p.width - m, y + row), fill=shade)
        for column, x in enumerate(edges):
            value = words(p.rng, p.language, 1) if column < 2 else amount(p.rng)
            p.text(x + 4, y + row * 0.18, value, s, fill=(255, 255, 255) if index == 0 else None)
        if style == "grid":
            for x in [*edges, p.width - m]:
                p.rule(x, y, x, y + row)
        if style != "striped":
            p.rule(m, y + row, p.width - m, y + row)
        y += row
    return y


def invoice(p: Page) -> None:
    m, s = p.margin, p.rng.uniform(12, 15)
    p.text(m, m, words(p.rng, p.language, 1), s * 2.4, heading=True, fill=p.accent)
    p.logo(p.width - m - 60, m, 60)
    y = m + 90.0
    for _ in range(4):
        p.text(m, y, f"{words(p.rng, p.language, 1)}: {number(p.rng, 6)}", s)
        y += p.text(p.width * 0.55, y, f"{words(p.rng, p.language, 1)}: {date(p.rng)}", s)
    y = table_rows(
        p, y + 40, p.rng.randint(3, 14), [0, 0.15, 0.55, 0.78], s,
        p.rng.choice(["grid", "lines", "striped"]),
    )  # fmt: skip
    y += 20
    for factor in (1, 1, 1.4):
        y += p.text(p.width * 0.58, y, words(p.rng, p.language, 1), s * factor)
        p.text(p.width * 0.8, y - s * factor * 1.35, amount(p.rng), s * factor)
    p.block(m, y + 40, p.width - 2 * m, paragraph(p.rng, p.language, 2), s * 0.85)


def form(p: Page) -> None:
    m, s = p.margin, p.rng.uniform(11, 15)
    p.draw.rectangle((m, m, p.width - m, m + 44), fill=p.accent)
    p.text(m + 10, m + 8, words(p.rng, p.language, 3), 22, heading=True, fill=(255, 255, 255))
    y = m + 70.0
    while y < p.height - m - 60:
        if p.rng.random() < 0.18:
            y += p.text(m, y, words(p.rng, p.language, 3), s * 1.3, heading=True) + 6
        columns = p.rng.choice([1, 2, 2, 3])
        cell = (p.width - 2 * m) / columns
        for column in range(columns):
            x = m + cell * column
            p.text(x, y, words(p.rng, p.language, 2), s * 0.8)
            box = (x, y + s * 1.2, x + cell - 12, y + s * 3)
            p.draw.rectangle(box, outline=p.ink, width=1)
            if p.rng.random() < 0.6:
                p.text(x + 6, y + s * 1.35, number(p.rng, 5), s, fill=(30, 40, 130))
        y += s * 3.8
        if p.rng.random() < 0.25:
            for _ in range(p.rng.randint(1, 3)):
                p.draw.rectangle((m, y, m + s, y + s), outline=p.ink, width=2)
                p.text(m + s * 1.8, y - 2, words(p.rng, p.language, 5), s * 0.9)
                y += s * 1.8


def receipt(p: Page) -> None:
    m, s = p.margin, p.width / p.rng.uniform(19, 26)
    y = float(m)
    for _ in range(3):
        text = invented_name(p.rng)
        p.text((p.width - p.measure(text, s)) / 2, y, text, s)
        y += s * 1.4
    y += s
    while y < p.height - m - s * 9:
        p.text(m, y, words(p.rng, p.language, 1), s)
        value = amount(p.rng)
        p.text(p.width - m - p.measure(value, s), y, value, s)
        y += s * 1.45
    p.rule(m, y, p.width - m, y, 2)
    p.text(m, y + s * 0.5, words(p.rng, p.language, 1), s * 1.5)
    y += s * 3.5
    x = float(m)
    while x < p.width - m:
        bar = p.rng.randint(1, 4)
        p.draw.rectangle((x, y, x + bar, y + s * 3), fill=p.ink)
        x += bar + p.rng.randint(1, 4)


def table(p: Page) -> None:
    m, s = p.margin, p.rng.uniform(9, 14)
    y = m + p.text(m, m, words(p.rng, p.language, 3), s * 1.8, heading=True) + 14.0
    count = p.rng.randint(3, 7)
    table_rows(
        p, y, p.rng.randint(12, 60), [i / count for i in range(count)], s,
        p.rng.choice(["grid", "lines", "striped"]),
    )  # fmt: skip


def plain(p: Page) -> None:
    m, s = p.margin, p.rng.uniform(12, 20)
    y = float(m)
    while y < p.height - m - s:
        previous = y
        y = p.block(m, y, p.width - 2 * m, paragraph(p.rng, p.language, 5), s) + s * 0.8
        if y - previous < s:
            break
        if p.rng.random() < 0.06:
            break


def columns(p: Page) -> None:
    m, s = p.margin, p.rng.uniform(9, 12)
    y = m + p.text(m, m, words(p.rng, p.language, 3), p.rng.uniform(26, 50), heading=True) + 12.0
    count = p.rng.choice([2, 2, 3])
    gap = 18
    cell = (p.width - 2 * m - gap * (count - 1)) / count
    for column in range(count):
        x, top = m + column * (cell + gap), y
        while top < p.height - m - 40:
            if p.rng.random() < 0.25:
                height = min(p.rng.uniform(70, 220), p.height - m - top)
                p.photo((x, top, x + cell, top + height))
                top += height + 12
            before = top
            top = p.block(x, top, cell, paragraph(p.rng, p.language, 4), s) + s
            if top - before < s * 1.5:
                break


def flyer(p: Page) -> None:
    m = p.margin
    if p.rng.random() < 0.6:
        p.photo((0, 0, p.width, p.height * p.rng.uniform(0.3, 1)))
    for _ in range(p.rng.randint(1, 5)):
        x, y = p.rng.uniform(0, p.width), p.rng.uniform(0, p.height)
        r = p.rng.uniform(30, 260)
        p.draw.ellipse((x - r, y - r, x + r, y + r), fill=random_colour(p.rng))
    size = p.rng.uniform(40, 90)
    y = p.height * p.rng.uniform(0.1, 0.4)
    for _ in range(p.rng.randint(1, 3)):
        y += p.text(m, y, words(p.rng, p.language, 1), size, heading=True)
    for _ in range(p.rng.randint(1, 5)):
        y += p.text(m, y, words(p.rng, p.language, 4), size * 0.32)


def ticket(p: Page) -> None:
    m, s = p.margin * 0.7, p.width / 34
    band = p.rng.uniform(0.15, 0.3) * p.height
    p.draw.rectangle((0, 0, p.width, band), fill=p.accent)
    p.text(m, band * 0.25, invented_name(p.rng), band * 0.45, heading=True, fill=(255, 255, 255))
    y = band + s
    while y < p.height - m - s * 2:
        p.text(m, y, words(p.rng, p.language, 1), s * 0.8)
        y += p.text(m + p.width * 0.25, y, f"{invented_name(p.rng)} {number(p.rng, 4)}", s * 1.1)
    if p.rng.random() < 0.6:
        side = min(p.height - band - 2 * m, p.width * 0.28)
        p.photo((p.width - m - side * 0.8, band + m, p.width - m, band + m + side))


def note(p: Page) -> None:
    s = p.rng.uniform(22, 38)
    style, step = p.rng.choice(["lined", "grid", "blank"]), s * 1.35
    pale = (170, 190, 220)
    for i in range(1, int(p.height / step) + 1):
        if style != "blank":
            p.rule(0, i * step, p.width, i * step, 1, pale)
    if style == "grid":
        for i in range(1, int(p.width / step) + 1):
            p.rule(i * step, 0, i * step, p.height, 1, pale)
    y = step * p.rng.randint(1, 3) - s * 0.9
    for _ in range(p.rng.randint(1, 18)):
        if y > p.height - step * 1.5:
            break
        p.text(p.margin, y, words(p.rng, p.language, p.rng.randint(1, 5)), s, fill=(25, 35, 110))
        y += step


def certificate(p: Page) -> None:
    for inset, width in ((14, 6), (28, 2)):
        p.draw.rectangle(
            (inset, inset, p.width - inset, p.height - inset), outline=p.accent, width=width
        )
    y = p.height * 0.18
    for size, count in ((44, 1), (18, 5), (32, 1), (16, 6), (16, 5)):
        text = invented_name(p.rng) if count == 1 else words(p.rng, p.language, count)
        p.text((p.width - p.measure(text, size)) / 2, y, text, size)
        y += size * 2
    signature(p, p.width * 0.2, y + 20)
    p.logo(p.width * 0.7, y, 70)


def sparse(p: Page) -> None:
    """Nearly empty pages, down to a completely blank sheet."""
    for _ in range(p.rng.randint(0, 3)):
        p.text(
            p.margin, p.rng.uniform(p.margin, p.height - 60), sentence(p.rng, p.language)[:40], 16
        )


def report(p: Page) -> None:
    """Held out: headings, a chart and captions."""
    m, s = p.margin, p.rng.uniform(12, 15)
    y = m + p.text(m, m, words(p.rng, p.language, 4), s * 2, heading=True) + 16.0
    y = p.block(m, y, p.width - 2 * m, paragraph(p.rng, p.language, 4), s) + 20
    height, inner = p.height * 0.28, p.width - 2 * m
    p.rule(m, y, m, y + height, 2)
    p.rule(m, y + height, p.width - m, y + height, 2)
    bars = p.rng.randint(4, 12)
    if p.rng.random() < 0.5:
        for i in range(bars):
            x = m + inner * (i + 0.2) / bars
            top = y + height * p.rng.uniform(0.1, 0.9)
            p.draw.rectangle((x, top, x + inner * 0.6 / bars, y + height), fill=p.accent)
    else:
        points = [
            (m + inner * i / bars, y + height * p.rng.uniform(0.1, 0.9)) for i in range(bars + 1)
        ]
        p.draw.line(points, fill=p.accent, width=3)
    y += height + 14
    y += p.text(m, y, words(p.rng, p.language, 5), s * 0.8) + 14
    p.block(m, y, inner, paragraph(p.rng, p.language, 12), s)


def menu(p: Page) -> None:
    """Held out: centred headings with dotted price lines."""
    s = p.rng.uniform(15, 20)
    title = invented_name(p.rng)
    p.text((p.width - p.measure(title, s * 2.6)) / 2, p.margin, title, s * 2.6, fill=p.accent)
    y = p.margin + s * 5
    while y < p.height - p.margin - s * 3:
        if p.rng.random() < 0.2:
            head = words(p.rng, p.language, 1)
            y += s
            p.text((p.width - p.measure(head, s * 1.3)) / 2, y, head, s * 1.3, fill=p.accent)
            y += s * 2.4
        p.text(p.margin, y, f"{words(p.rng, p.language, 3)} {'.' * 12}", s)
        p.text(p.width - p.margin - 70, y, f"{p.rng.randint(3, 48)}.50", s)
        y += s * 1.7


def questionnaire(p: Page) -> None:
    """Held out: numbered questions with answer circles."""
    m, s = p.margin, p.rng.uniform(12, 16)
    y, index = float(m), 1
    while y < p.height - m - s * 5:
        y = p.block(m, y, p.width - 2 * m, f"{index}. {sentence(p.rng, p.language)}", s) + 6
        cell = (p.width - 2 * m) / 5
        for column in range(5):
            x = m + cell * column
            filled = p.rng.random() < 0.2
            p.draw.ellipse((x, y, x + s, y + s), outline=p.ink, fill=p.ink if filled else None)
            p.text(x + s * 1.4, y - 2, str(column + 1), s * 0.9)
        y, index = y + s * 2.6, index + 1


def drawing(p: Page) -> None:
    """Held out: a line drawing with a title block."""
    m = p.margin
    p.draw.rectangle((m, m, p.width - m, p.height - m), outline=p.ink, width=2)
    cx, cy = p.width / 2, p.height * 0.42
    for _ in range(p.rng.randint(4, 11)):
        r = p.rng.uniform(20, p.width * 0.36)
        if p.rng.random() < 0.5:
            p.draw.ellipse((cx - r, cy - r, cx + r, cy + r), outline=p.ink)
        else:
            a = p.rng.uniform(0, math.pi)
            dx, dy = r * math.cos(a), r * math.sin(a)
            p.rule(cx - dx, cy - dy, cx + dx, cy + dy)
    p.draw.rectangle(
        (p.width * 0.55, p.height * 0.85, p.width - m, p.height - m), outline=p.ink, width=2
    )
    p.text(p.width * 0.57, p.height * 0.87, f"{invented_name(p.rng)} {number(p.rng, 4)}", 14)


@dataclass(frozen=True)
class Layout:
    draw: Callable[[Page], None]
    aspects: tuple[float, ...]
    weight: float
    handwritten: bool = False


SHEETS = (A4, A4, A4, 8.5 / 11, 1 / A4, 148 / 210)
TRAIN_LAYOUTS = {
    "letter": Layout(letter, SHEETS, 1.2),
    "invoice": Layout(invoice, SHEETS, 1.2),
    "form": Layout(form, SHEETS, 1.0),
    "receipt": Layout(receipt, (0.25, 0.33, 0.42, 0.55), 0.9),
    "table": Layout(table, SHEETS, 0.8),
    "plain": Layout(plain, SHEETS, 1.2),
    "columns": Layout(columns, SHEETS, 1.2),
    "flyer": Layout(flyer, SHEETS, 0.8),
    "ticket": Layout(ticket, (85.6 / 54, 2.2, 1.45), 0.5),
    "note": Layout(note, (*SHEETS, 1.0), 0.7, handwritten=True),
    "certificate": Layout(certificate, (1 / A4, A4), 0.4),
    "sparse": Layout(sparse, SHEETS, 0.6),
}
HOLDOUT_LAYOUTS = {
    "report": Layout(report, SHEETS, 1.0),
    "menu": Layout(menu, SHEETS, 1.0),
    "questionnaire": Layout(questionnaire, SHEETS, 1.0),
    "drawing": Layout(drawing, SHEETS, 0.7),
}
LANGUAGE_WEIGHTS = {
    "english": 4, "german": 4, "french": 3, "italian": 2, "spanish": 2, "polish": 1,
    "russian": 1, "greek": 1, "japanese": 1.5, "chinese": 1.2, "devanagari": 0.8,
}  # fmt: skip
HANDWRITING = ("caveat", "patrickhand", "kalam", "dancingscript")


def draw_document(
    seed: int, layouts: dict[str, Layout], assets: Assets
) -> tuple[Image.Image, float, str]:
    """Returns the page image, its aspect ratio (width / height) and the layout's name."""
    rng = random.Random(seed)
    name = rng.choices(list(layouts), [entry.weight for entry in layouts.values()])[0]
    layout = layouts[name]
    aspect = rng.choice(layout.aspects) * rng.uniform(0.97, 1.03)
    width = LONG_SIDE if aspect >= 1 else round(LONG_SIDE * aspect)
    height = round(width / aspect)
    known = [k for k in LANGUAGE_WEIGHTS if assets.fonts.get(script_of(k))]
    if layout.handwritten:
        known = [k for k in known if script_of(k) == "latin"]
    language = rng.choices(known, [LANGUAGE_WEIGHTS[k] for k in known])[0]
    fonts = assets.fonts[script_of(language)]
    if layout.handwritten:
        fonts = [f for f in fonts if any(h in f for h in HANDWRITING)] or fonts
    paper, ink = _paper(rng, name)
    image = Image.new("RGB", (width, height), paper)
    page = Page(
        rng=rng,
        image=image,
        draw=ImageDraw.Draw(image),
        assets=assets,
        language=language,
        font_path=rng.choice(fonts),
        heading_path=rng.choice(fonts),
        ink=ink,
        accent=tuple(rng.randint(10, 190) for _ in range(3)),
        margin=round(min(width, height) * rng.uniform(0.05, 0.13)),
    )
    layout.draw(page)
    return image, width / height, name


def _paper(rng: random.Random, name: str) -> tuple[tuple[int, int, int], tuple[int, int, int]]:
    roll = rng.random()
    if roll < 0.68:
        white = rng.randint(238, 255)
        return (white, white, max(0, white - rng.randint(0, 10))), (rng.randint(0, 60),) * 3
    if roll < 0.90 or name in ("receipt", "note"):
        base = [rng.randint(165, 255) for _ in range(3)]
        return tuple(base), (rng.randint(0, 50),) * 3
    dark = tuple(rng.randint(5, 90) for _ in range(3))
    return dark, (rng.randint(215, 255),) * 3


def to_texture(image: Image.Image, width: int, height: int) -> np.ndarray:
    """Stretches the page to one texture size; the renderer restores the aspect ratio."""
    return np.asarray(image.resize((width, height), Image.Resampling.LANCZOS))
