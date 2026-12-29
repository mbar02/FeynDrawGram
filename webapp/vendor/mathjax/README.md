# MathJax (vendored)

[MathJax](https://www.mathjax.org/) v4, vendored so the app renders
`mathJax`-mode text labels **offline**, with no CDN dependency.

- **Version:** 4.1.3 (packages `mathjax`, `@mathjax/mathjax-newcm-font` and
  `@mathjax/mathjax-mhchem-font-extension`)
- **License:** Apache License 2.0 — see [`LICENSE`](./LICENSE).
- **Used by:** `ts/ui/mathjax.ts` (calls `window.MathJax.tex2svg`); loaded from
  `index.template.html`, which also holds its configuration.

## Contents

- `tex-svg.js`: the single-file **TeX → SVG** build, with the common glyphs.
- `input/tex/extensions/`: TeX extensions (`\cancel`, `\textcolor`, `\bra`, …).
- `fonts/mathjax-newcm-font/svg/dynamic/`: the other glyphs (calligraphic,
  double-struck, accented letters, …).
- `fonts/mathjax-mhchem-font-extension/svg.js`: the arrows and bonds of `\ce` and
  `\pu` (chemistry). The `mhchem` extension does not load without it.

The browser downloads extensions and glyph files only when a label needs them.
The speech files (`sre/`) are left out: the app turns that feature off.

## Refetching / upgrading

From this folder, with the new version in place of `4.1.3`:

```sh
base=https://registry.npmjs.org
curl -fsSL $base/mathjax/-/mathjax-4.1.3.tgz | tar xz --strip-components=1 \
  package/tex-svg.js package/LICENSE package/input/tex/extensions
mkdir -p fonts/mathjax-newcm-font fonts/mathjax-mhchem-font-extension
curl -fsSL $base/@mathjax/mathjax-newcm-font/-/mathjax-newcm-font-4.1.3.tgz |
  tar xz --strip-components=1 -C fonts/mathjax-newcm-font package/svg/dynamic
curl -fsSL $base/@mathjax/mathjax-mhchem-font-extension/-/mathjax-mhchem-font-extension-4.1.3.tgz |
  tar xz --strip-components=1 -C fonts/mathjax-mhchem-font-extension package/svg.js
```

`build/dist.mjs` copies this whole `vendor/` tree into `dist/` verbatim.
