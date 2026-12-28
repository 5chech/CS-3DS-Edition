"""Makes native/cstrike/cz_lang_data.h from native/cstrike/lang/: bank.json (the user's phrase bank,
one object per English phrase) and extra.py (phrases the bank lacks). Run after changing either."""
import json, pathlib, re, sys, unicodedata

ROOT = pathlib.Path(__file__).resolve().parent.parent
LANG = ROOT / 'native/lang'
# code, the language's own name. The order is the order of the columns in extra.py and of the picker.
LANGUAGES = [('en', 'English'), ('fr-FR', 'Français'), ('de-DE', 'Deutsch'), ('es-ES', 'Español'),
    ('it-IT', 'Italiano'), ('pt-BR', 'Português (BR)'), ('pt-PT', 'Português (PT)'),
    ('nl-NL', 'Nederlands'), ('pl-PL', 'Polski'), ('ru-RU', 'Русский'), ('uk-UA', 'Українська'),
    ('cs-CZ', 'Čeština'), ('tr-TR', 'Türkçe'), ('ro-RO', 'Română'), ('hu-HU', 'Magyar'),
    ('sv-SE', 'Svenska'), ('da-DK', 'Dansk'), ('nb-NO', 'Norsk'), ('fi-FI', 'Suomi'),
    ('bg-BG', 'Български'), ('hr-HR', 'Hrvatski'), ('id-ID', 'Bahasa Indonesia')]
# The last two are kept in ../lang/more.txt, one "English|Hrvatski|Indonesia" line a phrase.
FIRST = LANGUAGES[:-2]

# Glyphs of our own, six columns wide like the console font's: capitals in rows 0-6, small in 2-6.
CAPS = {
 'Б': '###### ##.... ##.... #####. ##..## ##..## #####.',
 'Г': '###### ##.... ##.... ##.... ##.... ##.... ##....',
 'Ґ': '....## ###### ##.... ##.... ##.... ##.... ##....',
 'Д': '..###. .#.##. .#.##. .#.##. ##.##. ###### ##..##',
 'Ж': '##.#.# .#.#.# .####. ..##.. .####. ##.#.# ##.#.#',
 'З': '.####. ##..## ....## ..###. ....## ##..## .####.',
 'И': '##..## ##..## ##.### ###### ###.## ##..## ##..##',
 'Л': '..#### .##.## .##.## .##.## .##.## ##..## ##..##',
 'П': '###### ##..## ##..## ##..## ##..## ##..## ##..##',
 'У': '##..## ##..## ##..## .##### ....## ...##. .###..',
 'Ф': '..##.. .####. ##.#.# ##.#.# ##.#.# .####. ..##..',
 'Ц': '##.##. ##.##. ##.##. ##.##. ##.##. ###### ....##',
 'Ч': '##..## ##..## ##..## .##### ....## ....## ....##',
 'Ш': '##.#.# ##.#.# ##.#.# ##.#.# ##.#.# ##.#.# ######',
 'Щ': '#.#.#. #.#.#. #.#.#. #.#.#. #.#.#. ###### .....#',
 'Ъ': '###... .##... .##... .####. .##.## .##.## .####.',
 'Ы': '##...# ##...# ##...# ###..# ##.#.# ##.#.# ###..#',
 'Ь': '##.... ##.... ##.... #####. ##..## ##..## #####.',
 'Э': '.####. ##..## ....## ..#### ....## ##..## .####.',
 'Є': '.####. ##..## ##.... ####.. ##.... ##..## .####.',
 'Ю': '#..##. #.#..# #.#..# ###..# #.#..# #.#..# #..##.',
 'Я': '.##### ##..## ##..## .##### ..#.## .##.## ##..##',
}
SMALL = {
 'б': None,
 'в': '#####. ##..## #####. ##..## #####.',
 'г': '#####. ##.... ##.... ##.... ##....',
 'ґ': '#####. ##.... ##.... ##.... ##....',
 'д': '..###. .#.##. .#.##. ###### #....#',
 'ж': '##.#.# .####. ..##.. .####. ##.#.#',
 'з': '#####. ....## ..###. ....## #####.',
 'и': '##..## ##.### ###### ###.## ##..##',
 'к': '##..## ##.##. ####.. ##.##. ##..##',
 'л': '..#### .##.## .##.## .##.## ##..##',
 'м': '##...# ###.## ##.#.# ##...# ##...#',
 'н': '##..## ##..## ###### ##..## ##..##',
 'п': '###### ##..## ##..## ##..## ##..##',
 'т': '###### ..##.. ..##.. ..##.. ..##..',
 'ц': '##.##. ##.##. ##.##. ###### ....##',
 'ч': '##..## ##..## .##### ....## ....##',
 'ш': '##.#.# ##.#.# ##.#.# ##.#.# ######',
 'щ': '#.#.#. #.#.#. #.#.#. ###### .....#',
 'ъ': '###... .##... .####. .##.## .####.',
 'ы': '##...# ##...# ###..# ##.#.# ###..#',
 'ь': '##.... ##.... #####. ##..## #####.',
 'э': '#####. ....## ..#### ....## #####.',
 'є': '.##### ##.... ####.. ##.... .#####',
 'ю': '#..##. #.#..# ###..# #.#..# #..##.',
 'я': '.##### ##..## .##### .##.## ##..##',
 'ı': '.###.. ..##.. ..##.. ..##.. .####.',
}
del SMALL['б']
# Whole cells, rows 0-7.
OTHER = {
 'б': '....## .###.. ##.... #####. ##..## ##..## .####. ......',
 'ф': '..##.. ..##.. .####. ##.#.# ##.#.# .####. ..##.. ..##..',
 'ß': '.###.. ##.##. ##.##. ##.#.. ##.##. ##..## ##.##. ......',
 'ẞ': '.###.. ##.##. ##.##. ##.#.. ##.##. ##..## ##.##. ......',
 'ł': '.##... .##... .##.#. .###.. ###... .##... .###.. ......',
 'Ł': '##.... ##.... ##.#.. ###... ##.... ##.... ###### ......',
 'đ': '....#. ..#### ....#. .####. ##..#. ##..#. .####. ......',
 'Đ': '####.. ##.##. ##..## ###.## ##..## ##.##. ####.. ......',
 'ø': '...... ....## .####. ##.### ###.## .####. ##.... ......',
 'Ø': '.###.# ##.##. ##.### ###### ###.## .##.## #.###. ......',
 'æ': '...... ...... ##.##. ..#..# .##### #.#... ##.### ......',
 'Æ': '.##### #.#... #.#... #####. #.#... #.#... #.#### ......',
 '¿': '..##.. ...... ..##.. .##... ##.... ##..## .####. ......',
 '¡': '..##.. ...... ..##.. ..##.. ..##.. ..##.. ..##.. ......',
 '«': '...... ..#.#. .#.#.. #.#... .#.#.. ..#.#. ...... ......',
 '»': '...... #.#... .#.#.. ..#.#. .#.#.. #.#... ...... ......',
 '„': '...... ...... ...... ...... ...... ##.##. ##.##. #..#..',
 '“': '##.##. ##.##. .#..#. ...... ...... ...... ...... ......',
 '”': '##.##. ##.##. #..#.. ...... ...... ...... ...... ......',
 '’': '..##.. ..##.. ..#... ...... ...... ...... ...... ......',
 '‘': '..#... ..##.. ..##.. ...... ...... ...... ...... ......',
 '–': '...... ...... ...... .####. ...... ...... ...... ......',
 '—': '...... ...... ...... ###### ...... ...... ...... ......',
 '…': '...... ...... ...... ...... ...... #.#.#. #.#.#. ......',
}
# Same shape as a letter of the console font.
ALIKE = dict(zip('АВЕКМНОРСТХІаеорсухі', 'ABEKMHOPCTXIaeopcyxi'))
# Two rows: above the letter.
MARKS = {
 '\u0301': ('...##.', '..##..'), '\u0300': ('.##...', '..##..'), '\u0302': ('..##..', '.#..#.'),
 '\u0308': ('.#..#.', '......'), '\u0303': ('.##.#.', '.#.##.'), '\u030a': ('..##..', '..##..'),
 '\u030c': ('.#..#.', '..##..'), '\u0306': ('#....#', '.####.'), '\u0307': ('..##..', '......'),
 '\u030b': ('.##.##', '##.##.'), '\u0304': ('.####.', '......'),
}
# Two rows: under the letter.
UNDER = {'\u0327': ('...#..', '..##..'), '\u0328': ('...##.', '....##'), '\u0326': ('..##..', '..#...')}


def bits(row):
    assert len(row) == 6, row
    return sum(0x20 >> i for i, c in enumerate(row) if c == '#')


def glyph(ch):
    """(codepoint, base character or 0, rows -2..8)"""
    rows = [0] * 11
    if ch in CAPS:
        rows[2:9] = [bits(r) for r in CAPS[ch].split()]
        return 0, rows
    if ch in SMALL:
        rows[4:9] = [bits(r) for r in SMALL[ch].split()]
        return 0, rows
    if ch in OTHER:
        rows[2:10] = [bits(r) for r in OTHER[ch].split()]
        return 0, rows
    if ch in ALIKE:
        return ord(ALIKE[ch]), rows
    parts = unicodedata.normalize('NFD', ch)
    if len(parts) < 2:
        raise KeyError(ch)
    base, marks = parts[0], parts[1:]
    under = [m for m in marks if m in UNDER]
    above = [m for m in marks if m in MARKS]
    assert len(under) + len(above) == len(marks) and len(above) <= 1, ch
    letter = 0
    if base == 'i' and above:
        base = 'ı'
    if base < '\x80':
        letter = ord(base)
    else:
        letter, rows = glyph(base)
    if above:
        small = base.islower()
        at = 2 if small else 0
        for i, r in enumerate(MARKS[above[0]]):
            rows[at + i] |= bits(r)
    for m in under:
        for i, r in enumerate(UNDER[m]):
            rows[9 + i] |= bits(r)
    return letter, rows


def c_string(s):
    out = ''
    for b in s.encode('utf-8'):
        if b == 34 or b == 92:
            out += '\\' + chr(b)
        elif b == 10:
            out += '\\n'
        elif 32 <= b < 127:
            out += chr(b)
        else:
            out += '\\%03o' % b
    return '"%s"' % out


def main():
    bank = json.loads((LANG / 'bank.json').read_text(encoding='utf-8-sig'))
    scope = {}
    exec((LANG / 'extra.py').read_text(encoding='utf-8'), scope)
    table = {en: [row.get(code) or en for code, _ in FIRST] for en, row in bank.items()}
    for line in scope['EXTRA'].strip().split('\n'):
        cells = [c.replace('\\n', '\n') for c in line.split('|')]
        assert len(cells) == len(FIRST), line
        assert cells[0] not in table, 'already in the bank: ' + cells[0]
        table[cells[0]] = cells
    more = {}
    for line in (LANG / 'more.txt').read_text(encoding='utf-8').strip().split('\n'):
        cells = [c.replace('\\n', '\n') for c in line.split('|')]
        assert len(cells) == 3 and cells[0] in table and cells[0] not in more, line
        more[cells[0]] = cells[1:]
    for en, cells in table.items():
        cells += more.get(en, [en, en])
    for code, texts in scope['SHORTER'].items():
        column = [c for c, _ in LANGUAGES].index(code)
        for en, text in texts.items():
            table[en][column] = text
    for code, words in scope['BAR'].items():
        column = [c for c, _ in LANGUAGES].index(code)
        for en, word in zip(('Open update', 'Error details', 'Close notice'), words):
            table[en][column] = word
    table['Tabs'][[c for c, _ in LANGUAGES].index('de-DE')] = 'Tabs'
    table['Rifle / SMG'] = [word + ' / SMG' for word in table['Rifle']]
    spec = re.compile(r'%(?:\.\d+)?l?[dsf]')
    for en, cells in table.items():
        for (code, _), text in zip(LANGUAGES, cells):
            if spec.findall(text) != spec.findall(en):
                sys.exit('placeholders differ: %s %r %r' % (code, en, text))
    used = set(''.join(t for cells in table.values() for t in cells)) | set(''.join(n for _, n in LANGUAGES))
    glyphs = []
    missing = []
    for ch in sorted(used):
        if ch < '\x80':
            continue
        try:
            letter, rows = glyph(ch)
        except KeyError:
            missing.append(ch)
            continue
        glyphs.append('    {0x%04x,%d,{%s}},' % (ord(ch), letter, ','.join(map(str, rows))))
    if missing:
        sys.exit('no glyph for ' + ' '.join('%s U+%04X' % (c, ord(c)) for c in missing))
    keys = sorted(table, key=lambda k: k.encode('utf-8'))
    out = ['/* Made by tools/generate-language.py from ../lang/. Do not edit. */',
           '#define CZ_LANGUAGES %d' % len(LANGUAGES),
           'static const char *const czLanguageCode[CZ_LANGUAGES]={%s};' % ','.join(c_string(c) for c, _ in LANGUAGES),
           'static const char *const czLanguageName[CZ_LANGUAGES]={%s};' % ','.join(c_string(n) for _, n in LANGUAGES),
           '/* rows: two above the console font\'s cell, its eight, one below; bit 5 is its third column. */',
           'static const struct { uint16_t code; uint8_t letter, rows[11]; } czGlyphs[]={'] + glyphs + ['};',
           '/* English first, sorted by it. */',
           'static const char *const czPhrases[][CZ_LANGUAGES]={']
    out += ['    {%s},' % ','.join(c_string(t) for t in table[k]) for k in keys] + ['};', '']
    (ROOT / 'native/cstrike/cz_lang_data.h').write_text('\n'.join(out), encoding='ascii', newline='\n')
    print(len(keys), 'phrases,', len(glyphs), 'glyphs')


if __name__ == '__main__':
    main()
