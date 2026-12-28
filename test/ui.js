// Where the plugin's QML and JavaScript are: the one folder both of the
// manifest's entry points name (ui031/ since 0.3.1). The shell reuses a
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

module.exports = { REPO, UI, REL, files, uiPath, read };
