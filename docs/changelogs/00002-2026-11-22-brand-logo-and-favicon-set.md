# Changelog 00002: Brand logo and favicon set

- **Date:** 2026-11-22
- **Plan:** none (design iterated with the user in chat)
- **Analysis:** none
- **Type:** docs

## Summary

Refraction now has its logo: the "blade check", two psi-blade crystals forming a ✓, in a palette
inspired by Templar Assassin. The full SVG set, lockups with the wordmark, an app icon and the
favicon (SVG, ICO and PNG sizes) are in `docs/assets/logo/`, with a brand guide and the scripts that
generate them.

## Changes

### Docs / Infra

1. Added the SVG set in `docs/assets/logo/`:
   - marks: `refraction-mark.svg` (dark backgrounds), `refraction-mark-on-light.svg`, and mono
     versions in plum and white
   - `refraction-app-icon.svg`
   - three lockups: on light, on dark, and on dark with a transparent background
   - `favicon.svg`, which switches palette with the browser's colour scheme
2. Added the rasters: `favicon.ico` (16, 32 and 48 px) and `png/` (favicon 16/32/48,
   `apple-touch-icon.png` 180, `icon-192.png`, `icon-512.png`, and transparent 512 px marks).
3. Added `docs/assets/logo/README.md`: file guide, HTML favicon snippet, palette, usage rules, the
   wordmark font note, and how to regenerate the set.
4. Added `docs/assets/logo/_build/build_svgs.py` (SVG generator, Python standard library) and
   `_build/export.ps1` (headless Edge render, .NET resize, ICO packing).
5. Added ADR-0013 (brand identity) to `docs/DECISIONS.md`.

## Verification

1. Build: `build_svgs.py` and `export.ps1` ran without errors and produced every file listed above.
2. Visual check: the 512 px app icon, the 512 px on-light mark, the 32 px favicon and both lockups
   were rendered and inspected. The check reads clearly at 32 px, and the mark is centred.
3. Tests: N/A (assets only).
4. Not verified: how `favicon.svg` switches in a real dark-mode browser tab, and `favicon.ico` in an
   actual browser.

## Breaking changes / migration

None.

## Follow-ups

1. Convert the lockup wordmark to outlines (with Inter installed) before external use.
2. Use the palette as accent tokens when the portal is built (M3).
