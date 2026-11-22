# Refraction brand: logo and favicon

The mark is a **blade check**: two psi-blade crystals meeting at a sharp vertex to form a ✓.
It stands for the product's promise, "the hit is blocked, your flow passes". The blades and
palette are inspired by Templar Assassin's psi blades (Dota 2). No game artwork is used. See
ADR-0013.

## Files

| File                                                                  | Use                                                                                                   |
| --------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| `refraction-mark.svg`                                                 | Main mark, glow palette. **Dark backgrounds.**                                                        |
| `refraction-mark-on-light.svg`                                        | Mark with deeper top facets. **Light backgrounds.**                                                   |
| `refraction-mark-mono.svg`                                            | One colour (void plum). Print, stamps, single-colour contexts.                                        |
| `refraction-mark-mono-white.svg`                                      | One colour (white). On photos or strong colour backgrounds.                                           |
| `refraction-app-icon.svg`                                             | Mark on a rounded void-plum square. GitHub/npm avatar, MCP directory listings, PWA.                   |
| `refraction-lockup-on-light.svg`                                      | Mark + wordmark for light backgrounds (transparent).                                                  |
| `refraction-lockup-on-dark.svg`                                       | Mark + wordmark on a void-plum background.                                                            |
| `refraction-lockup-on-dark-transparent.svg`                           | Mark + wordmark for dark backgrounds (transparent).                                                   |
| `favicon.svg`                                                         | Favicon without sparkles, cropped tight. It switches palette with the browser's light or dark scheme. |
| `favicon.ico`                                                         | 16, 32 and 48 px, for older browsers.                                                                 |
| `png/favicon-{16,32,48}.png`                                          | Favicon rasters                                                                                       |
| `png/apple-touch-icon.png`                                            | 180 px app icon (iOS home screen)                                                                     |
| `png/icon-{192,512}.png`                                              | App icon for web manifests and social avatars                                                         |
| `png/refraction-mark-512.png`, `png/refraction-mark-on-light-512.png` | Transparent mark rasters                                                                              |

### HTML snippet (portal, docs, landing)

```html
<link rel="icon" href="/favicon.ico" sizes="48x48">
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="apple-touch-icon" href="/apple-touch-icon.png">
```

## Palette

| Name             | Hex                   | Role                                       |
| ---------------- | --------------------- | ------------------------------------------ |
| Void plum        | `#1E1024`             | Dark backgrounds, mono mark                |
| Shadow           | `#5A2378`             | Deep shading                               |
| Psionic violet   | `#8B3FC4`             | Secondary brand colour, UI accents         |
| Psi magenta      | `#E046C8`             | Primary brand colour                       |
| Blade glow       | `#FF8AF0`             | Highlights, the mark's lit facets, sparkle |
| Lavender         | `#EBD3F5` / `#F7EEFA` | Light facets, light backgrounds            |
| Gold trim        | `#D9A441`             | Tiny accent only (one sparkle dot)         |
| Wordmark (light) | `#3A1650`             | Wordmark text on light backgrounds         |

## Usage rules

- Use `refraction-mark.svg` on dark backgrounds and `refraction-mark-on-light.svg` on light ones.
- Keep clear space around the mark of at least ¼ of its width.
- Minimum size: 16 px for the favicon (no sparkles); 24 px for the mark with sparkles.
- Don't rotate, recolour (beyond the provided variants), stretch, or add effects to the mark.
  A soft magenta glow is allowed on dark marketing backgrounds only.

## Wordmark font

The lockups set "refraction" as live SVG text (`Inter`, falling back to `Segoe UI` or the system
font), weight 600, tracking −1.5. **Before using a lockup outside the repo (website, print,
directories), open it in a vector editor (e.g. VectorCraft) with Inter installed and convert the
text to outlines**, so it renders the same everywhere.

## Regenerating

Everything is generated from `_build/`:

```bash
py -I docs/assets/logo/_build/build_svgs.py docs/assets/logo
```
```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File docs\assets\logo\_build\export.ps1 -Dir docs\assets\logo -Tmp $env:TEMP\refraction-logo
```
`build_svgs.py` writes the SVGs (Python standard library only). `export.ps1` renders 512 px masters
with headless Microsoft Edge, resizes them with .NET, and packs `favicon.ico`.
