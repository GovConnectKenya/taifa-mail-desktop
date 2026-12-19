# Taifa One official assets: index

This folder is the one canonical home of the owner's Taifa One artwork and palette
(Taifa Palette pack, 18 Dec 2026, on top of the 15 and 16 Dec packs). Every product uses
these files as supplied. Never draw, redraw, recolour, crop or invent brand art,
illustrations or product marks: if something is missing, ask the owner.

## Folders

| Folder | What it is | When to use it |
|---|---|---|
| `logos/<product>/` | Derived logo set for 21 products (ai, calendar, chat, contacts, correspondence, cyber-security, dns, docs, drive, edmrs, forms, mail, meet, notes, one, sheets, sign, slides, support, tasks, vpn). Built from `layers/` by `tools/build-logos.py` | Headers, launchers, favicons, app icons, email. `symbol.svg` and `wordmark.svg` on light surfaces, `symbol-dark.svg` and `wordmark-dark.svg` on dark surfaces. `favicon.svg` switches by itself. `symbol-flat*` for print and simple reproduction, `symbol-mono-{black,white,green}` for single ink. PNGs: `favicon-16/32/48.png`, `favicon.ico`, `apple-touch-icon.png` (180, on white), `icon-192.png`, `icon-512.png`, `icon-maskable-512.png`, `symbol-1024.png`, `wordmark-1600.png` and their `-dark` twins |
| `logos/one/` | The coloured ONE (`symbol.svg`), the horizontal Taifa ONE lockup (`wordmark.svg`), the compact N (`compact-n.svg`, `compact-n-dark.svg`) and every other layout in `family/` | Taifa ONE wordmark in headers; compact N below 48 px on screen |
| `layers/` | The owner's raw Layers V6 pack (7% red), SVG only: Full colour, Flat, Solid and Outline for symbol and wordmark, plus `Read me.txt` | Source for `logos/`. Not vendored into products; take outline or red-ink variants from here only when `logos/` has no equivalent |
| `illustrations/<Small, Medium or Large>/<category>/<name>.svg` | 620 interface illustrations in 25 categories (empty states, errors and recovery, authentication, meetings, files, onboarding, products, Correspondence, EDRMS and more) | Empty, error, success and onboarding states. One 240 by 200 viewBox; Small 96 px, Medium 240 px, Large 480 px wide. Pick the size closest to the rendered width |
| `illustrations-animated/<size>/<category>/<name>-animated.svg` | The same 620 with CSS motion inside the SVG, which runs only under `prefers-reduced-motion: no-preference` | Loading, progress and waiting states. Static file for states a person reads for a while |
| `scenes/<product>/<light or dark>/` | Landing and feature scenes, 5 per product for 20 products: the hero (`taifa-<product>-<theme>.svg`) and four feature scenes. These are also the per-product packs (`packs/<product>.zip` in the pack) and the AI artwork (`scenes/ai/light`, `scenes/ai/dark`) | Landing pages, product tours, marketing, onboarding. `light/` on light pages, `dark/` on dark pages (swap with `prefers-color-scheme` or the app theme). 800 by 500 viewBox, drawn at 1920 by 1200 |
| `palette/` | `colours.json` (named brand colours and roles), `palette.json` (colours, scales, light and dark interface themes), `palette.css` (the same as `--taifa-*` CSS variables, dark theme by system or `data-theme`) | Brand and interface colours. Product UI keeps its own design tokens; map them to these values rather than inventing new colours |
| `fonts/` | Inter Regular and Bold (TTF) with `OFL.txt` | Server rendered images (OG cards, PDFs) that need the brand font file |
| `index.json` | Every illustration, scene, logo file, palette and font file by name | Look up paths programmatically |
| `tools/` | `build-logos.py`, `build-palette.py`, `build-index.py`, `vendor.sh` | Regenerate after the owner sends new art |

## Using them

- Vendor, never hotlink: run `design-kit/taifa-one-assets/tools/vendor.sh /path/to/repo` from
  taifa-platform. It mirrors this folder (minus `layers/` and `tools/`) into
  `<repo>/design-kit/taifa-one-assets`. Then copy the files the app serves into its static
  folder (for example `web/static/brand/`, `web/static/taifa-one-assets/`) and commit both.
  Nothing references this folder at runtime.
- `<img src=".../empty-folder.svg" alt="">` for decorative art, a real `alt` when it carries
  meaning. Use `<img>` or `<object>` for animated files.
- Gradient ids in `logos/` are unique per file, so a light and a dark copy can sit inline in one page.
- Logos stand bare: no tile, circle, rounded square or other container behind them. On dark
  fills use the `-dark` (reversed) file.

## House rules that go with the assets

- Logos without containers.
- Arrows are chevrons only: `arrow-down4`, `arrow-up3`, `arrow-left4`, `arrow-right4`.
- Corners only 4, 6, 8, 10 or 12 px. No pill radii on chips, switches, tags or buttons
  (circles for avatars are fine).
- Email icons: the owner's `email-066837f6e1aa` (two-tone) or `email-317ef9dd2272` (linear),
  never the Iconsax `sms` glyph. People and groups: `profile-2user`, never the three person glyph.
  Passwords: `key-9f9fc97eeb1c`.

## Changes, 18 Dec 2026 pack

- Logos rebuilt from Layers 7 with Kenya red (#D01315, gradients #F73034 to #8C0606); the
  15 Dec set used deep red #8C1B27. New: correspondence, edmrs and dns.
- 60 new illustrations (20 per size) and their animated twins: Correspondence and EDRMS.
  The other 600 are unchanged byte for byte.
- New: `scenes/`, `layers/`, `palette/`, `fonts/`.
