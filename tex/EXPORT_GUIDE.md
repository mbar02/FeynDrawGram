# Writing the web-app → `.tex` export engine

A practical guide for implementing the web app's **Export TeX** action: turning a
v2 scene into a `.tex` file in the FeynDrawGram *command format* that the `tex/`
package renders. Read alongside `feyndrawgram-doc.tex` (the format reference) and
`../SESSION_SUMMARY.md` §12 (design rationale).

---

## 1. The idea (and why it is efficient)

The package **reproduces the render itself** — it recomputes every curve in
`pgfmath`. So the exported file is NOT sampled polylines; it is a short list of
**object commands**, one per scene object:

```latex
\fdgversion{2.0}
\feyndrawgram{
  \fdgnode{ center={40,60}, shape={ellipse, rx=4, ry=4}, fill={color=000000} }
  \fdgedge{ start={40,60}, end={220,60},
            markers={ {shape={arrow, width=16, height=11}} } }
  \fdgtext{ position={130,52}, align={center,bottom}, content={$e^-$} }
}
```

With the package doing the geometry, the file stays compact and
**hand-editable** — the whole reason the command format was designed.

The exporter's only job is a faithful **model → command-string** translation. It
does **no geometry** (no sampling, no curve math). If you find yourself sampling
a curve, stop — that belongs in the package, not the file.

---

## 2. Where it plugs in

The model→string emitter lives in its own DOM-free module
(`webapp/ts/ui/tex-export.ts`) and returns the `.tex` source;
`webapp/ts/ui/export.ts` owns the plumbing, mirroring `exportJson`:

```ts
export function exportTex(scene: Scene): boolean {
  const tex = buildTexExport(scene.listObjects());
  if (tex === null) return false;                // nothing visible to export
  downloadBlob(TEX_FILE, new Blob([tex], { type: "text/plain;charset=utf-8" }));
  return true;
}
```

The export is a single `.tex` file, MathJax labels included (§7), for LaTeX. In
plain TeX the diagram is the same and only the lines around it change:
`feyndrawgram-doc.tex` shows them.

The `export.tikz` handler in `webapp/ts/ui/actions.ts` calls `exportTex`, after the
same empty-diagram check as the other exports. `export.cetz` is the Typst
analogue (a `.tfdg` file) and is out of scope here.

---

## 3. Output skeleton

Two open questions — pick before you start; my recommendation in **bold**:

1. **Snippet vs full document.** A user who clicks "Export TeX" expects a file
   that *compiles*. **Emit a full standalone document** with the wrapper below,
   and put the reusable part (`\fdgversion` + `\feyndrawgram{…}`) clearly in the
   middle so it is easy to copy into an existing document.
2. **Page geometry.** A diagram is drawn at true scene size and is often taller
   than the default text block; an oversized picture is unbreakable and LaTeX
   pushes it to the next page, leaving a **blank page** (see feyndrawgram-doc →
   *Coordinates*). **Size the page to the diagram**: compute the scene bounding box
   (there is already an export bbox in `export.ts`), add a small margin, and emit
   `\usepackage[paperwidth=…pt, paperheight=…pt, margin=…]{geometry}` — or use
   `\documentclass{standalone}` (tight page, no geometry math needed). Prefer
   `standalone` unless you want a titled article.

```latex
\documentclass{standalone}   % or article + geometry sized to the bbox
\usepackage{feyndrawgram}
\begin{document}
\fdgversion{2.0}             % = APP_VERSION from core/version.ts, as MAJOR.MINOR
\feyndrawgram{
  … one command per object, in scene order …
}
\end{document}
```

Objects are emitted in **scene order = draw order** (`objects[0]` is the
back-most, the last is front-most) — the array order from `listObjects()`; do
not reorder. Skip objects with `visible === false` (they are excluded from image
exports too — match that).

---

## 4. Formatting conventions (the contract)

| Rule | Detail |
|------|--------|
| Keys | camelCase, exactly as the `/fdg/*` pgfkeys families name them (§5). |
| Optional | **Every key is optional**; **omit** any whose value equals the package default (defaults in §5). Omitting = cleaner, smaller, hand-editable output. |
| Numeric pairs | `{x,y}` with **no space after the comma** (`center={40,60}`). |
| Numbers | Round to ≤ 3 decimals and strip trailing zeros (coords are pt; sub-0.001 pt is invisible). No scientific notation. |
| Colors | `RRGGBB` lowercase hex from `{r,g,b}`; append `AA` (= `round(a*255)`) **only when `a < 1`** → `RRGGBBAA`. |
| Draw order | Array order; first = back. |
| Escaping | `content` needs care — see §7. Other values are numbers/keywords, no escaping. |

A tiny `kv(...)` helper that joins only the present keys keeps the emitter
readable, e.g. `kv({ center, shape, fill })` dropping `undefined` entries.

---

## 5. Object & value mapping

Types are in `webapp/ts/generated/wasm/engine.d.ts`; the authoritative key names
+ defaults are the pgfkeys families and `@reset` macros in
`feyndrawgram.code.tex`. **Defaults below are what the package assumes when a key
is absent — omit a value that equals it.**

### `\fdgnode{…}` (from `Node`)

| Key | Source | Default (omit if…) |
|-----|--------|--------------------|
| `center={x,y}` | `center` | always emit |
| `shape={…}` | `shape` | ellipse `rx=8, ry=8` |
| `stroke={…}` | `stroke` | line, `width=1`, black, solid, round |
| `fill={…}` | `filling` | `{none}` |
| `direction=<deg>` | `direction` | `0` |

### `\fdgedge{…}` (from `Edge`)

| Key | Source | Default (omit if…) |
|-----|--------|--------------------|
| `start={x,y}` / `end={x,y}` | `start` / `end` | always emit |
| `curvature={…}` | `curvature` | `{arc, sagitta=0}` (straight) |
| `angle=<deg>` | `angle` | **open edge: never emit** (derived chord backup, unused by the package). **Loop only** (coincident endpoints): emit when ≠ 0 — it is load-bearing. |
| `stroke={…}` | `stroke` | line, 1, black, solid, round |
| `lineType={…}` | `lineType` | `{straight}` |
| `multiplicity={…}` | `multiplicity` | `{single}` |
| `markers={ {…}, … }` | `markers` | empty → omit |

### `\fdgtext{…}` (from `Text`) — see §7

A `mathJax` label carries its `fontSize` and `color`; a `sourceCode` label
inherits both from the document (owner rule), so they are not emitted.

| Key | Source | Default (omit if…) |
|-----|--------|--------------------|
| `position={x,y}` | `position` | always emit |
| `align={X,Y}` | `alignX`,`alignY` | `center,center` |
| `fontSize=<pt>` | `fontSize` | mathJax: always emit; sourceCode: never |
| `color=RRGGBB[AA]` | `color` | mathJax: always emit; sourceCode: never |
| `content={…}` | `content` | always emit (§7) |

### `\fdgpath{…}` (from `PathObject`) — see §6

| Key | Source | Default |
|-----|--------|---------|
| `fill={…}` | `filling` | `{none}` |
| `edges={ {…}, … }` | `edges` (resolved) | — |

### Value groups

**`shape` (`GlyphShape`)** — kind keyword + dimensions:
`{ellipse, rx, ry}` · `{box|otimes|ocross|odot|cross|boxcross|arrow, width, height}`.

**`stroke` (`Stroke`)** — `{none}` or
`{ width=1, color=RRGGBB, style=solid|dashed|dotted|dashDot, dashLength=5, cap=round|square|butt }`.
The `StrokeStyle` union carries `length` for non-solid styles → emit as
`dashLength` (omit when 5). Omit `style` when solid, `cap` when round, `color`
when `000000`, `width` when `1`.

**`fill` (`Filling`)** — `{none}` · `{color=RRGGBB}` ·
`{ pattern=lines|crosshatch|dots|checkerboard, color=RRGGBB, background=RRGGBB,
size=2, spacing=10, angle=0 }` (defaults shown; omit at default; `background`
default `ffffff`).

**`curvature` (`Curvature`)** — `{arc, sagitta}` (omit whole key if `sagitta=0`)
· `{bezier, startTangent={angle,length}, endTangent={angle,length}}`. Tangent
pairs are `{angleDeg,length}`.

**`lineType` (`LineType`)** — `{straight}` ·
`{wavy, amplitude=8, wavelength=20, phaseStart=180, phaseEnd=0}` ·
`{springy, amplitudeX=10, amplitudeY=10, wavelength=20, phaseStart=180, phaseEnd=0}`.

**`multiplicity` (`Multiplicity`)** — `{single}` · `{double, spacing=3}`.

**`markers`** — a nested brace list `markers={ {m1}, {m2} }`. **Each** marker
(`CurveMarker`): `position=50`, `shape={arrow, width=9, height=6}`,
`stroke={none}`, `fill={color=000000}`, `orientToTangent=true`, `angleOffset=0`,
`shiftX=0`, `shiftY=0`. ⚠ A marker's stroke/fill **defaults differ from a
node's**: default stroke is `none`, default fill is **black** — so for a marker,
omit `stroke` when none and `fill` when solid black. Emit each marker as
`{ … }`; the package iterates the list via pgfkeys `.list` (do not add a trailing
comma issue — a normal `, `-joined list is fine).

---

## 6. Paths inline their edges

`PathObject.edges` is `EdgeRef[]` = `{ id, reversed }`. The `.tex` has **no ids**,
so the path must **copy each referenced edge's baseline geometry inline**. For
each ref, look the `Edge` up by id in the scene and emit only the baseline keys:

```latex
\fdgpath{ fill={color=cce0ff},
          edges={ {start={300,330}, end={440,330}, curvature={arc, sagitta=28}},
                  {start={300,330}, end={440,330}, curvature={arc, sagitta=-28},
                   reversed=true} } }
```

Emit per member: `start`, `end`, `curvature`, `angle` (loop only), and
`reversed=true` when the ref is reversed. **Do not** emit stroke / lineType /
markers — the path fills the region bounded by the *baselines* only. Drop refs
whose edge id is missing from the scene (matches the engine, which strips dangling
refs); a ref to a HIDDEN edge is kept, since it still bounds the region. If the
diagram also shows the edges' outlines, those are separate
`\fdgedge` objects already in the scene — the path does not draw them.

---

## 7. Text

Every label is written as LaTeX source in `content=` and typeset by the
document (owner decision, 2026-12-28). `Text.mode` decides the rest.

### `sourceCode`

The content is the author's code: write it **exactly as typed, with no change at
all**, no escaping included (owner rule). `fontSize` and `color` do not apply to
this mode: do not emit them.

### `mathJax`

Emit `fontSize` and `color` too. In the content, and only here:

- `%` becomes `\%`;
- `&` becomes `\&` in the text; between two `$` it stays, because it aligns
  matrices and the like.

A character that already has a backslash is left alone. **No other conversion**:
labels that MathJax accepts and LaTeX does not (a bare `_`, `^` or `#` in the
text, characters missing from the document's font) are the author's to fix. The
packages the commands need (`amsmath`, `amssymb`, `cancel`, …) are the
document's to load.

```latex
\fdgtext{ position={130,68}, align={center,top}, fontSize=12, color=1f5fbf,
          content={$p_1$ at 50\%} }
```

---

## 8. Verifying the output

The package is feature-complete and self-compiles clean, so a failing export is
almost always a *format* slip, not a geometry bug. Check in this order:

1. **`tex/example.tex`** is the golden syntax reference — it exercises every
   command, key, pattern, line type, marker and a filled path. Match its shapes.
2. **Round-trip**: export a scene to `.tex`, run `pdflatex`, and compare to the
   **SVG/PNG export of the same scene** — the package mirrors `webapp/ts/ui/render/`,
   so they should line up. Differences usually mean a wrong key or a bad number
   format (space after a comma, an unrounded float, a missing hex digit).
3. **Blank page?** Almost always the diagram is taller/wider than the page (the
   overflow trap, feyndrawgram-doc → *Coordinates*) — check the PDF page count before
   suspecting geometry. Sizing the page from the bbox (§3) avoids it.

---

## 9. Sources of truth

- **Model types & optional-field defaults** — `webapp/ts/generated/wasm/engine.d.ts`
  (generated from `webapp/engine/src/objects.rs`, where the serde `#[serde(default)]`
  values live).
- **Command format: key names & defaults** — the `/fdg/{shape,stroke,fill,node,
  text,curv,linetype,mult,edge,marker,pathedge,path}` pgfkeys families and the
  `@reset` macros in `feyndrawgram.code.tex`; human reference in `feyndrawgram-doc.tex`
  (*Format*).
- **Field semantics (how the model becomes a drawing)** — `webapp/ts/ui/render/`
  (the reference renderer) and `typst/src/feyndrawgram.typ` (the parallel port).
- **Design rationale & history** — `../SESSION_SUMMARY.md` §12.

---

## 10. Worked example

Scene (4 objects, in order): a fermion edge with a mid-arrow, its two endpoint
dots, and an `$e^-$` label. Minimal faithful output (defaults omitted — note the
marker's black fill and `position=50` are defaults, so they vanish):

```latex
\fdgversion{2.0}
\feyndrawgram{
  \fdgedge{ start={40,60}, end={220,60},
            markers={ {shape={arrow, width=16, height=11}} } }
  \fdgnode{ center={40,60},  shape={ellipse, rx=4, ry=4}, fill={color=000000} }
  \fdgnode{ center={220,60}, shape={ellipse, rx=4, ry=4}, fill={color=000000} }
  \fdgtext{ position={130,52}, align={center,bottom}, content={$e^-$} }
}
```

Things this shows: draw order (edge under the dots), pair formatting with no
space after the comma, `stroke` omitted (default line), and the marker's `stroke`
(none) / `fill` (black) / `position` (50) all omitted. The `$e^-$` label is a
`sourceCode` label — typeset by the document, no size/color emitted. Were it a
`mathJax` label, `fontSize` and `color` would come before `content` in the
`.tex` (§7). `tex/example.tex` contains one label of each kind.
