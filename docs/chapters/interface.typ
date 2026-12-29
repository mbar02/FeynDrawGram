// The interface.
//
// Copyright (C) 2026 Martino Barbieri, Luigi de Gennaro
// Authors: Martino Barbieri, Luigi de Gennaro
// SPDX-License-Identifier: GPL-3.0-or-later

#import "../template.typ": key, numbered, reference, screenshot, ui

= The interface

FeynDrawGram runs in the browser, at #link("https://mbarbieri.it/feyndrawgram/").
There is nothing to install and no account. Diagrams stay on your device: the app
never uploads them. A window at most 420 pixels wide is too small, and the app
asks for a larger one.

== The window

#figure(
  numbered(
    screenshot("window-advanced", width: 100%),
    (
      (0.38, 0.023), (0.29, 0.077), (0.80, 0.077), (0.978, 0.023),
      (0.3, 0.3), (0.738, 0.26), (0.738, 0.5), (0.738, 0.83), (0.5, 0.982),
    ),
  ),
  caption: [The window in Advanced mode, with a line selected.],
) <window>

With reference to @window:

+ the *menu bar*, with the menus #ui[File], #ui[Edit], #ui[View], #ui[Theme] and
  #ui[Help]. A click on the logo opens #ui[Help > About]\;
+ the *toolbar*, with the drawing tools;
+ the *mode switch*, #ui[Quick] or #ui[Advanced]\;
+ the *panel button*, which shows and hides the side panel;
+ the *canvas*, with the page preview and the grid;
+ the #ui[View] section of the side panel, in Advanced mode only;
+ the #ui[Properties] section, called #ui[Presets] in Quick mode while it shows
  the presets;
+ the #ui[Layers] section;
+ the *status bar*: pointer coordinates on the left, active tool and zoom on the
  right.

A click on the title of a section of the side panel folds or unfolds it. Drag the
bar between two sections to resize them.

== Quick and Advanced mode <modes>

The mode changes the interface, not the diagram: you can switch at any time. The
app starts in Quick mode and then remembers your choice.

#reference(
  columns: (1.1fr, 2fr, 2fr),
  header: ([], [Quick], [Advanced]),
  [Side panel], [Presets for lines and vertices],
  [All the properties of the selected objects, or of the next object to draw],
  [View options], [Hidden. The last ones set in Advanced mode still apply],
  [In the #ui[View] section],
  [Properties of an object],
  [Double-click the object; #ui[← Presets] goes back],
  [Always shown for the selected objects],
  [New labels], [Typeset by MathJax], [Source code (see @text-properties)],
  [New lines and vertices], [Look of the chosen preset],
  [Any look set in #ui[Properties]],
)

Switching to Quick mode resets the look of the next line and vertex to the
default presets.

== The tools

#figure(
  screenshot("toolbar", width: 8.4cm),
  caption: [The toolbar: Select, Pan, Node, Edge, Path and Text.],
)

#reference(
  columns: (auto, auto, 1fr),
  header: ([Tool], [Key], [Use]),
  [Select], key("Esc"), [Select, move and reshape objects],
  [Pan], key("M"), [Drag the canvas],
  [Node], key("P"), [Draw a vertex, a blob, a box],
  [Edge], key("L"), [Draw a line],
  [Path], key("F"), [Fill the region enclosed by some lines],
  [Text], key("T"), [Add or edit a label],
)

A tool stays active until you choose another one. @drawing describes how each
one works.

== Moving around the canvas

#reference(
  columns: (1fr, 1.4fr),
  header: ([Action], [How]),
  [Pan], [Wheel, or two fingers on a touchpad],
  [Pan by dragging],
  [Middle mouse button, with any tool; or the Pan tool],
  [Zoom], [#key("Ctrl")/#key("Cmd") and wheel, or pinch on a touchpad],
)

The zoom goes from 5% to 2000%. The #ui[View] menu has these commands:

#reference(
  columns: (auto, auto, 1fr),
  header: ([Command], [Keys], [Effect]),
  [#ui[Center page]], key("Alt+C"), [Centers the page, at the same zoom],
  [#ui[Reset zoom]], [],
  [Returns to the initial zoom, where the width of an A4 page takes 80% of the
    free canvas],
  [#ui[Zoom: 100%]], key("Alt+R"), [Sets the zoom to 100%],
  [#ui[Zoom: +10%]], key("Alt+I"), [Zooms in],
  [#ui[Zoom: -10%]], key("Alt+O"), [Zooms out],
)

== Coordinates and units

Lengths are in points: 1 unit is 1 pt, or 1/72 of an inch. The origin is the
center of the page, $x$ grows to the right and $y$ grows *downwards*. Angles are
in degrees and, since $y$ points down, positive angles turn clockwise.

The page is only a visual reference: exports are cropped to the diagram, wherever
it is.

== View options <view-options>

#grid(
  columns: (1fr, 5cm),
  gutter: 1.2em,
  [
    In Advanced mode, the #ui[View] section of the side panel has two groups of
    options. The app remembers them; they are not part of the diagram.

    #ui[Canvas]:
    - #ui[Show page preview] draws the outline of the page;
    - #ui[Page size] is #ui[A4], #ui[A3], #ui[US Legal] or #ui[Custom (pt)],
      with a width and a height in points;
    - #ui[Show grid] draws the grid. It does not affect snapping;
    - #ui[Snap to grid] is #ui[None], #ui[Fine grid] (a step of 11.9 pt) or
      #ui[Coarse grid] (59.5 pt).

    #ui[Snap to objects] chooses which points of the existing objects attract the
    pointer. @snapping explains how snapping works.
  ],
  figure(
    screenshot("panel-view", width: 100%),
    caption: [View options.],
  ),
)

== Theme

The #ui[Theme] menu chooses between #ui[Light], #ui[Dark] and #ui[System], which
follows the setting of your device. The theme is about the interface: it does not
change the colors of the diagram.
