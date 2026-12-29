// Layout of the manual, and the elements its chapters share.
//
// Copyright (C) 2026 Martino Barbieri, Luigi de Gennaro
// Authors: Martino Barbieri, Luigi de Gennaro
// SPDX-License-Identifier: GPL-3.0-or-later

#let accent = rgb("#2a6fdb")

// Layout of the whole document.
#let doc(
  authors: none,
  rawauthors: (),
  date: none,
  title: none,
  subtitle: none,
  description: none,
  keywords: (),
  body,
) = {
  set document(
    title: title,
    author: rawauthors,
    description: description,
    keywords: keywords,
    date: datetime.today(),
  )
  set text(lang: "en", size: 11pt, font: "Libertinus Serif")
  set par(justify: true)

  // Running header: current chapter and page number. Not on the title page nor
  // where a chapter begins.
  set page(header-ascent: 12%, header: context {
    let chapters = heading.where(level: 1)
    let new-chapter = query(chapters).any(
      h => h.location().page() == here().page(),
    )
    if counter(page).get().last() == 1 or new-chapter { return }
    let previous = query(selector(chapters).before(here()))
    let chapter = if previous != () {
      let current = previous.last()
      if current.numbering != none {
        [_Ch._ #counter(heading).at(current.location()).first() — ]
      }
      smallcaps(current.body)
    }
    place(bottom, line(length: 100%))
    align(bottom, {
      grid(
        columns: (4fr, 1fr),
        align(left, chapter), align(right, counter(page).display()),
      )
      v(0.4em)
    })
  })

  set heading(numbering: "1.1.i.")
  show heading.where(level: 1): set heading(supplement: [Chapter])
  show heading: hd => {
    if hd.level == 1 {
      pagebreak(weak: true)
      let rule = line.with(start: (0em, -0.2em), length: 100%, stroke: 2pt)
      block(below: 1.2em, smallcaps(par(
        hanging-indent: 7em,
        first-line-indent: 0em,
        justify: false,
        {
          if hd.numbering != none {
            text(size: 1.1em)[chap. #counter(heading).get().first() ]
            box(width: 5%, rule())
            " "
          }
          text(size: 1.3em, hd.body)
          " "
          box(width: 1fr, rule())
        },
      )))
    } else if hd.level == 2 {
      block(above: 1.6em, below: 0.9em, sticky: true, move(dx: -1.8em, {
        counter(heading).display()
        h(1em)
        hd.body
      }))
    } else {
      block(above: 1.3em, below: 0.7em, sticky: true, {
        h(-0.9em)
        [§ ]
        hd.body
      })
    }
  }

  set outline(title: "Contents", indent: 1.5em, depth: 2)
  set outline.entry(fill: repeat(" . "))
  show outline.entry.where(level: 1): it => {
    v(8pt, weak: true)
    strong(it)
  }

  show link: set text(fill: accent)
  show figure.caption: set text(size: 0.9em)
  show raw.where(block: false): box
  show raw.where(block: true): it => block(
    fill: luma(97%),
    stroke: 0.4pt + luma(80%),
    radius: 2pt,
    inset: 8pt,
    width: 100%,
    it,
  )

  v(1fr)
  align(center, {
    text(size: 2.5em, title)
    linebreak()
    smallcaps(text(size: 1.8em, subtitle))
    v(1em)
    authors
    v(0.5em)
    date
  })
  v(1fr)
  body
}

// A remark that interrupts the text.
#let note(title: "Note", body) = block(
  fill: rgb("#eef5ff"),
  stroke: 0.8pt + accent,
  inset: 9pt,
  radius: 4pt,
  width: 100%,
)[*#title.* #body]

// The name of something on the screen: a menu, a button, a field.
#let ui(body) = strong(body)

// A key or a combination of keys, such as `key("Ctrl+Z")`.
#let key(combination) = {
  let cap = box.with(
    stroke: 0.5pt + luma(60%),
    radius: 2pt,
    inset: (x: 3pt),
    outset: (y: 2.5pt),
  )
  combination.split("+").map(k => cap(text(size: 0.85em, k))).join([+])
}

// A reference table with a header row.
#let reference(columns: 2, header: (), ..cells) = {
  set text(size: 0.92em)
  set par(justify: false)
  block(width: 100%, table(
    columns: columns,
    stroke: (x, y) => if y == 0 { (bottom: 0.8pt) } else {
      (bottom: 0.3pt + luma(80%))
    },
    inset: (x: 5pt, y: 5pt),
    align: left + top,
    table.header(..header.map(strong)),
    ..cells,
  ))
}

// The screenshot `pics/<name>.png`, with a thin border.
#let screenshot(name, ..args) = box(
  stroke: 0.4pt + luma(70%),
  radius: 2pt,
  clip: true,
  image("pics/" + name + ".png", ..args),
)

// Numbered labels over a picture. `marks` are positions in the picture, as
// fractions of its width and height, numbered from 1.
#let numbered(picture, marks) = box({
  picture
  for (i, (x, y)) in marks.enumerate() {
    place(top + left, dx: x * 100%, dy: y * 100%, place(
      center + horizon,
      circle(radius: 0.75em, fill: accent, stroke: 1pt + white, align(
        center + horizon,
        text(fill: white, size: 0.8em, weight: "bold", str(i + 1)),
      )),
    ))
  }
})
