// Using a diagram in Typst.
//
// Copyright (C) 2026 Martino Barbieri, Luigi de Gennaro
// Authors: Martino Barbieri, Luigi de Gennaro
// SPDX-License-Identifier: GPL-3.0-or-later

#import "../template.typ": note, reference, ui

= Using a diagram in Typst <typst>

There are two ways: the `feyndrawgram` package, whose labels can take the font of the
document, or an image.

The examples of this chapter and of the next one use the diagram of @first-diagram.

== With the package

+ In the app choose #ui[File > Typst Export] and put `diagram.tfdg` next to your
  document.
+ Import the package from Typst Universe and draw the diagram:

```typ
#import "@preview/feyndrawgram:2.0.0": feyndrawgram

#figure(
  feyndrawgram(json("diagram.tfdg")),
  caption: [Muon pair production.],
)
```

The package requires Typst 0.15.0 or later. The function has two optional parameters:

#reference(
  columns: (auto, auto, 1fr),
  header: ([Parameter], [Default], [Meaning]),
  [`unit`], [`auto`],
  [The length of one unit of the diagram. With `auto` the diagram has the size shown
    in the app],
  [`scale`], [`1`], [A number that multiplies `unit`],
)

```typ
// Half the size.
#feyndrawgram(json("diagram.tfdg"), scale: 0.5)
// One unit of the app is 0.02 cm.
#feyndrawgram(json("diagram.tfdg"), unit: 0.02cm)
```

Both resize everything, strokes and MathJax labels included, except source-code
labels, which keep the size of the text of the document.

=== Labels
A *source code* label is evaluated as Typst markup, so it must contain Typst code: for
instance `$mu^+$` where LaTeX has `$\mu^+$`. A *MathJax* label is written in LaTeX and
looks as in the app.

#note[Source-code labels are evaluated as code: use only files that you trust.]

=== Diagrams of version 1
The package also draws the files saved by version 1 of the app, with the look they
had then.

== As an image

Typst reads both SVG and PDF files, without packages:

```typ
#figure(
  image("diagram.svg"),
  caption: [Muon pair production.],
)
```

Without a `width`, the diagram has the size shown in the app. Use MathJax labels: the
source-code ones would appear as code.

#figure(
  image("../pics/diagram.svg"),
  caption: [Muon pair production, included in this manual with the code above.],
)
