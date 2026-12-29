# Builds everything a release needs.
#   make         -> all the steps below, in this order
#   make tex     -> tex/build/feyndrawgram.zip   (the file to upload to CTAN)
#   make webapp  -> webapp/dist/                 (the folder to publish)
#   make typst   -> typst/examples/diagram.svg   (drawn by the package in typst/)
#   make docs    -> webapp/dist/docs/manual.pdf  (opened by Help > Documentation)
# The first step that fails stops everything and prints a red banner.
#
# Copyright (C) 2026 Martino Barbieri, Luigi de Gennaro
# Authors: Martino Barbieri, Luigi de Gennaro
# SPDX-License-Identifier: GPL-3.0-or-later

TYPST_VERSION := $(shell sed -n 's/^version *= *"\(.*\)"/\1/p' typst/typst.toml)

# Runs a command and names the step (the target) if it fails.
define step
@printf '\n==> %s\n' '$@'
@{ $(1); } || { \
  printf '\n\033[1;37;41m  %-46s  \033[0m\n' '' >&2; \
  printf '\033[1;37;41m  %-46s  \033[0m\n' 'BUILD FAILED: $@' 'Do not publish. The error is just above.' '' >&2; \
  printf '\n' >&2; \
  exit 1; }
endef

.PHONY: all tex webapp typst docs
# One step at a time, even with -j: the banner stays next to its error.
.NOTPARALLEL:

all: tex webapp typst docs
	@printf '\n==> Release ready: tex/build/feyndrawgram.zip and webapp/dist/\n'

tex:
	$(call step,$(MAKE) -C tex ctan)

webapp:
	$(call step,cd webapp && npm run dist)

# The example imports the package as @preview/feyndrawgram, like a user does. A
# link in the system's temporary folder makes that name point to typst/.
typst:
	$(call step,packages="$${TMPDIR:-/tmp}/feyndrawgram-packages" \
	  && mkdir -p "$$packages/preview/feyndrawgram" \
	  && ln -sfn "$(CURDIR)/typst" "$$packages/preview/feyndrawgram/$(TYPST_VERSION)" \
	  && typst compile --package-path "$$packages" \
	       typst/examples/diagram.typ typst/examples/diagram.svg)

# After webapp, because `npm run dist` empties webapp/dist.
docs: webapp
	$(call step,mkdir -p webapp/dist/docs \
	  && typst compile docs/main.typ webapp/dist/docs/manual.pdf)
