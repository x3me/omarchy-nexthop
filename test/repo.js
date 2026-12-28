// What the repository must hold to stay listable, checked mechanically.
//
// - The manifest: its widget's `defaults` are exactly its `schema` keys,
//   each schema entry's own default, so a setting cannot be documented and
//   unset or set and undocumented.
// - The marketplace's Automated Security Baseline: no download piped into a
//   shell, no unpinned Rust install from a git URL or other remote git
//   execution, no wildcard passwordless privilege rule, and no PID file in
//   the shared temporary folder for privileged control. This plugin goes
//   further: nothing piped into a shell anywhere, no privilege escalation,
//   no temporary-folder path and no Rust installer at all, not even as text
//   (the marketplace's own scanner reads comments too). The one download is
//   bin/install-engine's, an engine pinned by its SHA-256 and checked
//   before it is used (test/install_engine.js); the download tool's name appears
//   nowhere else but the words that describe it, and no script or QML file
//   other than that one names it.
// - No compiled artefact and no Python: the plugin is QML, plain JS and
//   POSIX sh scripts a reviewer reads whole.

const fs = require("fs");
const path = require("path");

const REPO = path.join(__dirname, "..");
const problems = [];

// ---- the manifest ----------------------------------------------------------
const m = JSON.parse(fs.readFileSync(path.join(REPO, "manifest.json"), "utf8"));
const bw = m.barWidget;
const schemaKeys = bw.schema.map((e) => e.key);
const defaultKeys = Object.keys(bw.defaults);
if (JSON.stringify(schemaKeys.slice().sort()) !== JSON.stringify(defaultKeys.slice().sort()))
  problems.push(`manifest: defaults ${defaultKeys} are not the schema's keys ${schemaKeys}`);
for (const e of bw.schema) {
  if (JSON.stringify(bw.defaults[e.key]) !== JSON.stringify(e.defaultValue))
    problems.push(`manifest: ${e.key}'s default differs from its schema entry`);
  if (/^[A-Z]/.test(e.key))
    problems.push(`manifest: ${e.key} starts with a capital, which kills a QML plugin`);
}
if (!/^\d+\.\d+\.\d+$/.test(m.version)) problems.push(`manifest: version ${m.version}`);
for (const k of ["barWidget", "service"]) {
  const ep = m.entryPoints[k];
  if (!ep || !fs.existsSync(path.join(REPO, ep))) problems.push(`manifest: no entry point for ${k}`);
}

// ---- the tree ----------------------------------------------------------------
// What is published: the tracked files where this is a checkout (a working
// folder may hold ignored leftovers, such as 0.2's nexthopd/__pycache__
// after an update, which no one ships), else every file under the folder.
function walk(dir, out) {
  for (const f of fs.readdirSync(dir)) {
    if (f === ".git" || f === "notes" || f === "node_modules") continue;
    const p = path.join(dir, f);
    const st = fs.lstatSync(p);
    if (st.isSymbolicLink()) problems.push(`tree: ${path.relative(REPO, p)} is a symlink`);
    else if (st.isDirectory()) walk(p, out);
    else out.push(p);
  }
  return out;
}
function trackedFiles() {
  const r = require("child_process").spawnSync("git", ["-C", REPO, "ls-files", "-s", "-z"],
                                               { encoding: "utf8" });
  if (r.status !== 0 || !r.stdout) return null;
  const out = [];
  for (const entry of r.stdout.split("\0").filter(Boolean)) {
    const [meta, rel] = entry.split("\t");
    if (meta.startsWith("120000")) problems.push(`tree: ${rel} is a symlink`);
    else if (fs.existsSync(path.join(REPO, rel))) out.push(path.join(REPO, rel));
  }
  return out;
}
const files = trackedFiles() || walk(REPO, []);
const tracked = files.filter((p) => {
  const rel = path.relative(REPO, p);
  // The design sketches are not part of the plugin that runs.
  return !rel.startsWith("design/") && rel !== "CLAUDE.local.md";
});

const TEXT = /\.(qml|js|json|md|yml|yaml|txt|csv)$|\.sh$/;
// This file names the patterns it looks for, and is the one place allowed
// to; they are built from parts so that a plain grep of the tree for any of
// them finds nothing at all, this file included.
const SELF = path.relative(REPO, __filename);
const W = (...parts) => parts.join("");
// The marketplace's own pre-check, as its compat-check.js writes it.
const MARKETPLACE_PIPE = new RegExp("\\b(?:" + W("cu", "rl") + "|" + W("wg", "et") + ")\\b[^\\n|]*\\|\\s*(?:"
  + W("su", "do") + "\\s+)?(?:ba|z|da)?" + W("s", "h") + "\\b", "i");
// The one file that downloads, and the files whose words describe or test
// it; the download tool's name anywhere else is a finding.
const DOWNLOADER = "bin/install-engine";
const TOOL_NAMED = new Set([DOWNLOADER, "README.md", require("./ui").REL + "/agent.js", "test/install_engine.js"]);
const TOOL = new RegExp("\\b" + W("cu", "rl") + "\\b");
const BASELINE = [
  [MARKETPLACE_PIPE, "the marketplace's download-to-shell pattern"],
  [new RegExp("\\b" + W("wg", "et") + "\\b"), "a download tool"],
  [new RegExp("\\|\\s*(" + W("su", "do") + "\\s+)?(ba|z|da)?" + W("s", "h") + "\\b"), "a pipe into a shell"],
  [new RegExp("\\b" + W("su", "do") + "\\b"), "privilege escalation"],
  [new RegExp("\\b" + W("NOPASS", "WD") + "\\b"), "a passwordless privilege rule"],
  [new RegExp("\\b" + W("car", "go") + "\\s+" + W("ins", "tall") + "\\b"), "a Rust installer"],
  [new RegExp("/" + W("t", "mp") + "/"), "a temporary-folder path"],
  [new RegExp("/[\\w.-]+\\." + W("p", "id") + "\\b"), "a PID file"],
];
let scanned = 0;
for (const p of tracked) {
  const rel = path.relative(REPO, p);
  if (rel.startsWith("bin/") || TEXT.test(p)) {
    if (rel === SELF) continue;
    const text = fs.readFileSync(p, "utf8");
    scanned++;
    const rules = TOOL_NAMED.has(rel) ? BASELINE : BASELINE.concat([[TOOL, "a download tool"]]);
    for (const [re, what] of rules) {
      const hit = re.exec(text);
      if (hit) {
        const line = text.slice(0, hit.index).split("\n").length;
        problems.push(`${rel}:${line}: ${what} (${hit[0].trim()})`);
      }
    }
  }
  if (/\.(py|pyc|so|o|a|bin|exe|elf)$/.test(p) || /__pycache__/.test(p))
    problems.push(`tree: ${rel} is Python or a compiled artefact`);
}
// Every script is plain POSIX sh a reviewer can read whole.
for (const f of fs.readdirSync(path.join(REPO, "bin"))) {
  const head = fs.readFileSync(path.join(REPO, "bin", f), "utf8").split("\n")[0];
  if (head !== "#!/bin/sh") problems.push(`bin/${f}: not a /bin/sh script (${head})`);
}

// The UI's folder is named for the release its code is from (agent.js's
// UI_RELEASE, which the shell's log names), never newer than the plugin, and
// every one of its .qml and .js files is among the files scanned above.
{
  const UI = require("./ui");
  const rel = (/var UI_RELEASE = "(\d+\.\d+\.\d+)";/.exec(UI.read("agent.js")) || [])[1] || "";
  if (UI.REL !== "ui" + rel.replace(/\./g, ""))
    problems.push(`ui: the folder ${UI.REL} is not named for UI_RELEASE ${rel || "(none)"}`);
  const num = (v) => v.split(".").map(Number).reduce((a, x) => a * 1000 + x, 0);
  if (rel && num(rel) > num(m.version)) problems.push(`ui: UI_RELEASE ${rel} is newer than the manifest's ${m.version}`);
  const seen = new Set(tracked.map((p) => path.relative(REPO, p)));
  for (const f of UI.files)
    if (!seen.has(UI.REL + "/" + f)) problems.push(`ui: ${UI.REL}/${f} is not among the files published and scanned`);
}

// And fresh against the published tree (test/ui.js freshness): a UI file
// changed under the folder users already have would load as the old code.
let freshNote = "";
{
  const UI = require("./ui");
  const pub = UI.publishedTree(REPO);
  if (!pub) freshNote = "; UI freshness not compared (no origin/main here)";
  else {
    for (const p of UI.freshness({ rel: UI.REL, names: UI.files, text: UI.read }, pub)) problems.push(p);
    freshNote = `; UI ${UI.REL}/ fresh against origin/main (${pub.rel === "." ? "the root" : pub.rel + "/"})`;
  }
}

if (scanned < 20) {
  console.error(`only ${scanned} files scanned; the walk is broken`);
  process.exit(1);
}
if (problems.length) {
  for (const p of problems) console.error(p);
  process.exit(1);
}
console.log(`repository ok — manifest consistent, ${scanned} files clear of the security baseline's patterns${freshNote}`);
