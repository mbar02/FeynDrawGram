// Using a diagram in LaTeX.
//
// Copyright (C) 2026 Martino Barbieri, Luigi de Gennaro
// Authors: Martino Barbieri, Luigi de Gennaro
// SPDX-License-Identifier: GPL-3.0-or-later

#import "../template.typ": note, screenshot, ui

= Using a diagram in LaTeX <latex>

There are three ways: a PDF, an SVG or the `feyndrawgram` package.

#note(title: "Which one")[
  We suggest a PDF, or an SVG if you prefer to keep that format. They
  compile quickly, and a PDF needs nothing beyond `graphicx`. The package computes
  every curve in TeX, so a document with many or complex diagrams can take long to
  compile. It is useful if you want the diagram in the source of the document.
]

== As a PDF

Use MathJax labels, choose #ui[File > PDF (Print)] and save the file as
`diagram.pdf`. Then:

```latex
\documentclass{article}
\usepackage{graphicx}
\begin{document}
\begin{figure}
  \centering
  \includegraphics{diagram.pdf}
  \caption{Muon pair production.}
\end{figure}
\end{document}
```

Without options the diagram has the size shown in the app. To resize it, use for
example `\includegraphics[width=0.5\linewidth]{diagram.pdf}`.

== As an SVG

LaTeX does not read SVG files directly. The `svg` package converts them with
#link("https://inkscape.org")[Inkscape], which must be installed and available from
the command line. Choose #ui[File > SVG Image], then:

```latex
\documentclass{article}
\usepackage{svg}
\begin{document}
\begin{figure}
  \centering
  \includesvg[inkscapearea=page]{diagram}
  \caption{Muon pair production.}
\end{figure}
\end{document}
```

Compile with shell escape, which lets LaTeX run Inkscape:

```sh
pdflatex -shell-escape document.tex
```

- Keep `inkscapearea=page`. Without it, in our tests with Inkscape 1.2 and 1.4, a
  diagram with MathJax labels got a much larger area than its own and fell off the
  page.
- By default the `svg` package lets LaTeX typeset the text of the image. So
  *source code* labels, written in LaTeX, are typeset with the font of the document.

If you cannot use shell escape, convert the file once and include the PDF:

```sh
inkscape diagram.svg --export-area-page --export-filename=diagram.pdf
```

== With the package

Choose #ui[File > LaTeX Export]. The app first reminds you that compiling can be slow.

#figure(
  screenshot("dialog-latex", width: 9cm),
  caption: [The message before the LaTeX export.],
)

The `feyndrawgram` package is on CTAN and requires only PGF/TikZ. The file
`diagram.tex` is a complete document, which you can compile as it is. For this reason
`\input{diagram}` does not work inside another document. Copy `\fdgversion` and the
whole `\feyndrawgram{...}` command into yours:

```latex
\documentclass{article}
\usepackage{feyndrawgram}
\begin{document}
\begin{figure}
  \centering
  \fdgversion{2.0}
  \feyndrawgram{
    \fdgedge{ start={-59.5,0}, end={59.5,0},
              lineType={wavy, amplitude=2.5, wavelength=7} }
    \fdgedge{ start={-119,-59.5}, end={-59.5,0},
              markers={ {position=50} } }
    % ... the other objects, as exported
  }
  \caption{Muon pair production.}
\end{figure}
\end{document}
```

=== Size
`\fdgset{scale=0.8}`, before the diagram, resizes geometry and strokes but not
the labels. To resize the labels too, use
`\resizebox{0.5\linewidth}{!}{\feyndrawgram{...}}`.

=== Labels
Both kinds of label are typeset by LaTeX. A *source code* label must contain LaTeX
code, and is copied exactly as you typed it. A *MathJax* label also keeps its size and
color. Load in your document the packages that the labels need, such as `amsmath`, or
`mhchem` for chemical formulas: the exported file does not load them.

=== Plain TeX and hand-written diagrams
The package also works with plain TeX, with `\input feyndrawgram`. Its own manual,
`feyndrawgram-doc.pdf`, describes every command and is the reference for writing or
retouching a diagram by hand.
