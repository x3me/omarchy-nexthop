// The rule that keeps an update from leaving the old UI running: the UI's
// folder is either the published one, unchanged file for file, or one no
// published release ever had (test/ui.js freshness). The shell reuses a
// component it has compiled at the same URL, so a changed file under a
// published name loads as the old code until the shell restarts. Driven
// here with published trees made up for each case; test/repo.js applies it
// to the real one, origin/main.

const { freshness } = require("./ui");

let checks = 0;
const problems = [];
function check(ok, what, got) {
  checks++;
  if (!ok) problems.push(what + (got !== undefined ? ` (${JSON.stringify(got)})` : ""));
}

const tree = (rel, files, everHad) => ({
  rel,
  file: (f) => (Object.prototype.hasOwnProperty.call(files, f) ? files[f] : null),
  names: () => Object.keys(files),
  ever: (r) => (everHad || []).includes(r),
});
const cur = (rel, files) => ({ rel, names: Object.keys(files), text: (f) => files[f] });
const ui = { "Panel.qml": "panel 1", "agent.js": "agent 1" };

check(freshness(cur("ui031", ui), tree("ui031", ui, ["ui031"])).length === 0,
  "the published folder, every file unchanged: fresh (a scripts-only release)");
check(freshness(cur("ui031", Object.assign({}, ui, { "agent.js": "agent 2" })), tree("ui031", ui, ["ui031"])).length === 1,
  "a file changed under the published folder: not fresh");
check(/agent\.js/.test(freshness(cur("ui031", Object.assign({}, ui, { "agent.js": "agent 2" })), tree("ui031", ui, ["ui031"]))[0] || ""),
  "and it names the file");
check(freshness(cur("ui031", Object.assign({}, ui, { "New.qml": "new" })), tree("ui031", ui, ["ui031"])).length === 1,
  "a file added under the published folder: not fresh");
check(freshness(cur("ui031", { "Panel.qml": "panel 1" }), tree("ui031", ui, ["ui031"])).length === 1,
  "a file removed from the published folder: not fresh");
check(freshness(cur("ui032", Object.assign({}, ui, { "agent.js": "agent 2" })), tree("ui031", ui, ["ui031"])).length === 0,
  "a changed UI in a folder never published: fresh");
check(freshness(cur("ui031", ui), tree(".", { "Panel.qml": "old" }, [])).length === 0,
  "0.3.0's UI at the root, the new one in ui031/: fresh");
check(freshness(cur("ui031", ui), tree("ui032", { "Panel.qml": "x" }, ["ui031", "ui032"])).length === 1,
  "a folder an earlier release published, taken again: not fresh");

if (problems.length) {
  for (const p of problems) console.error("FAIL " + p);
  process.exit(1);
}
console.log(`ui freshness ok — ${checks} checks: the published folder unchanged, or a folder never published`);
