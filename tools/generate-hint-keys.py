"""Writes native/cstrike/cz_hint_keys.h: the button pictures of the black bar, white with black
letters. All letters are round-ended strokes of one weight, so they read as one font."""
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
STROKE = 0.8  # half the width of a letter's line, in pixels
# Lines through points measured from the middle of the key, x right and y down.
LETTERS = {
    'A': [[(-2.6, 3.1), (0, -3.1), (2.6, 3.1)], [(-1.5, 1.1), (1.5, 1.1)]],
    'B': [[(-2, -3.1), (-2, 3.1), (0.9, 3.1), (2.1, 2.1), (2.1, 1.1), (0.9, 0), (-2, 0)],
          [(-2, -3.1), (0.7, -3.1), (1.8, -2.1), (1.8, -1), (0.7, 0)]],
    'X': [[(-2.4, -3), (2.4, 3)], [(2.4, -3), (-2.4, 3)]],
    'Y': [[(-2.5, -3.1), (0, 0), (2.5, -3.1)], [(0, 0), (0, 3.1)]],
    'Z': [[(-1.6, -2.8), (1.6, -2.8), (-1.6, 2.8), (1.6, 2.8)]],
    'L': [[(-1.5, -2.8), (-1.5, 2.8), (2, 2.8)]],
    'R': [[(-1.8, 2.8), (-1.8, -2.8), (0.8, -2.8), (1.9, -1.8), (1.9, -1), (0.8, 0), (-1.8, 0)],
          [(0.2, 0), (2, 2.8)]],
}
KEYS = (('A', 13, True), ('B', 13, True), ('X', 13, True), ('Y', 13, True), ('L', 11, False), ('R', 11, False))
# The two inner shoulder buttons: a wider key with two letters.
WIDE = (17, 11)


def near(x, y, a, b):
    dx, dy = b[0] - a[0], b[1] - a[1]
    t = max(0.0, min(1.0, ((x - a[0]) * dx + (y - a[1]) * dy) / (dx * dx + dy * dy)))
    return (x - a[0] - t * dx) ** 2 + (y - a[1] - t * dy) ** 2 <= STROKE * STROKE


def inside(x, y, size, round_key):
    half = size / 2
    if round_key:
        return x * x + y * y <= half * half
    corner = 2.5
    dx, dy = max(abs(x) - (half - corner), 0), max(abs(y) - (half - corner), 0)
    return dx * dx + dy * dy <= corner * corner


def picture(letter, size, round_key, samples=8):
    rows = []
    for row in range(size):
        line = ''
        for col in range(size):
            white = 0
            for i in range(samples):
                for j in range(samples):
                    x = col + (i + 0.5) / samples - size / 2
                    y = row + (j + 0.5) / samples - size / 2
                    if inside(x, y, size, round_key) and not any(
                            near(x, y, a, b) for path in LETTERS[letter] for a, b in zip(path, path[1:])):
                        white += 1
            line += '0123456789abcdef'[round(white * 15 / samples ** 2)]
        rows.append(line)
    return rows


out = ['// Made by tools/generate-hint-keys.py. One digit a pixel: how white it is, 0 to f.']
for letter, size, round_key in KEYS:
    out.append(f'static const char hintKey{letter}[{size}][{size + 1}]={{')
    out += [f'    "{row}",' for row in picture(letter, size, round_key)]
    out.append('};')


def shoulder(second, samples=8):
    width, height = WIDE
    paths = [[(x - 3.4, y) for x, y in path] for path in LETTERS['Z']]
    paths += [[(x * 0.85 + 3.4, y) for x, y in path] for path in LETTERS[second]]
    rows = []
    for row in range(height):
        line = ''
        for col in range(width):
            white = 0
            for i in range(samples):
                for j in range(samples):
                    x = col + (i + 0.5) / samples - width / 2
                    y = row + (j + 0.5) / samples - height / 2
                    corner = 2.5
                    dx = max(abs(x) - (width / 2 - corner), 0)
                    dy = max(abs(y) - (height / 2 - corner), 0)
                    if dx * dx + dy * dy <= corner * corner and not any(
                            near(x, y, a, b) for path in paths for a, b in zip(path, path[1:])):
                        white += 1
            line += '0123456789abcdef'[round(white * 15 / samples ** 2)]
        rows.append(line)
    return rows


for second in ('L', 'R'):
    out.append(f'static const char hintKeyZ{second}[{WIDE[1]}][{WIDE[0] + 1}]={{')
    out += [f'    "{row}",' for row in shoulder(second)]
    out.append('};')
(ROOT / 'native/cstrike/cz_hint_keys.h').write_text('\n'.join(out) + '\n', newline='\n')
