// Saving, opening and exporting.
//
// Copyright (C) 2026 Martino Barbieri, Luigi de Gennaro
// Authors: Martino Barbieri, Luigi de Gennaro
// SPDX-License-Identifier: GPL-3.0-or-later

#import "../template.typ": note, reference, screenshot, ui

= Files and exports <files>

#grid(
  columns: (1fr, 3.6cm),
  gutter: 1.2em,
  [
    Everything is in the #ui[File] menu. Files are downloaded by the browser, always
    with the same name: rename them if you work on several diagrams.

    == Saving and opening

    #ui[Save] downloads `diagram.json`, which contains the whole diagram. It is the
    file to keep if you want to edit the diagram again; #ui[Open] reads it. #ui[New]
    starts an empty diagram.
  ],
  figure(
    screenshot("menu-file", width: 100%),
    caption: [The File menu.],
  ),
)

#ui[Open] also reads the files of version 1 of the app and converts them to the
current format. The result can differ in some details: for example, triple lines
become double. If a file comes from a newer version, the app warns you and loads what
it can.

#note(title: "There is no automatic save")[
  Before #ui[New], #ui[Open] or closing the page, the app asks for confirmation if
  the canvas is not empty or there is something to undo. It asks even if you have
  just saved.
]

== Choosing an export

#reference(
  columns: (auto, auto, 1fr),
  header: ([Command], [File], [Content]),
  [#ui[SVG Image]], [`diagram.svg`], [Vector image],
  [#ui[PNG Image]], [`diagram.png`],
  [Raster image with a transparent background, at the resolution you choose],
  [#ui[PDF (Print)]], [chosen in the print dialog],
  [Vector image, except for patterns],
  [#ui[Typst Export]], [`diagram.tfdg`],
  [The diagram for the Typst package, see @typst],
  [#ui[LaTeX Export]], [`diagram.tex`],
  [The diagram for the LaTeX package, see @latex],
)

The images are cropped to the diagram, with a margin of 8 pt, and have its true size:
100 units in the app are 100 pt in a document. Page, grid and hidden objects are not
exported.

Labels in source code are not typeset in the images: see @text-properties.

=== PNG
The app asks for a resolution in dots per inch; 300 is the initial value.

=== PDF
#grid(
  columns: (1fr, 5.4cm),
  gutter: 1.2em,
  [
    The app opens the diagram in a new tab with the print dialog of the browser: choose
    to save as PDF there. The page has the size of the diagram. If nothing happens, check
    that the browser allows the page to open pop-up windows.

    If the diagram contains patterns, the app first asks for a resolution: patterns become
    images, everything else stays vector.
  ],
  figure(
    screenshot("dialog-pdf", width: 100%),
    caption: [The resolution of the patterns in a PDF.],
  ),
)

#note(title: "Safari")[
  With Safari the page of the PDF does not have the size of the diagram: it has the paper
  size of the print dialog, such as A4.
]
