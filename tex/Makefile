# Builds the documentation and the CTAN upload archive into build/.
#   make doc    -> build/feyndrawgram-doc.pdf
#   make ctan   -> build/feyndrawgram.zip  (the file to upload to CTAN)
#   make clean  -> removes build/
# Everything generated stays in build/, so the source folder stays clean.
#
# Copyright (C) 2026 Martino Barbieri, Luigi de Gennaro
# Authors: Martino Barbieri, Luigi de Gennaro
# SPDX-License-Identifier: GPL-3.0-or-later

PKG     := feyndrawgram
BUILD   := build
DOC     := $(BUILD)/$(PKG)-doc.pdf
ZIP     := $(BUILD)/$(PKG).zip
# Files shipped to CTAN, besides the compiled documentation.
SOURCES := README.md $(PKG).sty $(PKG).tex $(PKG).code.tex $(PKG)-doc.tex \
           example.tex ../LICENSE

.PHONY: doc ctan clean

doc: $(DOC)
ctan: $(ZIP)

# Run inside build/ so the auxiliary files land there; TEXINPUTS finds the
# package files in this folder. Two runs resolve the table of contents.
$(DOC): $(PKG)-doc.tex $(PKG).sty $(PKG).code.tex
	mkdir -p $(BUILD)
	cd $(BUILD) && for run in 1 2; do \
	  TEXINPUTS=..: pdflatex -interaction=nonstopmode -halt-on-error ../$(PKG)-doc.tex \
	    > /dev/null || { tail -n 30 $(PKG)-doc.log; exit 1; }; \
	done

# CTAN wants one top-level folder named after the package, with no hidden or
# intermediate files: only the listed files are copied.
$(ZIP): $(SOURCES) $(DOC)
	rm -rf $(BUILD)/$(PKG) $@
	mkdir -p $(BUILD)/$(PKG)
	cp $(SOURCES) $(DOC) $(BUILD)/$(PKG)/
	chmod 644 $(BUILD)/$(PKG)/*
	cd $(BUILD) && zip -q -r -X $(PKG).zip $(PKG)

clean:
	rm -rf $(BUILD)
