"""Generate the Refraction logo SVG set (V2b: bold blade check). Stdlib only."""
import pathlib, sys

OUT = pathlib.Path(sys.argv[1])
OUT.mkdir(parents=True, exist_ok=True)

# Blade geometry in local coords (tip 60,4 -> base 60,116).
FACETS = [
    ("60,4 43,46 60,58", "f_ul"),
    ("60,4 60,58 77,46", "f_ur"),
    ("43,46 60,58 60,116 51,94", "f_ll"),
    ("77,46 69,94 60,116 60,58", "f_lr"),
    ("60,4 52,30 60,38", "f_hi"),
]
BARB = ("69,94 81,84 73,101", "barb")
SHORT_T = "translate(34 88) rotate(-35) scale(0.62 0.42) translate(-60 -116)"
LONG_T = "translate(34 88) rotate(55) scale(0.848) translate(-60 -116)"
SPARKLE = "M100 9 L102 14 L107 16 L102 18 L100 23 L98 18 L93 16 L98 14 Z"

PALETTES = {
    # Glow palette: for dark backgrounds.
    "glow": dict(f_ul="#FFB3F5", f_ur="#FF8AF0", f_ll="#E046C8", f_lr="#B03FC0",
                 f_hi="#FFE3FC", barb="#B03FC0", spark="#FF8AF0", dot="#FF8AF0", gold="#D9A441"),
    # Deeper top facets: for light backgrounds.
    "light": dict(f_ul="#F07FE2", f_ur="#E85FD6", f_ll="#D43DBE", f_lr="#A2359F",
                  f_hi="#F9C2F0", barb="#A2359F", spark="#E046C8", dot="#E046C8", gold="#C48F2E"),
}


def blade(t, pal, barb=True):
    polys = ([BARB] if barb else []) + FACETS
    inner = "".join(f'<polygon points="{p}" fill="{pal[k]}"/>' for p, k in polys)
    return f'<g transform="{t}">{inner}</g>'


def mark(pal, sparkles=True):
    s = blade(SHORT_T, pal, barb=False) + blade(LONG_T, pal, barb=False)
    if sparkles:
        s += (f'<path d="{SPARKLE}" fill="{pal["spark"]}"/>'
              f'<circle cx="90" cy="8" r="2" fill="{pal["dot"]}"/>'
              f'<circle cx="112" cy="20" r="1.5" fill="{pal["gold"]}"/>')
    # Content spans y 3..88; shift down to centre it in the 120 box.
    return f'<g transform="translate(0 14)">{s}</g>'


def mono(color, sparkles=True):
    pal = {k: color for k in PALETTES["glow"]}
    return mark(pal, sparkles)


def svg(view, body, title, w=None, h=None):
    size = f' width="{w}" height="{h}"' if w else ""
    return (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="{view}"{size} role="img" '
            f'aria-labelledby="t"><title id="t">{title}</title>{body}</svg>\n')


def wordmark(x, y, color, size=64):
    return (f'<text x="{x}" y="{y}" fill="{color}" font-family="Inter, \'Segoe UI\', '
            f'system-ui, -apple-system, sans-serif" font-size="{size}" font-weight="600" '
            f'letter-spacing="-1.5">refraction</text>')


files = {
    "refraction-mark.svg": svg("0 0 120 120", mark(PALETTES["glow"]), "Refraction"),
    "refraction-mark-on-light.svg": svg("0 0 120 120", mark(PALETTES["light"]), "Refraction"),
    "refraction-mark-mono.svg": svg("0 0 120 120", mono("#1E1024"), "Refraction"),
    "refraction-mark-mono-white.svg": svg("0 0 120 120", mono("#FFFFFF"), "Refraction"),
    "refraction-app-icon.svg": svg(
        "0 0 120 120",
        '<rect width="120" height="120" rx="26" fill="#1E1024"/>'
        f'<g transform="translate(12 10) scale(0.8)">{mark(PALETTES["glow"])}</g>',
        "Refraction"),
    "refraction-lockup-on-light.svg": svg(
        "0 0 512 120", f'<g transform="translate(6 0)">{mark(PALETTES["light"])}</g>' + wordmark(140, 92, "#3A1650"), "Refraction"),
    "refraction-lockup-on-dark.svg": svg(
        "0 0 512 120",
        '<rect width="512" height="120" fill="#1E1024"/>'
        + f'<g transform="translate(6 0)">{mark(PALETTES["glow"])}</g>' + wordmark(140, 92, "#F7EEFA"), "Refraction"),
    "refraction-lockup-on-dark-transparent.svg": svg(
        "0 0 512 120", f'<g transform="translate(6 0)">{mark(PALETTES["glow"])}</g>' + wordmark(140, 92, "#F7EEFA"), "Refraction"),
    # Favicon: no sparkles, cropped tighter, adapts to the tab's color scheme.
    "favicon.svg": (
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="2 18 112 112">'
        '<style>.d{display:none}@media (prefers-color-scheme: dark){.l{display:none}.d{display:inline}}</style>'
        f'<g class="l">{mark(PALETTES["light"], sparkles=False)}</g>'
        f'<g class="d">{mark(PALETTES["glow"], sparkles=False)}</g></svg>\n'),
}

for name, content in files.items():
    (OUT / name).write_text(content, encoding="utf-8")
    print(name)
