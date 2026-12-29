// Keyboard and mouse.
//
// Copyright (C) 2026 Martino Barbieri, Luigi de Gennaro
// Authors: Martino Barbieri, Luigi de Gennaro
// SPDX-License-Identifier: GPL-3.0-or-later

#import "../template.typ": key, reference, ui

= Keyboard and mouse

On a Mac, #key("Cmd") works like #key("Ctrl") and #key("Option") is #key("Alt").
Shortcuts are inactive while you type in a field. Some browsers keep a few
combinations for themselves, such as #key("Ctrl+N"): in that case use the menu.

#grid(
  columns: (1.2fr, 1fr),
  gutter: 3em,
  [
    == Menus

    #reference(
      columns: (1fr, 1fr),
      header: ([Command], [Keys]),
      ..(
        ("New", "Ctrl+N"),
        ("Open", "Ctrl+O"),
        ("Save", "Ctrl+S"),
        ("Undo", "Ctrl+Z"),
        ("Redo", "Ctrl+Shift+Z"),
        ("Cut", "Ctrl+X"),
        ("Copy", "Ctrl+C"),
        ("Paste", "Ctrl+V"),
        ("Delete Selection", "Delete"),
        ("Center page", "Alt+C"),
        ("Zoom: 100%", "Alt+R"),
        ("Zoom: +10%", "Alt+I"),
        ("Zoom: -10%", "Alt+O"),
        ("Documentation", "F1"),
      ).map(((command, keys)) => (ui(command), key(keys))).flatten(),
    )
  ],
  [
    == Tools

    #reference(
      columns: (1fr, 1fr),
      header: ([Tool], [Key]),
      ..(
        ("Select", "Esc"),
        ("Pan", "M"),
        ("Node", "P"),
        ("Edge", "L"),
        ("Path", "F"),
        ("Text", "T"),
      ).map(((tool, keys)) => (tool, key(keys))).flatten(),
    )
  ],
)

== On the canvas

#reference(
  columns: (1fr, 1fr),
  header: ([Action], [Keys and mouse]),
  [Add to the selection, or remove], [#key("Shift") and click],
  [Show the properties of an object], [Double click],
  [Move the selection by one step], [Arrow keys],
  [Ignore snapping], [Hold #key("Alt")],
  [Resize a selection around its center], [#key("Shift") and drag a corner],
  [Rotate a selection], [#key("Alt") and drag a corner],
  [Finish a path], key("Enter"),
  [Cancel a line, a path or a paste], key("Esc"),
  [Pan], [Wheel],
  [Zoom], [#key("Ctrl") and wheel, or pinch],
)

@handles lists the modifier keys of each handle.
