// Manual of the FeynDrawGram web app. Compile with: typst compile docs/main.typ
//
// Copyright (C) 2026 Martino Barbieri
// Authors: Martino Barbieri, Luigi de Gennaro
// SPDX-License-Identifier: GPL-3.0-or-later

#import "template.typ": doc

#show: doc.with(
  title: "FeynDrawGram",
  subtitle: "Manual of the web app",
  authors: [Martino Barbieri, Luigi de Gennaro and Claude (Anthropic's AI model)],
  rawauthors: ("Martino Barbieri", "Luigi de Gennaro"),
  date: [Version 2.0],
  description: "Manual of the FeynDrawGram web app",
  keywords: ("Feynman diagrams", "LaTeX", "Typst"),
)

#outline()

#include "chapters/introduction.typ"
#include "chapters/interface.typ"
#include "chapters/drawing.typ"
#include "chapters/properties.typ"
#include "chapters/files.typ"
#include "chapters/typst.typ"
#include "chapters/latex.typ"
#include "chapters/shortcuts.typ"
#include "chapters/credits.typ"
