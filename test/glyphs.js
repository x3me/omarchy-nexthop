// Every glyph the plugin draws is the one its comment names.
//
// Nerd Font icons are private-use codepoints: nothing in the source says
// what picture one is except the comment beside it, and nothing checked that
// comment. #13 shipped "nf-md-speedometer_medium" and "_slow" at U+F0FBE and
// U+F0FBF, which are `format_text_rotation_up` and `_vertical` — an "A" with
// an arrow on the bar — and the test written for them pinned the codepoints
// the code already had, so it agreed with the mistake. This reads the glyph
// names out of the installed Nerd Font's own `post` table and holds each
// commented glyph to them.
//
// Skipped where there is no Nerd Font to ask (CI has none), so this is a
// check for the machine the plugin is developed on. A port of 0.2.74's
// test_glyphs.py.

const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");

const REPO = path.join(__dirname, "..");

/** {codepoint: glyph name} from a TrueType font's cmap (format 12) and
 *  post (format 2) tables — the names Nerd Fonts patches in. */
function glyphNames(file) {
  const d = fs.readFileSync(file);
  const tables = {};
  for (let i = 0; i < d.readUInt16BE(4); i++) {
    const o = 12 + 16 * i;
    tables[d.toString("latin1", o, o + 4)] = { off: d.readUInt32BE(o + 8), len: d.readUInt32BE(o + 12) };
  }
  if (!tables.cmap || !tables.post) return {};
  const cmap = {};
  let off = tables.cmap.off;
  for (let i = 0; i < d.readUInt16BE(off + 2); i++) {
    const sub = off + d.readUInt32BE(off + 8 + 8 * i);
    if (d.readUInt16BE(sub) !== 12) continue;
    for (let g = 0; g < d.readUInt32BE(sub + 12); g++) {
      const b = sub + 16 + 12 * g;
      const s = d.readUInt32BE(b), e = d.readUInt32BE(b + 4), gid = d.readUInt32BE(b + 8);
      for (let c = s; c <= e; c++) cmap[c] = gid + (c - s);
    }
  }
  off = tables.post.off;
  if (d.readUInt32BE(off) !== 0x00020000) return {};
  const count = d.readUInt16BE(off + 32);
  const index = [];
  for (let i = 0; i < count; i++) index.push(d.readUInt16BE(off + 34 + 2 * i));
  const names = [];
  let pos = off + 34 + 2 * count;
  while (pos < off + tables.post.len) {
    const size = d[pos];
    names.push(d.toString("latin1", pos + 1, pos + 1 + size));
    pos += 1 + size;
  }
  const out = {};
  for (const [c, g] of Object.entries(cmap)) {
    if (g < count && index[g] >= 258 && index[g] - 258 < names.length)
      out[Number(c)] = names[index[g] - 258];
  }
  return out;
}

const PUA = /[\u{F0000}-\u{FFFFD}]/gu;
const COMMENT = /\/\/\s*nf-([a-z]+-[a-z0-9_]+)/;

function commentedGlyphs() {
  const out = [];
  for (const f of fs.readdirSync(REPO).sort()) {
    if (!f.endsWith(".qml") && !f.endsWith(".js")) continue;
    const lines = fs.readFileSync(path.join(REPO, f), "utf8").split("\n");
    lines.forEach((line, n) => {
      const chars = line.match(PUA) || [];
      const claim = COMMENT.exec(line);
      if (chars.length === 1 && claim) out.push([f, n + 1, chars[0].codePointAt(0), claim[1]]);
    });
  }
  return out;
}

const fc = spawnSync("fc-match", ["-f", "%{file}", "monospace:charset=f04c5"], { encoding: "utf8" });
if (fc.error || !fc.stdout) {
  console.log("glyphs skipped (no fc-match)");
  process.exit(0);
}
const names = glyphNames(fc.stdout.trim());
if (names[0xF04C5] !== "md-speedometer") {
  console.log("glyphs skipped (no Nerd Font with glyph names installed)");
  process.exit(0);
}
const found = commentedGlyphs();
if (found.length <= 5) {
  console.error("the scan found " + found.length + " commented glyphs; it is not testing anything");
  process.exit(1);
}
const wrong = found.filter(([, , c, claim]) => names[c] !== claim)
  .map(([f, n, c, claim]) => `${f}:${n} U+${c.toString(16).toUpperCase()} says nf-${claim}, the font has ${names[c]}`);
if (wrong.length) {
  for (const w of wrong) console.error(w);
  process.exit(1);
}
console.log(`glyphs ok — ${found.length} commented glyphs, each the icon its comment names`);
