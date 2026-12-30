// Where the plugin's QML and JavaScript are: the one folder both of the
// manifest's entry points name (ui031/ in 0.3.1, ui032/ in 0.3.2, ui033/ since 0.3.3). The shell reuses a
// component it has compiled at the same URL, so a release that changes the
// UI moves it to a fresh folder; every test reads its sources from here,
// so the tests move with it and none of them can pass by scanning a folder
// that is empty or no longer the one that runs.

const fs = require("fs");
const path = require("path");

const REPO = path.join(__dirname, "..");
const manifest = JSON.parse(fs.readFileSync(path.join(REPO, "manifest.json"), "utf8"));
const eps = manifest.entryPoints || {};
const dirs = ["barWidget", "service"].map((k) => path.posix.dirname(String(eps[k] || "")));
if (dirs[0] !== dirs[1])
  throw new Error(`ui: the entry points are in two folders (${dirs.join(", ")})`);
const REL = dirs[0];
const UI = path.join(REPO, REL);

// Every .qml and .js file of the running plugin, by its name in the folder.
const files = fs.readdirSync(UI).filter((f) => /\.(qml|js)$/.test(f)).sort();
for (const f of ["BarWidget.qml", "Service.qml", "Panel.qml", "Session.qml", "agent.js", "sessionlogic.js"])
  if (!files.includes(f)) throw new Error(`ui: ${REL}/${f} is missing`);
// None left behind at the root, where an older release had them: a copy
// there would be read by nobody and could be mistaken for the code.
if (REL !== ".") {
  const stray = fs.readdirSync(REPO).filter((f) => /\.(qml|js)$/.test(f));
  if (stray.length) throw new Error(`ui: ${stray.join(", ")} at the root, outside ${REL}/`);
}

const uiPath = (f) => path.join(UI, f);
const read = (f) => fs.readFileSync(uiPath(f), "utf8");

// Fresh against what users have: the UI's folder is either the published
// one with every file unchanged, or one no published release ever had. The
// last published tree is `origin/main` (what `omarchy plugin update`
// fetches), never the previous development commit. `pub`: { rel (its UI
// folder), file(name) → its text there or null, names() → its .qml/.js
// files, ever(rel) → whether any published release had that folder }.
// Returns the problems, [] when fresh.
function freshness(cur, pub) {
  const out = [];
  if (cur.rel === pub.rel) {
    const changed = [];
    for (const f of cur.names) if (pub.file(f) !== cur.text(f)) changed.push(f);
    for (const f of pub.names()) if (!cur.names.includes(f)) changed.push(f + " (removed)");
    if (changed.length)
      out.push(`ui: ${changed.join(", ")} changed in ${cur.rel}/ since the published tree: a release that `
        + "changes the UI moves it to a fresh folder (ui0NN/, both entry points, UI_RELEASE), or "
        + "`omarchy plugin update` leaves the shell running the old code");
  } else if (pub.ever(cur.rel)) {
    out.push(`ui: ${cur.rel}/ was a published release's UI folder: a shell that ran it keeps its code; take a new one`);
  }
  return out;
}

// The published tree through git, or null where there is none to compare
// with (a shallow clone, a tree with no origin).
function publishedTree(repo) {
  const { spawnSync } = require("child_process");
  const git = (args) => spawnSync("git", ["-C", repo].concat(args), { encoding: "utf8" });
  if (git(["rev-parse", "--verify", "-q", "origin/main^{commit}"]).status !== 0) return null;
  let rel = ".";
  try {
    rel = path.posix.dirname(JSON.parse(git(["show", "origin/main:manifest.json"]).stdout).entryPoints.barWidget);
  } catch (e) { return null; }
  const at = (f) => (rel === "." ? f : rel + "/" + f);
  return {
    rel,
    file: (f) => { const r = git(["show", "origin/main:" + at(f)]); return r.status === 0 ? r.stdout : null; },
    names: () => {
      const r = git(["ls-tree", "--name-only", rel === "." ? "origin/main" : "origin/main:" + rel]);
      return r.status === 0 ? r.stdout.split("\n").filter((x) => /\.(qml|js)$/.test(x)) : [];
    },
    ever: (r) => r !== "." && git(["log", "-1", "--format=%H", "origin/main", "--", r]).stdout.trim() !== "",
  };
}

module.exports = { REPO, UI, REL, files, uiPath, read, freshness, publishedTree };
