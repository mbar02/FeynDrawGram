# feyndrawgram — Feynman diagrams from the FeynDrawGram web app

`feyndrawgram` draws, with PGF/TikZ, the diagrams exported by
[FeynDrawGram](https://mbarbieri.it/feyndrawgram/), a web app for drawing
Feynman diagrams and similar graphs. The app's *LaTeX Export* action writes a
diagram as a short list of object commands (`\fdgnode`, `\fdgedge`, `\fdgtext`,
`\fdgpath`); the package recomputes every curve (straight, circular arc, cubic
Bézier, loop; plain, wavy, springy or double lines, with markers) so that the
result matches the web-app render, in the document's own fonts.

It works with LaTeX and plain TeX. A companion package for Typst, also called
`feyndrawgram`, renders the same diagrams from the app's Typst export.

## Usage

```latex
\documentclass{article}
\usepackage{feyndrawgram}
\begin{document}
\fdgversion{2.0}
\feyndrawgram{
  \fdgedge{ start={0,40}, end={60,20}, markers={ {position=50} } }
  \fdgedge{ start={60,20}, end={130,20},
            lineType={wavy, amplitude=2.5, wavelength=7} }
  \fdgnode{ center={60,20}, shape={ellipse, rx=1.75, ry=1.75},
            fill={color=000000} }
}
\end{document}
```

In plain TeX (`pdftex`, `luatex`), start with `\input feyndrawgram`
instead of the class and the package; the diagram commands are the same.
The full format reference is in `feyndrawgram-doc.pdf`; `example.tex` draws one
diagram using every feature.

## Contents

- `feyndrawgram.code.tex` — the implementation, shared by all formats
- `feyndrawgram.sty` — the LaTeX package
- `feyndrawgram.tex` — the plain TeX version
- `feyndrawgram-doc.tex`, `feyndrawgram-doc.pdf` — documentation
- `example.tex` — a complete example
- `LICENSE` — the GNU General Public License, version 3

## Requirements

PGF/TikZ. No special fonts, no shell escape; platform independent.

## Authors

Martino Barbieri, Luigi de Gennaro and Claude, Anthropic's AI model.

- Martino Barbieri: concept, design and code
- Luigi de Gennaro: concept, documentation and beta testing
- Claude: code and documentation, written with Martino Barbieri

## License

Copyright (C) 2026 Martino Barbieri.

This work may be distributed and/or modified under the terms of the GNU General
Public License, either version 3 of the License or (at your option) any later
version. The full text is in `LICENSE`.

Source code and issue tracker: <https://github.com/mbar02/FeynDrawGram>.
