"""Draw Baton's README images in the bstack style.

Usage: python3 docs/media/build.py PATH_TO_A_CLONE_OF_bstack-tools/.github
Needs rsvg-convert and cwebp.
"""
import subprocess
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(sys.argv[1]).resolve() / 'scripts'))
from build_assets import (BLUSH, NEON, NEON_SOFT, OUTLINE, ROUND, background, bubble, check, chips, glass, headline,
                          palette, pill_check, rect, sparkle, svg, text, text_width)

MONO = 'Menlo,Consolas,monospace'
RED = '#FF5C7A'


def cross(x, y, s, colour, width):
    return (f'<path d="M{x} {y} l{s} {s} M{x+s} {y} l{-s} {s}" stroke="{colour}" stroke-width="{width}" '
            f'stroke-linecap="round" fill="none"/>')


def dash(x, y, s):
    """Dash, a relay baton, holding a handoff with one wrong line. 240x240 box."""
    o = OUTLINE
    g = '<ellipse cx="118" cy="226" rx="74" ry="8" fill="#0A1A3F" opacity=".14"/>'
    g += ('<defs><linearGradient id="dash" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#FFFFFF"/>'
          f'<stop offset=".45" stop-color="{NEON_SOFT}"/><stop offset="1" stop-color="#7CF5B0"/></linearGradient>'
          '<clipPath id="tube"><rect x="66" y="10" width="92" height="206" rx="46"/></clipPath></defs>')
    g += '<g transform="rotate(14 112 113)">'
    g += '<g clip-path="url(#tube)">' + rect(66, 10, 92, 206, 'url(#dash)', 0)
    g += rect(66, 40, 92, 14, NEON, 0) + rect(66, 172, 92, 14, NEON, 0) + '</g>'
    g += rect(66, 10, 92, 206, 'none', 46, f'stroke="{o}" stroke-width="6"')
    g += '<path d="M80 66 V104" stroke="#fff" stroke-width="7" stroke-linecap="round"/>'
    for cx in (98, 130):
        g += f'<ellipse cx="{cx}" cy="96" rx="6.5" ry="9" fill="{o}"/><circle cx="{cx+2.4}" cy="92" r="2.5" fill="#fff"/>'
    g += ''.join(f'<ellipse cx="{cx}" cy="113" rx="8.5" ry="4.8" fill="{BLUSH}" opacity=".9"/>' for cx in (84, 143))
    g += f'<path d="M106 111 Q114 119 122 111" stroke="{o}" stroke-width="4.5" stroke-linecap="round" fill="none"/></g>'
    g += '<g transform="rotate(8 186 160)">' + rect(138, 112, 92, 108, '#2449B0', 12, f'stroke="{o}" stroke-width="5.5"')
    for i, good in enumerate((True, False, True)):
        yy = 134 + i * 28
        g += rect(172, yy, 44, 7, '#A9C2FF' if good else BLUSH, 3.5)
        g += check(150, yy + 4, 14, NEON, 4.5) if good else cross(151, yy - 2, 11, RED, 4.5)
    return f'<g transform="translate({x} {y}) scale({s})">{g}</g></g>'


def hero(dark, mobile):
    p = palette(dark)
    words = ('Catch the handoff', 'that went stale.')
    if mobile:
        w, h = 720, 900
        body = background(w, h, p, 380, 670, 320) + text(46, 86, 'bstack Baton', 40, p['ink'], 700, ROUND, -0.5)
        body += headline(44, 196, 70, p, mobile=True, words=words)
        body += text(46, 328, 'Checks your agent’s notes', 26, p['muted']) + text(46, 364, 'against git and GitHub.', 26, p['muted'])
        body += chips(44, 398, ['Claude Code + Codex', 'Reads only'], p, 17, 10, 40)
        body += dash(228, 480, 1.36) + bubble(70, 500, 'that merged!', 24, p, tail='right')
        body += sparkle(150, 660, 15, NEON) + sparkle(612, 540, 12, '#8FA3CC')
    else:
        w, h = 1280, 560
        body = background(w, h, p, 1030, 280, 360) + text(76, 110, 'bstack Baton', 40, p['ink'], 700, ROUND, -0.5)
        body += headline(72, 232, 76, p, words=words)
        body += text(78, 384, 'Checks your agent’s notes against git and GitHub.', 27, p['muted'])
        body += chips(76, 432, ['Claude Code + Codex', 'Reads only', 'No AI in the check'], p)
        body += dash(884, 96, 1.42) + bubble(752, 88, 'that merged!', 22, p, tail='right')
        body += sparkle(960, 64, 14, NEON) + sparkle(1232, 236, 11, '#8FA3CC') + sparkle(872, 430, 10, NEON, .9)
        body += pill_check(922, 454, 'Caught before you relied on it', p)
    return svg(w, h, body, 'bstack Baton. Catch the handoff that went stale.',
               'Dash, a smiling relay baton, holds a handoff with one wrong line marked.')


NOTES = [('Work is on branch', 'feat/checkout', 'It was merged and deleted'),
         ('Working tree is', 'clean', 'src/cart.js changed'),
         ('Move the rates out of', 'src/old-tax.js', 'That file was removed'),
         ('Before you commit, run', 'npm run lint', 'There is no lint script')]


def mono(s, size):
    return len(s) * size * .602


def checked(dark, mobile):
    """One handoff on the left, what git says about each line on the right."""
    p = palette(dark)
    w, h = (720, 1010) if mobile else (1280, 500)
    body = background(w, h, p, w * .85, h * .5, 340)
    title, code = (24, 23) if mobile else (22, 20)
    x, top, wide = (36, 36, 648) if mobile else (48, 44, 640)
    step = 226 if mobile else 88
    body += glass(x, top, wide, h - top * 2, p, 26)
    body += text(x + 28, top + 44, 'HANDOFF.md', title, p['ink'], 700, ROUND)
    if not mobile:
        body += text(740, top + 44, 'What git says', title, p['ink'], 700, ROUND)
    for i, (says, thing, truth) in enumerate(NOTES):
        y = top + 92 + i * step
        body += f'<path d="M{x+28} {y-22} H{x+wide-28}" stroke="{p["muted"]}" stroke-opacity=".22" stroke-width="1.5"/>'
        if mobile:
            body += text(x + 28, y + 20, says, 25, p['muted'])
            body += rect(x + 24, y + 38, mono(thing, code) + 20, 42, RED, 9, 'opacity=".2"')
            body += text(x + 34, y + 67, thing, code, p['ink'], 500, MONO)
            cy = y + 122
            cx = x + 28
        else:
            start = x + 28 + text_width(says, 22, 500) + 12
            body += text(x + 28, y + 26, says, 22, p['muted'])
            body += rect(start - 2, y, mono(thing, code) + 18, 38, RED, 9, 'opacity=".2"')
            body += text(start + 7, y + 26, thing, code, p['ink'], 500, MONO)
            cy, cx = y + 19, 740
            body += f'<path d="M{x+wide+4} {cy} H{cx-14}" stroke="{p["muted"]}" stroke-opacity=".5" stroke-width="2" stroke-dasharray="4 6"/>'
        body += f'<circle cx="{cx+16}" cy="{cy}" r="16" fill="{RED}" stroke="{OUTLINE}" stroke-width="3"/>' + cross(cx + 10.5, cy - 5.5, 11, '#FFFFFF', 3.5)
        body += text(cx + 46, cy + 9, truth, 25 if mobile else 24, p['ink'], 600)
    return svg(w, h, body, 'A handoff with four claims, and what git says about each.', ' '.join(f'{a} {b} {c}.' for a, b, c in NOTES))


out = Path(__file__).resolve().parent
with tempfile.TemporaryDirectory() as temp:
    for name, draw in (('hero', hero), ('checked', checked)):
        for mobile in (False, True):
            for dark in (False, True):
                stem = name + ('-mobile' if mobile else '') + ('-dark' if dark else '-light')
                vector, png = Path(temp) / f'{stem}.svg', Path(temp) / f'{stem}.png'
                vector.write_text(draw(dark, mobile))
                subprocess.run(['rsvg-convert', '-z', '2', vector, '-o', png], check=True)
                subprocess.run(['cwebp', '-quiet', '-q', '92', '-alpha_q', '100', png, '-o', out / f'{stem}.webp'], check=True)
