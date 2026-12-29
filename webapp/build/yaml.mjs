/* =============================================================================
 * build/yaml.mjs — Zero-dependency YAML mini-parser
 * -----------------------------------------------------------------------------
 * Parses the RESTRICTED subset of YAML used by config/menu.yaml. It is NOT a
 * full YAML implementation: it intentionally supports only what this project
 * needs, so it stays small, dependency-free and easy to audit.
 *
 * Supported:
 *   - block mappings:           key: value
 *   - nested mappings via indentation (2 spaces per level by convention)
 *   - block sequences:          - item   (of scalars or mappings)
 *   - a list item that starts a mapping:  - key: value  (then more keys
 *                                          indented to align under `key`)
 *   - inline flow mappings:     { value: solid, label: Solid }
 *   - scalars: strings, integers, floats, booleans (true/false), null (~/null)
 *   - quoted strings: "double" and 'single'
 *   - comments: from an unquoted '#' to end of line
 *   - blank lines
 *
 * Not supported (by design): anchors/aliases, multi-line scalars (| >),
 * flow sequences ([a, b]), complex keys, multiple documents.
 *
 * On malformed input it throws an Error with the 1-based line number.
 *
 * Copyright (C) 2026 Martino Barbieri, Luigi de Gennaro
 * Authors: Martino Barbieri, Luigi de Gennaro
 * SPDX-License-Identifier: GPL-3.0-or-later
 * ========================================================================== */

/**
 * Parse a YAML string into a plain JS value (object / array / scalar).
 * @param {string} source
 * @returns {any}
 */
export function parseYaml(source) {
  const lines = preprocess(source);
  if (lines.length === 0) return null;
  const [value] = parseBlock(lines, 0, lines[0].indent);
  return value;
}

/* -------------------------------------------------------------------------- */
/* Preprocessing: strip comments/blank lines, record indentation per line.    */
/* -------------------------------------------------------------------------- */

/**
 * @param {string} source
 * @returns {{ indent: number, content: string, line: number }[]}
 */
function preprocess(source) {
  const out = [];
  const rawLines = source.split(/\r?\n/);

  for (let i = 0; i < rawLines.length; i++) {
    const raw = rawLines[i];
    const stripped = stripComment(raw);
    if (stripped.trim() === "") continue; // blank or comment-only line

    const indent = stripped.length - stripped.trimStart().length;
    if (stripped.includes("\t")) {
      throw new Error(
        `YAML: tabs are not allowed for indentation (line ${i + 1})`,
      );
    }
    out.push({ indent, content: stripped.trim(), line: i + 1 });
  }
  return out;
}

/**
 * Remove a trailing comment (a '#' that is not inside quotes and is preceded by
 * start-of-line or whitespace). Keeps '#' inside quoted strings or hex colors.
 * @param {string} line
 */
function stripComment(line) {
  let inSingle = false;
  let inDouble = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === "'" && !inDouble) inSingle = !inSingle;
    else if (ch === '"' && !inSingle) inDouble = !inDouble;
    else if (ch === "#" && !inSingle && !inDouble) {
      const prev = i === 0 ? " " : line[i - 1];
      if (prev === " " || prev === "\t") return line.slice(0, i);
    }
  }
  return line;
}

/* -------------------------------------------------------------------------- */
/* Block parsing                                                              */
/* -------------------------------------------------------------------------- */

/**
 * Parse a block starting at `index` whose items share `indent`.
 * Returns [value, nextIndex].
 * @param {{indent:number,content:string,line:number}[]} lines
 * @param {number} index
 * @param {number} indent
 * @returns {[any, number]}
 */
function parseBlock(lines, index, indent) {
  const first = lines[index];
  if (first.content.startsWith("- ") || first.content === "-") {
    return parseSequence(lines, index, indent);
  }
  return parseMapping(lines, index, indent);
}

/**
 * @returns {[Record<string, any>, number]}
 */
function parseMapping(lines, index, indent) {
  const obj = {};
  let i = index;

  while (i < lines.length) {
    const ln = lines[i];
    if (ln.indent < indent) break;             // dedent: mapping ended
    if (ln.indent > indent) {
      throw new Error(`YAML: unexpected indentation (line ${ln.line})`);
    }
    if (ln.content.startsWith("- ")) break;     // a sibling sequence, not ours

    const colon = findColon(ln.content);
    if (colon === -1) {
      throw new Error(`YAML: expected "key: value" (line ${ln.line})`);
    }

    const key = unquote(ln.content.slice(0, colon).trim());
    const rest = ln.content.slice(colon + 1).trim();

    if (rest === "") {
      // Nested block belongs to this key; find its indentation.
      const childIdx = i + 1;
      if (childIdx < lines.length && lines[childIdx].indent > indent) {
        const [child, next] = parseBlock(
          lines,
          childIdx,
          lines[childIdx].indent,
        );
        obj[key] = child;
        i = next;
      } else {
        obj[key] = null; // key with no value and no children
        i = childIdx;
      }
    } else {
      obj[key] = parseScalarOrFlow(rest, ln.line);
      i++;
    }
  }
  return [obj, i];
}

/**
 * @returns {[any[], number]}
 */
function parseSequence(lines, index, indent) {
  const arr = [];
  let i = index;

  while (i < lines.length) {
    const ln = lines[i];
    if (ln.indent < indent) break;
    if (ln.indent > indent) {
      throw new Error(`YAML: unexpected indentation in list (line ${ln.line})`);
    }
    if (!ln.content.startsWith("- ") && ln.content !== "-") break;

    const itemBody = ln.content === "-" ? "" : ln.content.slice(2).trim();

    if (itemBody === "") {
      // Item content is on the following, more-indented lines.
      const childIdx = i + 1;
      if (childIdx < lines.length && lines[childIdx].indent > indent) {
        const [child, next] = parseBlock(
          lines,
          childIdx,
          lines[childIdx].indent,
        );
        arr.push(child);
        i = next;
      } else {
        arr.push(null);
        i = childIdx;
      }
    } else if (isFlow(itemBody) || findColon(itemBody) === -1) {
      // A scalar or an inline flow mapping item: "- foo" / "- { a: 1 }"
      arr.push(parseScalarOrFlow(itemBody, ln.line));
      i++;
    } else {
      // "- key: value" begins a mapping; subsequent keys align under `key`.
      // The mapping indent is the column where `key` starts (indent + 2).
      const mapIndent = indent + 2;
      const synthetic = [
        { indent: mapIndent, content: itemBody, line: ln.line },
      ];
      // Append following lines that belong to this mapping (deeper indent).
      let j = i + 1;
      while (j < lines.length && lines[j].indent >= mapIndent) {
        if (
          lines[j].content.startsWith("- ") &&
          lines[j].indent === mapIndent
        ) {
          break;
        }
        synthetic.push(lines[j]);
        j++;
      }
      const [child] = parseMapping(synthetic, 0, mapIndent);
      arr.push(child);
      i = j;
    }
  }
  return [arr, i];
}

/* -------------------------------------------------------------------------- */
/* Scalars and inline flow mappings                                          */
/* -------------------------------------------------------------------------- */

function isFlow(s) {
  return s.startsWith("{") && s.endsWith("}");
}

function parseScalarOrFlow(s, line) {
  if (isFlow(s)) return parseFlowMapping(s, line);
  return parseScalar(s);
}

/**
 * Parse "{ key: value, key2: value2 }" into an object.
 */
function parseFlowMapping(s, line) {
  const inner = s.slice(1, -1).trim();
  const obj = {};
  if (inner === "") return obj;

  for (const pair of splitTopLevel(inner, ",")) {
    const colon = findColon(pair);
    if (colon === -1) {
      throw new Error(`YAML: expected "key: value" in flow map (line ${line})`);
    }
    const key = unquote(pair.slice(0, colon).trim());
    const val = parseScalar(pair.slice(colon + 1).trim());
    obj[key] = val;
  }
  return obj;
}

/** Split on a separator that is not inside quotes or braces. */
function splitTopLevel(s, sep) {
  const parts = [];
  let depth = 0;
  let inS = false;
  let inD = false;
  let buf = "";
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === "'" && !inD) inS = !inS;
    else if (ch === '"' && !inS) inD = !inD;
    else if (!inS && !inD && ch === "{") depth++;
    else if (!inS && !inD && ch === "}") depth--;
    if (ch === sep && depth === 0 && !inS && !inD) {
      parts.push(buf);
      buf = "";
      continue;
    }
    buf += ch;
  }
  if (buf.trim() !== "") parts.push(buf);
  return parts;
}

/** Index of the first ': ' (or trailing ':') outside quotes. */
function findColon(s) {
  let inS = false;
  let inD = false;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === "'" && !inD) inS = !inS;
    else if (ch === '"' && !inS) inD = !inD;
    else if (ch === ":" && !inS && !inD) {
      const next = i + 1 < s.length ? s[i + 1] : " ";
      if (next === " " || next === "") return i;
      if (i === s.length - 1) return i;
    }
  }
  return -1;
}

/** Convert a scalar token into a JS value. */
function parseScalar(token) {
  const t = token.trim();
  if (t === "" || t === "~" || t === "null") return null;
  if (t === "true") return true;
  if (t === "false") return false;

  if (
    (t.startsWith('"') && t.endsWith('"')) ||
    (t.startsWith("'") && t.endsWith("'"))
  ) {
    return unquote(t);
  }

  // Numbers: integer or float (no leading-zero hex/octal handling needed).
  if (/^[+-]?\d+$/.test(t)) return parseInt(t, 10);
  if (/^[+-]?(\d+\.\d*|\.\d+|\d+)([eE][+-]?\d+)?$/.test(t)) {
    return parseFloat(t);
  }

  return t; // bare string
}

function unquote(s) {
  const t = s.trim();
  if (t.startsWith('"') && t.endsWith('"') && t.length >= 2) {
    return t.slice(1, -1).replace(/\\"/g, '"').replace(/\\\\/g, "\\");
  }
  if (t.startsWith("'") && t.endsWith("'") && t.length >= 2) {
    return t.slice(1, -1).replace(/''/g, "'");
  }
  return t;
}
