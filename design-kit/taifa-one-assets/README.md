# Taifa One brand assets

The owner's Taifa One artwork, vendored the same way into every Taifa repository. Use these
files as supplied: never redraw, recolour or crop them.

| Folder | What it holds |
|---|---|
| `logos/<product>/` | V6 Layers logos (7% red #8C1B27) for all 18 products: `symbol.svg` and `symbol-dark.svg` (reversed, for dark surfaces), `wordmark.svg` and `wordmark-dark.svg`, flat and single ink symbols, `favicon.svg` (switches to the reversed art in dark mode), PNGs for native apps and email. `logos/one/` has the coloured ONE mark as `symbol.svg`, the horizontal Taifa ONE lockup as `wordmark.svg`, the compact N (`compact-n.svg`, use below 48 px) and every other layout in `family/` |
| `illustrations/<Small, Medium or Large>/<category>/<name>.svg` | 600 state illustrations in 23 categories (empty states, errors and recovery, authentication, meetings, files, onboarding, products and more). The three sizes share one 240 by 200 viewBox and differ only in their width and height (96, 240 and 480 px wide) |
| `illustrations-animated/<size>/<category>/<name>-animated.svg` | The same 600 scenes with CSS motion inside the SVG. The motion only runs under `prefers-reduced-motion: no-preference`, so reduced motion shows the still picture |
| `index.json` | Every illustration by name (category, static and animated path per size) and every logo file per product |

Using them
- Show an illustration with `<img src=".../server-error.svg" alt="">` (decorative) or with a real
  `alt` when it carries meaning. Use `<img>` or `<object>` for the animated files: their motion is
  CSS inside the SVG, which an `<img>` still runs.
- Prefer the animated file for loading, progress and waiting states, and the static file for
  empty states and errors a person reads for a while.
- Logos: the `-dark` file on dark surfaces. Every gradient id is unique per file, so a light and a
  dark copy can sit inline in one page.

Sources: Taifa-One-Layers-7pct-8C1B27.zip, Taifa-One-Illustrations.zip and Taifa-One-Animated.zip
(owner, 15 and 16 Dec 2026). Regenerate `logos/` with `_work/logo-v6/build.py` in the rcfi workspace.
