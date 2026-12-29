# FeynDrawGram

A modern, lightweight web application to draw Feynman diagrams and export them directly into **LaTeX (TikZ)** and **Typst (CeTZ)** code. 
You can try it live [here](https://mbarbieri.it/feyndrawgram/).

## Features

* **Multi-format Export:** Export a `.tex` file for LaTeX or a `.tfdg` file for Typst, both drawn by the `feyndrawgram` package. You can also export SVG, PNG and PDF, or save/load the diagram as JSON.
* **Custom Propagators:** Native support for straight or curved solid lines, dashed lines, photons (wavy), gluons (springs/coils), and gravitons (double wavy).
* **Extra Toolset:** Add blobs, boxes, and text labels. Source-code labels are typeset by your document, in LaTeX or Typst; MathJax labels are previewed in the app and keep their size and color.

## Usage & Dependencies

The exported files need the `feyndrawgram` package for LaTeX or Typst, plus any package your labels use.

## Feedback & Bugs

For comments, suggestions, or bug reports, please [open an issue on GitHub](https://github.com/mbar02/FeynDrawGram/issues) or write to [martino@mbarbieri.it](mailto:martino@mbarbieri.it).

## Authors

Martino Barbieri, Luigi de Gennaro and Claude, Anthropic's AI model.

- Martino Barbieri: concept, design and code
- Luigi de Gennaro: concept, documentation and beta testing
- Claude: code and documentation, written with Martino Barbieri

## License

Copyright (C) 2026 Martino Barbieri. The web app, the Typst package and the
LaTeX package are free software, released under the GNU General Public License,
version 3 or (at your option) any later version. See [LICENSE](LICENSE).

The web app includes [MathJax](webapp/vendor/mathjax/README.md) (Apache-2.0) and
[Rust libraries](webapp/vendor/rust/LICENSES.txt) under the MIT license.
