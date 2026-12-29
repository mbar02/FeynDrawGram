// Drawing and editing objects.
//
// Copyright (C) 2026 Martino Barbieri, Luigi de Gennaro
// Authors: Martino Barbieri, Luigi de Gennaro
// SPDX-License-Identifier: GPL-3.0-or-later

#import "../template.typ": key, reference, screenshot, ui

= Drawing <drawing>

A diagram is made of four kinds of object: *nodes* (vertices, blobs, boxes),
*edges* (lines), *texts* (labels) and *paths* (filled regions). Objects are
independent: a line that ends on a vertex is not attached to it. To move them
together, select both.

== A first diagram <first-diagram>

These steps, in Quick mode, draw the diagram in @window-quick.

+ In the side panel choose #ui[Fermion propagator]. The Edge tool becomes active.
  Draw the four external lines, dragging each one from its start to its end: the
  arrow points along the drawing direction.
+ Choose #ui[Photon propagator] and draw the line in the middle.
+ Choose #ui[Small dot] and click the two vertices.
+ Press #key("T"), click where a label goes, type it and press #key("Enter").
  Formulas go between dollar signs, for example `$e^-$` or `$\mu^+$`.
+ Choose #ui[File > Save] to keep a copy that you can edit again, and one of the
  exports in the same menu to use the diagram in a document (see @files).

#figure(
  screenshot("window-quick", width: 100%),
  caption: [The finished diagram, in Quick mode.],
) <window-quick>

== Presets

A preset gives a line or a vertex a complete look. In Quick mode the presets are in
the side panel; in Advanced mode they are in the #ui[Preset] menu at the top of
#ui[Properties].

#figure(
  image("../pics/presets-lines.svg", width: 92%),
  caption: [Presets for lines.],
)
#figure(
  image("../pics/presets-vertices.svg"),
  caption: [Presets for vertices.],
)

If all the selected objects are of the preset's kind, they take its look.
Otherwise, in Quick mode, choosing a preset activates the tool that draws with it.
In both cases the next object starts from that preset. A preset does not change
position, direction and curvature.

== Lines

Choose the Edge tool (#key("L")) and either

- drag from the start to the end of the line, or
- click the start, then click the end.

Until the line is finished a preview follows the pointer; #key("Esc") cancels it.
New lines go below all the other objects, so that vertices stay visible.

To bend a line, select it and drag the handle in its middle (see @handles).

== Vertices, blobs and boxes

Choose the Node tool (#key("P")) and either

- click to place a node with the size of the current preset or properties, or
- drag to draw a node that fills the dragged rectangle, for example for a blob.

== Labels

Choose the Text tool (#key("T")) and click an empty point to add a label there, or
click an existing label to edit its text.

#figure(
  screenshot("dialog-text", width: 7cm),
  caption: [The prompt for a new label, in Quick mode.],
)

There are two kinds of label, *MathJax* and *source code*. New labels are of the
first kind in Quick mode and of the second in Advanced mode; the #ui[Mode]
property switches between them. @text-properties compares them.

== Filled regions <paths>

A path fills the region enclosed by existing lines. There are two ways to make one:

- select the lines, then choose the Path tool (#key("F")). The app orders the
  lines by joining the nearest ends. If the selection contains anything
  that is not a line, an error message appears;
- with nothing selected, choose the Path tool, click the lines one after the other
  and press #key("Enter"). #key("Esc") cancels.

#figure(
  image("../pics/paths.svg", width: 100%),
  caption: [Two arcs; the same arcs with a path in the default color; a path with a
    pattern.],
)

The path goes just below its lowest line. It has no outline of its own, and it
follows its lines when they change. If two consecutive lines do not touch, a
straight segment closes the gap. Deleting a line removes it from the path.

== Selecting

With the Select tool (#key("Esc")):

- click an object to select it, or an empty point to select nothing;
- #key("Shift") and click adds an object to the selection, or removes it;
- drag from an empty point to select with a rectangle. Dragging *downwards* selects
  the objects entirely inside it (solid border); dragging *upwards* also selects the
  ones it only touches (dashed border). With #key("Shift"), the objects found are
  added to the selection, or removed if already selected.

The rectangle is compared with the bounding box of each object. Selected objects
are drawn half transparent.

#figure(
  grid(
    columns: (1fr, 1fr),
    gutter: 1em,
    screenshot("select-contain", width: 100%),
    screenshot("select-touch", width: 100%),
  ),
  caption: [Left: dragging downwards. Right: dragging upwards.],
)

== Moving, copying, deleting

- Drag a selected object to move the whole selection. Moving a path moves its lines.
- The arrow keys move the selection by one step of the active snapping grid, or by
  1 pt if #ui[Snap to grid] is #ui[None].
- #ui[Edit > Copy], #ui[Cut] and #ui[Paste] work inside the app. After
  #ui[Paste], the copy follows the pointer: click to drop it, press #key("Esc") to
  cancel. A copied path keeps only the lines copied with it.
- #ui[Edit > Delete Selection], #key("Delete") or #key("Backspace") delete the
  selection.
- #ui[Edit > Undo] and #ui[Redo] cover every change to the diagram. A whole drag is
  a single step.

== Handles <handles>

When a single object is selected, the Select tool shows its handles.

#figure(
  grid(
    columns: (1fr, 1fr, 1fr),
    gutter: 0.8em,
    ..(
      ("straight", [Straight line]),
      ("arc", [Arc]),
      ("bezier", [Bézier curve]),
      ("loop", [Loop]),
      ("node", [Node]),
      ("text", [Text]),
    ).map(((name, label)) => {
      screenshot("handles-" + name, width: 100%)
      text(size: 0.9em, label)
    }),
  ),
  caption: [The handles of each object. A dashed ring marks the center of an arc.],
)

#reference(
  columns: (auto, 1fr, 1.5fr),
  header: ([Handle], [Drag], [With modifier keys]),
  [Line: an end], [Moves the end],
  [#key("Shift"): along the line, or along the circle of an arc. \
    #key("Alt"), on a straight line: turns it into a Bézier curve],
  [Line: middle], [Bends the line into an arc, or flattens it],
  [On an arc, #key("Shift"): turns it around its center. \
    #key("Alt"): turns it around its start. \
    #key("Alt+Shift"): turns it around its end],
  [Arc: center], [Changes the radius],
  [#key("Shift"): moves the arc in one of 8 directions. \
    #key("Alt"), #key("Alt+Shift"): as for the middle],
  [Bézier: tangent], [Changes direction and strength of the curve at that end],
  [#key("Shift"): keeps to multiples of 45°, to the direction between the two ends
    and its perpendicular, or to the direction of another line that ends there],
  [Loop: far point], [Resizes and turns the loop],
  [#key("Shift"): turns in steps of 45°. \ #key("Alt"): only turns],
  [Loop: center], [Moves the loop],
  [#key("Shift"): in one of 8 directions. \ #key("Alt"): only turns the loop],
  [Node: center], [Moves the node], [#key("Shift"): in one of 8 directions],
  [Node: sides], [Resizes and turns the node],
  [#key("Shift"): only resizes, or only turns in steps of 45°],
  [Text], [Moves the label], [#key("Shift"): in one of 8 directions],
)

- *Loops.* Drag one end of a line onto the other to close it into a circle, for
  example for a tadpole. Drag the point where it closes to open it again.
- A line that is almost straight becomes straight.
- A node that is small on the screen shows only its center: zoom in to see the
  other handles.
- A path has no handles.

== Resizing and rotating a selection

When several objects are selected, a box surrounds them.

#figure(
  screenshot("transform-box", width: 60%),
  caption: [The box around a selection.],
)

Drag a corner to *resize* the selection, keeping its proportions. With #key("Alt")
the corner *rotates* it. The opposite corner stays fixed; with #key("Shift"), the
center does. Resizing changes positions, curvatures and the size of nodes, but not
the width of the strokes, the text and the markers. Rotating turns nodes and
lines; labels move but stay horizontal.

== Snapping <snapping>

While you draw or move something, the pointer is attracted by notable points
within 12 pixels on the screen. In order of priority:

+ points of the objects: centers of nodes, ends and midpoints of lines,
  centers of arcs, centers of markers;
+ points where two lines, or a line and the border of a node, cross;
+ points where a line crosses the grid, and points of the grid;
+ any point along a line or the border of a node;
+ if #ui[Snap to grid] is active, the nearest point of the grid at any distance.

Hold #key("Alt") to ignore snapping. Zoom in for a finer control, since the
distance is measured on the screen. When you move several objects, all their
points are attracted by the other objects, but only the first object is attracted
by the grid. @view-options lists the options.

== Layers

#grid(
  columns: (1fr, 5cm),
  gutter: 1.2em,
  [
    The #ui[Layers] section lists all the objects; the first one is in front.

    - Click a row to select the object, with #key("Shift") to add it or remove it.
      Double-click it to see its properties.
    - Drag a row to change the order.
    - The eye hides or shows the object. A hidden object stays in the saved file,
      but it does not appear in the exported images and documents.
    - Resting the pointer on a row highlights the object on the canvas.
  ],
  figure(
    screenshot("panel-layers", width: 100%),
    caption: [Layers.],
  ),
)
