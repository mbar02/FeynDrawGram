
# FeynDrawGram - Render Feynman diagrams from FeynDrawGram JSON files

This package renders diagrams produced by the
[FeynDrawGram web app](https://mbarbieri.it/feyndrawgram/).
The input is the JSON exported by the "Save" button in the app.

Typical use:
```
#import "@preview/feyndrawgram:2.0.0": feyndrawgram

#feyndrawgram(json("my-diagram.json"))
```