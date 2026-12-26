// Every field the plugin reads is one HopSense's local read interface has.
//
// The agent's documents are local-v1 (spec/local-v1.md in x3me/hopsense),
// and fields.txt beside the fixtures lists every key path the agent's own
// tests hold it to. Within version 1 keys are only added, so a name read
// here and absent there is a typo or a field of Nexthop's old engine that
// survived the move, and either one reads as a dash forever without an
// error anywhere. This is the successor of the old LiveJsonContract test,
// which held the QML to the Python daemon's live.json the same way.
//
// Three checks over every .qml and .js file of the plugin:
//   1. each `live.<chain>` read is a path of `live` in fields.txt;
//   2. each `.<name>` with a unit suffix (_ms, _pct, _mbps, ...) is a key
//      somewhere in the contract;
//   3. none of the old engine's field names is read at all.

const fs = require("fs");
const path = require("path");

const REPO = path.join(__dirname, "..");
const fields = fs.readFileSync(path.join(__dirname, "fixtures", "local-v1", "fields.txt"), "utf8")
  .split("\n").map((l) => l.trim()).filter((l) => l && !l.startsWith("#"));
const paths = new Set(fields.map((f) => f.replace(/\[\]/g, "")));
const leaves = new Set();
for (const f of fields) for (const part of f.replace(/\[\]/g, "").split(".")) leaves.add(part);

function stripComments(text) {
  // Line comments and block comments; strings stay, since field names in
  // strings ("down_bytes_per_s" handed to a chart) are reads too.
  return text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'\\])\/\/.*$/gm, "$1");
}

const files = fs.readdirSync(REPO)
  .filter((f) => f.endsWith(".qml") || f.endsWith(".js"))
  .map((f) => ({ name: f, text: stripComments(fs.readFileSync(path.join(REPO, f), "utf8")) }));

const JS_MEMBERS = new Set(["length", "filter", "map", "toFixed", "indexOf", "slice",
                            "reverse", "concat", "join", "push", "split", "replace"]);
const problems = [];

// 1. live.<chain>
let liveReads = 0;
for (const f of files) {
  for (const m of f.text.matchAll(/\blive\.([a-z_][a-z_0-9]*(?:\.[a-z_][a-z_0-9]*)*)/g)) {
    const chain = m[1].split(".");
    while (chain.length && JS_MEMBERS.has(chain[chain.length - 1])) chain.pop();
    if (!chain.length) continue;
    liveReads++;
    const p = "live." + chain.join(".");
    if (!paths.has(p)) problems.push(`${f.name}: reads ${p}, which local-v1 does not have`);
  }
}

// 2. unit-suffixed names
const UNIT = /^[a-z_0-9]+_(ms|pct|mbps|dbm|mhz|bytes|bytes_per_s|packets_per_s|ts|min|samples|bytes_per_s)$/;
let unitReads = 0;
for (const f of files) {
  for (const m of f.text.matchAll(/[.\["']([a-z_][a-z_0-9]*)/g)) {
    const name = m[1];
    if (!UNIT.test(name)) continue;
    unitReads++;
    if (!leaves.has(name)) problems.push(`${f.name}: reads .${name}, which no local-v1 document has`);
  }
}

// 3. the old engine's names
const OLD = ["rx_bps", "tx_bps", "rx_total", "tx_total", "speed_ctx", "reliability_ctx",
             "wan_ip", "down_since", "peak_running", "content_running", "end_unknown",
             "total_loss", "daemon_version", "pid_start", "tx_mbps", "rx_mbps", "bssid",
             "metered", "lookups", "scores", "loaded_p50", "idle_p50", "queue_p50",
             "rtt_p50", "floor_p50"];
for (const f of files) {
  for (const old of OLD) {
    const re = new RegExp("\\.(" + old + ")\\b(?!_)");
    const hit = re.exec(f.text);
    if (hit) problems.push(`${f.name}: reads .${old}, a field of the old engine`);
  }
}

if (liveReads < 40 || unitReads < 60) {
  console.error(`the scan found only ${liveReads} live reads and ${unitReads} unit reads; it is not testing anything`);
  process.exit(1);
}
if (problems.length) {
  for (const p of [...new Set(problems)]) console.error(p);
  process.exit(1);
}
console.log(`contract ok — ${liveReads} live reads, ${unitReads} unit-named reads, all in local-v1`);
