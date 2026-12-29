// Reference of the properties.
//
// Copyright (C) 2026 Martino Barbieri, Luigi de Gennaro
// Authors: Martino Barbieri, Luigi de Gennaro
// SPDX-License-Identifier: GPL-3.0-or-later

#import "../template.typ": key, reference, screenshot, ui

= Properties <properties>

In Advanced mode the #ui[Properties] section shows the properties of the selected
objects. In Quick mode, double-click an object to see them.

- With the Node or Edge tool active and nothing selected, in Advanced mode, the
  properties are those of the *next* object to draw.
- With several objects selected, only the properties they share are shown. A dash
  marks a number, a text or a choice that differs. A change applies to all
  the selected objects.
- A number or a text is applied when you press #key("Enter") or leave the field.

Lengths are in points and angles in degrees.

== Lines

=== Curvature
#ui[Kind] is one of:

- #ui[Arc]: an arc of a circle. #ui[Sagitta] is the distance between the middle
  of the arc and the straight segment between its ends; 0 is a straight line, and
  the sign chooses the side;
- #ui[Bezier]: a cubic Bézier curve. Each end has an #ui[angle] and a #ui[length],
  the direction and the strength of its tangent.

#figure(
  image("../pics/curvatures.svg", width: 92%),
  caption: [Curvatures. A loop is an arc whose ends coincide: its sagitta is the
    radius.],
)

=== Stroke <stroke>
#ui[Kind] is #ui[None] or #ui[Line]. A line has:

- #ui[Width]\;
- #ui[Cap], the shape of the ends: #ui[Round], #ui[Square (wide)] or
  #ui[Flat (short)]\;
- #ui[Style]: #ui[Solid], #ui[Dashed], #ui[Dotted] or #ui[Dash-dot]. The last three
  have a #ui[Length]\;
- #ui[Color].

#figure(
  image("../pics/strokes.svg", width: 92%),
  caption: [Styles and caps. The thin red line marks the length of the edge.],
)

=== Line
#ui[Kind] is #ui[Straight], #ui[Wavy] or #ui[Springy]. It combines with any
curvature: a wavy line can follow an arc, a Bézier curve or a loop.

#reference(
  columns: (auto, 1fr, auto),
  header: ([Property], [Meaning], [Initial value]),
  [#ui[Amplitude]], [Height of the wave (#ui[Wavy])], [2.5],
  [#ui[Amplitude X], #ui[Amplitude Y]],
  [Size of the coils, along and across the line (#ui[Springy])], [2.5, 2.5],
  [#ui[Phase start], #ui[Phase end]], [Phase at the two ends], [180, 0],
  [#ui[Wavelength]],
  [Length of a period. It is adjusted slightly, to fit the length of the line and
    the two phases],
  [7],
)

#figure(
  image("../pics/waves.svg", width: 100%),
  caption: [Wavy lines (top) and springy lines (bottom).],
)

=== Multiplicity
#ui[Single], or #ui[Double] for two parallel lines. #ui[Spacing] is the
distance between them.

=== Markers
#grid(
  columns: (1fr, 3.7cm),
  gutter: 1.2em,
  [
    Markers are symbols placed along the line, such as the arrow of a fermion. The
    button #ui[\+ Add marker] adds one; the arrows and the cross next to its name move
    it in the list and remove it. A click on the name folds it.

    Each marker has a #ui[Preset] menu (two arrows and the vertex presets), a
    #ui[Shape], a #ui[Stroke] and a #ui[Filling] like those of a node, and:

    - #ui[Position %]: 0 is the start of the line and 100 the end. Values outside
      this range continue straight beyond the ends;
    - #ui[Orient to tangent]: whether the marker turns with the line;
    - #ui[Angle offset]: a further rotation. With 180 an arrow is reversed;
    - #ui[Shift X], #ui[Shift Y]: a displacement, along and across the line if the
      marker is oriented to the tangent, horizontal and vertical otherwise.

    #figure(
      image("../pics/markers.svg", width: 100%),
      caption: [Markers. The center of the marker is at the given position.],
    )
  ],
  figure(
    screenshot("panel-marker", width: 100%),
    caption: [A marker.],
  ),
)

== Nodes

- #ui[Shape]: #ui[Ellipse], #ui[Box], #ui[Cross], #ui[Circle ×], #ui[Circle +],
  #ui[Circle dot], #ui[Box ×] or #ui[Arrow]. An ellipse has two radii, #ui[rx] and
  #ui[ry]\; the other shapes have a #ui[Width] and a #ui[Height], and #ui[Circle dot]
  also a #ui[Dot radius].
- #ui[Stroke]: the outline, as described for lines in @stroke.
- #ui[Fill]: see @fill.
- #ui[Direction]: the rotation of the node.

== Labels <text-properties>

- #ui[Align X] (#ui[Left], #ui[Center], #ui[Right]) and #ui[Align Y] (#ui[Top],
  #ui[Center], #ui[Bottom]): which part of the label is at its position.
- #ui[Content]: the text.
- #ui[Mode]: #ui[Preview (MathJax)] or #ui[Source code].
- #ui[Font size] and #ui[Color], for MathJax labels only.

#figure(
  image("../pics/alignment.svg", width: 92%),
  caption: [Alignment. The red cross is the position of the label.],
)

#reference(
  columns: (auto, 1fr, 1fr),
  header: ([], [Preview (MathJax)], [Source code]),
  [Syntax],
  [LaTeX formulas between `$` signs. The rest is upright text],
  [The code of your document, LaTeX or Typst],
  [In the app], [Typeset], [The code itself],
  [SVG, PDF], [Typeset], [The code itself],
  [PNG], [Typeset], [Left out],
  [Typst Export], [As in the app, with its size and color],
  [Typeset by Typst, with the font and size of the document],
  [LaTeX Export], [Typeset by LaTeX, with its size and color],
  [Typeset by LaTeX, with the font and size of the document],
)

In short, use *MathJax* labels if you export images, and *source code* labels if you
use one of the packages and want labels that match the document. A MathJax label with
a mistake shows its code instead of the formula. MathJax labels also accept chemical
formulas and units, with `\ce{…}` and `\pu{…}` inside a formula.

== Filled regions

- #ui[Edges]: the lines that enclose the region, in order. Drag the handle on the
  left to reorder them; #ui[−] removes a line; the menu with #ui[+] adds one.
  Resting the pointer on a line highlights it on the canvas.
- #ui[Reversed]: whether the line is followed from its end to its start. If a region
  looks twisted, check the order and this option.
- #ui[Fill]: see below.

== Fill <fill>

#ui[Kind] is #ui[None], #ui[Color] or #ui[Pattern]. A pattern has a #ui[Kind], a
#ui[Background] and a #ui[Color], and:

#reference(
  columns: (auto, 1fr),
  header: ([Property], [Meaning]),
  [#ui[Size]],
  [Width of the lines, diameter of the dots or side of the squares],
  [#ui[Spacing]],
  [Space between lines or dots. For #ui[Checkerboard], the side of a cell: equal
    to #ui[Size] for a regular checkerboard],
  [#ui[Angle]], [Rotation of the pattern],
)

#figure(
  image("../pics/fills.svg", width: 92%),
  caption: [Fills.],
)

== Colors

#grid(
  columns: (1fr, 4.6cm),
  gutter: 1.2em,
  [
    A click on a color opens the color picker:

    - 16 ready colors;
    - #ui[Alpha], the opacity;
    - #ui[RGBA / hex]: accepts `#rgb`, `#rrggbb`, both also with an alpha channel,
      `rgb(…)` and `rgba(…)`;
    - #ui[CMYKA]: `cmyk(c, m, y, k)` and `cmyka(c, m, y, k, a)`, with percentages
      and an alpha from 0 to 1. The conversion is a simple formula, without color
      profiles, and the diagram stores RGB;
    - #ui[Sample drawn color] picks a color from the screen. The button appears only
      in browsers that support it.
  ],
  figure(
    screenshot("color", width: 100%),
    caption: [The color picker.],
  ),
)
