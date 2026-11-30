#!/usr/bin/env python3
"""Builds Pipeline's brand assets from one definition so they always match.

Outputs (next to index.html, one level up from this folder):
  logo.svg            full lockup (arc + three nodes over the wordmark), text as outlines
  logo-mark.svg       just the arc and nodes
  favicon.svg         mark on a dark rounded square
  favicon-32.png, apple-touch-icon.png
  og.png              1200x630 link-preview image
  index.html          (patched) the animated lockup inline in the hero
  logo-paths.json     geometry, read by nothing at runtime; handy when replacing the logo later

Design: the two i's in "Pipeline" lose their dots; the arc's end nodes sit exactly where those dots
were, and the arc rises between them. So the logo is the wordmark with a three-node path joining its i's.

The wordmark is converted to outlines (Inter Display SemiBold) so the logo looks the
same everywhere, with no font loading. To swap in the final logo later, replace
logo.svg / logo-mark.svg / favicon.svg and re-run only the PNG steps (or the
rsvg-convert lines below).

Needs: fontTools, rsvg-convert. Run:  python3 tools/build_brand.py
"""
import json
import math
import os
import random
import subprocess

from fontTools.pens.boundsPen import BoundsPen
from fontTools.pens.recordingPen import RecordingPen
from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.transformPen import TransformPen
from fontTools.ttLib import TTFont

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.dirname(HERE)
FONT = '/usr/share/fonts/opentype/inter/InterDisplay-SemiBold.otf'

INK = '#F2F5FB'
BG = '#05070D'
ARC_DIM, ARC_BRIGHT = '#5E74D4', '#BCCBFF'
NODE_1, NODE_2, NODE_3 = '#6C82DA', '#B3C2FF', '#FFFFFF'
ARC_W = 1.5  # arc stroke in the full lockup


def i_dot(font, gs, scale):
    """Centre and radius of the dot on the font's 'i', in px, relative to the glyph origin (y up is negative)."""
    rec = RecordingPen()
    gs[font.getBestCmap()[ord('i')]].draw(rec)
    contours, cur = [], []
    for op, args in rec.value:
        cur.append((op, args))
        if op in ('closePath', 'endPath'):
            contours.append(cur)
            cur = []
    boxes = []
    for c in contours:
        r = RecordingPen()
        r.value = c
        bp = BoundsPen(gs)
        r.replay(bp)
        boxes.append(bp.bounds)
    x0, y0, x1, y1 = max(boxes, key=lambda b: b[1])  # the contour that sits highest is the dot
    return ((x0 + x1) / 2 * scale, -(y0 + y1) / 2 * scale, (x1 - x0) / 2 * scale)


def outline(text, size, tracking_em=-0.02, dotless_i=False):
    """Return (svg path d, width, glyph spans, i-dot centres) for text set at `size` px, baseline at y=0.

    With dotless_i the letter i is drawn without its dot (the same glyph minus the dot, same advance)
    and dots[index] gives where that dot would have been: (x offset from the glyph origin, y, radius).
    """
    font = TTFont(FONT)
    cmap = font.getBestCmap()
    gs = font.getGlyphSet()
    upm = font['head'].unitsPerEm
    scale = size / upm
    x = 0.0
    d = []
    spans = []
    dots = {}
    dot = i_dot(font, gs, scale)
    for i, ch in enumerate(text):
        name = cmap[0x131] if (dotless_i and ch == 'i') else cmap[ord(ch)]
        if ch == 'i':
            dots[i] = dot
        pen = SVGPathPen(gs)
        # flip y: font units go up, SVG goes down
        gs[name].draw(TransformPen(pen, (scale, 0, 0, -scale, x, 0)))
        d.append(pen.getCommands())
        adv = font['hmtx'][cmap[ord(ch)]][0] * scale
        spans.append((x, x + adv))
        x += adv + tracking_em * size
    return ' '.join(d), x - tracking_em * size, spans, dots


def lockup():
    size = 52
    word = 'Pipeline'
    d, width, spans, dots = outline(word, size, dotless_i=True)
    pad_x = 14
    base = 112
    i1, i2 = [i for i, ch in enumerate(word) if ch == 'i']
    # The end nodes sit where the two i-dots were; the arc rises between them.
    x0 = pad_x + spans[i1][0] + dots[i1][0]
    x1 = pad_x + spans[i2][0] + dots[i2][0]
    arc_y = base + dots[i1][1]
    xm = (x0 + x1) / 2
    lift = 0.32 * size  # how far the arc rises above its ends
    ctrl_y = arc_y - 2 * lift
    mid_y = arc_y - lift
    radii = (3.9, 4.4, 5.2)  # about the size of the dots they replace, growing left to right
    top = round(mid_y - radii[1] - 5)  # no empty space above the arc
    w = width + 2 * pad_x
    bottom = base + 16
    arc = f'M{x0:.1f} {arc_y:.1f} Q{xm:.1f} {ctrl_y:.1f} {x1:.1f} {arc_y:.1f}'
    nodes = [(x0, arc_y, radii[0], NODE_1, 1), (xm, mid_y, radii[1], NODE_2, 1), (x1, arc_y, radii[2], NODE_3, 1)]
    geo = dict(width=round(w, 1), top=top, height=round(bottom - top, 1), arc=arc,
               nodes=[dict(x=round(a, 1), y=round(b, 1), r=r) for a, b, r, _, _ in nodes],
               text_path=d, text_transform=f'translate({pad_x} {base})')
    return geo, nodes


def mark_svg(geo, nodes, ids=''):
    pad = 10
    xs = [n[0] for n in nodes]
    ys = [n[1] for n in nodes]
    mid_y = min(ys)
    x_min, x_max = min(xs) - pad - 8, max(xs) + pad + 8
    y_min, y_max = mid_y - pad - 6, max(ys) + pad + 6
    return x_min, y_min, x_max - x_min, y_max - y_min


def lockup_svg(geo, nodes):
    w, h = geo['width'], geo['height']
    circles = '\n    '.join(
        f'<circle cx="{x:.1f}" cy="{y:.1f}" r="{r}" fill="{c}" opacity="{o}"/>' for x, y, r, c, o in nodes)
    return f'''<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 {geo['top']} {w} {h}" role="img" aria-label="Pipeline">
  <defs>
    <linearGradient id="pl-arc" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0" stop-color="{ARC_DIM}"/>
      <stop offset="1" stop-color="{ARC_BRIGHT}"/>
    </linearGradient>
    <filter id="pl-glow" x="-100%" y="-100%" width="300%" height="300%">
      <feGaussianBlur stdDeviation="2.2" result="b"/>
      <feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge>
    </filter>
  </defs>
  <path d="{geo['arc']}" fill="none" stroke="url(#pl-arc)" stroke-width="{ARC_W}" stroke-linecap="round"/>
  <g>
    {circles[:circles.rfind('<circle')].rstrip()}
    <circle cx="{nodes[2][0]:.1f}" cy="{nodes[2][1]:.1f}" r="{nodes[2][2]}" fill="{nodes[2][3]}" filter="url(#pl-glow)"/>
  </g>
  <path transform="{geo['text_transform']}" d="{geo['text_path']}" fill="{INK}"/>
</svg>
'''


def mark_only_svg(geo, nodes, bg=None, tight=False):
    x, y, w, h = mark_svg(geo, nodes)
    cx, cy = x + w / 2, y + h / 2
    if tight:
        vb = f'{x + 2:.1f} {y + 2:.1f} {w - 4:.1f} {h - 4:.1f}'
        s = max(w, h)
    else:
        # square canvas centred on the mark (favicon)
        s = max(w, h)
        vb = f'{cx - s / 2:.1f} {cy - s / 2:.1f} {s:.1f} {s:.1f}'
    circles = '\n    '.join(
        f'<circle cx="{nx:.1f}" cy="{ny:.1f}" r="{r * 1.25:.1f}" fill="{c}" opacity="{o}"/>' for nx, ny, r, c, o in nodes)
    rect = ''
    if bg:
        rect = f'<rect x="{cx - s / 2:.1f}" y="{cy - s / 2:.1f}" width="{s:.1f}" height="{s:.1f}" rx="{s * 0.22:.1f}" fill="{bg}"/>'
    return f'''<svg xmlns="http://www.w3.org/2000/svg" viewBox="{vb}" role="img" aria-label="Pipeline mark">
  <defs>
    <linearGradient id="pl-arc" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0" stop-color="{ARC_DIM}"/>
      <stop offset="1" stop-color="{ARC_BRIGHT}"/>
    </linearGradient>
  </defs>
  {rect}
  <path d="{geo['arc']}" fill="none" stroke="url(#pl-arc)" stroke-width="2.6" stroke-linecap="round"/>
  <g>
    {circles}
  </g>
</svg>
'''


def og_svg(geo, nodes):
    W, H = 1200, 630
    rnd = random.Random(7)
    pts = []
    # a few loose clusters on the right, fading toward the text
    for cx, cy, n in [(930, 150, 8), (1040, 430, 9), (800, 520, 6), (1110, 250, 5)]:
        for _ in range(n):
            a, r = rnd.random() * math.tau, 16 + rnd.random() * 70
            pts.append((cx + math.cos(a) * r, cy + math.sin(a) * r, 1.4 + rnd.random() * 2.2))
    lines = []
    for i, a in enumerate(pts):
        for b in pts[i + 1:]:
            dist = math.hypot(a[0] - b[0], a[1] - b[1])
            if dist < 92:
                lines.append(f'<line x1="{a[0]:.0f}" y1="{a[1]:.0f}" x2="{b[0]:.0f}" y2="{b[1]:.0f}" stroke="#8EA4F5" stroke-opacity="{0.34 - dist / 330:.2f}"/>')
    # the lit path: one real node from each of three clusters, joined by soft curves
    centres = [(930, 150), (1040, 430), (800, 520)]
    route = [min(pts, key=lambda p: math.hypot(p[0] - c[0], p[1] - c[1]))[:2] for c in centres]
    path = f'M{route[0][0]:.0f} {route[0][1]:.0f} ' + ' '.join(
        f'Q{(a[0] + b[0]) / 2 + 28:.0f} {(a[1] + b[1]) / 2 - 18:.0f} {b[0]:.0f} {b[1]:.0f}' for a, b in zip(route, route[1:]))
    dots = ''.join(f'<circle cx="{x:.0f}" cy="{y:.0f}" r="{r:.1f}" fill="#EEF2FF" fill-opacity="0.75"/>' for x, y, r in pts)
    s = 1.55
    lw, lh = geo['width'] * s, geo['height'] * s
    inner = lockup_svg(geo, nodes).split('\n', 1)[1].rsplit('</svg>', 1)[0]
    return f'''<svg xmlns="http://www.w3.org/2000/svg" width="{W}" height="{H}" viewBox="0 0 {W} {H}">
  <defs>
    <radialGradient id="bgglow" cx="0.28" cy="0.5" r="0.7">
      <stop offset="0" stop-color="#0D1226"/>
      <stop offset="1" stop-color="{BG}"/>
    </radialGradient>
    <linearGradient id="pl-arc" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0" stop-color="{ARC_DIM}"/>
      <stop offset="1" stop-color="{ARC_BRIGHT}"/>
    </linearGradient>
    <filter id="pl-glow" x="-100%" y="-100%" width="300%" height="300%">
      <feGaussianBlur stdDeviation="2.2" result="b"/>
      <feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge>
    </filter>
  </defs>
  <rect width="{W}" height="{H}" fill="url(#bgglow)"/>
  {''.join(lines)}
  <path d="{path}" fill="none" stroke="#B4C4FF" stroke-opacity="0.6" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/>
  {dots}
  <g transform="translate(78 {150 - geo['top'] * s:.1f}) scale({s})">{inner}</g>
  <text x="100" y="{150 + lh + 70}" font-family="Inter Display, Inter, sans-serif" font-weight="600" font-size="46" fill="{INK}" letter-spacing="-1">Find where your network leads.</text>
  <text x="100" y="{150 + lh + 124}" font-family="Inter, sans-serif" font-weight="400" font-size="26" fill="#9AA3B8">Discover opportunities through the teams,</text>
  <text x="100" y="{150 + lh + 160}" font-family="Inter, sans-serif" font-weight="400" font-size="26" fill="#9AA3B8">clubs, and communities that connect you.</text>
</svg>
'''


def landing_inline(geo, nodes):
    """The animated copy of the lockup inside landing/index.html (classes drive the intro animation)."""
    (x1, y1, r1, c1, _), (x2, y2, r2, c2, _), (x3, y3, r3, c3, _) = nodes
    return f'''<svg class="lockup-svg" viewBox="0 {geo['top']} {geo['width']} {geo['height']}" role="img" aria-label="Pipeline">
          <defs>
            <linearGradient id="pl-arc" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="{ARC_DIM}"/><stop offset="1" stop-color="{ARC_BRIGHT}"/></linearGradient>
            <filter id="pl-glow" x="-100%" y="-100%" width="300%" height="300%"><feGaussianBlur stdDeviation="2.2" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter>
          </defs>
          <path class="lk-arc" pathLength="1" d="{geo['arc']}" fill="none" stroke="url(#pl-arc)" stroke-width="{ARC_W}" stroke-linecap="round"/>
          <circle class="lk-n lk-n1" cx="{x1:.1f}" cy="{y1:.1f}" r="{r1}" fill="{c1}"/>
          <circle class="lk-n lk-n2" cx="{x2:.1f}" cy="{y2:.1f}" r="{r2}" fill="{c2}"/>
          <circle class="lk-n lk-n3" cx="{x3:.1f}" cy="{y3:.1f}" r="{r3}" fill="{c3}" filter="url(#pl-glow)"/>
          <g class="lk-word"><path transform="{geo['text_transform']}" d="{geo['text_path']}" fill="{INK}"/></g>
        </svg>'''


def patch_landing_html(geo, nodes):
    import re
    path = os.path.join(OUT, 'index.html')
    html = open(path).read()
    new, n = re.subn(r'<svg class="lockup-svg".*?</svg>', lambda m: landing_inline(geo, nodes), html, count=1, flags=re.S)
    assert n == 1, 'lockup svg not found in index.html'
    open(path, 'w').write(new)


def write(name, text):
    with open(os.path.join(OUT, name), 'w') as f:
        f.write(text)


def png(svg, out, w, h=None):
    cmd = ['rsvg-convert', '-w', str(w)] + (['-h', str(h)] if h else []) + [os.path.join(OUT, svg), '-o', os.path.join(OUT, out)]
    subprocess.run(cmd, check=True)


if __name__ == '__main__':
    geo, nodes = lockup()
    write('logo.svg', lockup_svg(geo, nodes))
    patch_landing_html(geo, nodes)
    write('logo-mark.svg', mark_only_svg(geo, nodes, tight=True))
    write('favicon.svg', mark_only_svg(geo, nodes, bg=BG))
    write('og.svg', og_svg(geo, nodes))
    png('favicon.svg', 'favicon-32.png', 32, 32)
    png('favicon.svg', 'apple-touch-icon.png', 180, 180)
    png('og.svg', 'og.png', 1200, 630)
    os.remove(os.path.join(OUT, 'og.svg'))
    with open(os.path.join(OUT, 'tools', 'logo-geometry.json'), 'w') as f:
        json.dump({k: v for k, v in geo.items() if k != 'text_path'} | {'text_path_chars': len(geo['text_path'])}, f, indent=2)
    print('ok', geo['width'], geo['height'])
