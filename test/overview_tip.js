// Run OverviewTab.qml's speedTip() — the Speed pillar's hover text — in node,
// on local-v1's `speed` and `settings` blocks. Times are printed on this
// computer's clock, so the harness runs itself under TZ=UTC.

if (process.env.TZ !== "UTC") {
  const r = require("child_process").spawnSync(process.execPath, [__filename],
    { stdio: "inherit", env: Object.assign({}, process.env, { TZ: "UTC" }) });
  process.exit(r.status === null ? 1 : r.status);
}

const fs = require("fs");
const path = require("path");
const src = require("./ui").read("OverviewTab.qml");

function extract(name, text = src) {
  const start = text.indexOf("function " + name + "(");
  if (start < 0) throw new Error("missing function " + name);
  const open = text.indexOf("{", start);
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    if (text[i] === "{") depth++;
    if (text[i] === "}" && --depth === 0) return text.slice(start, i + 1);
  }
  throw new Error("unterminated function " + name);
}

const tip = new Function(extract("speedTip") + "\nreturn speedTip;")();

function equal(actual, expected, label) {
  if (actual !== expected)
    throw new Error(label + ":\n  got  " + JSON.stringify(actual)
                    + "\n  want " + JSON.stringify(expected));
}

const live = JSON.parse(fs.readFileSync(
  path.join(__dirname, "fixtures", "local-v1", "live.json"), "utf8"));
const T1551 = Date.UTC(2026, 8, 17, 15, 51, 29) / 1000;
const speed = Object.assign({}, live.speed, { score_at: T1551 });
const none = Object.assign({}, live.settings, { plan_down_mbps: null });

equal(tip(null, null, false), "", "no speed block");

equal(tip(speed, none, false),
      "Speed from the last 3 checks here, the newest at 15:51.\n"
      + "Latest check: 290 Mbps down, 48 up.\n"
      + "Usually 300 Mbps on this line.",
      "scored: from how many checks, the latest and the line's normal");

equal(tip(speed, live.settings, false),
      "Speed from the last 3 checks here, the newest at 15:51.\n"
      + "Latest check: 290 Mbps down, 48 up.\n"
      + "Usually 300 Mbps on this line.\n"
      + "97 % of your plan's 300 Mbps.",
      "the fixture's plan, shown beside the figure and never scored");

equal(tip(Object.assign({}, speed, { samples: 1 }), none, false),
      "Speed from one check here, at 15:51.\n"
      + "Latest check: 290 Mbps down, 48 up.\n"
      + "Usually 300 Mbps on this line.",
      "one check");

equal(tip(Object.assign({}, speed, { scored: false, score: null }), none, false),
      "Not counted in the score: no check here in the last 3 h\n"
      + "on this Wi-Fi band.\n"
      + "Latest check: 290 Mbps down, 48 up.\n"
      + "Usually 300 Mbps on this line.",
      "left out of the index");

equal(tip(Object.assign({}, speed, { last_down_mbps: null, last_failure: "down:http-429" }),
          none, false),
      "The last speed check got no figure (down:http-429).", "a failed check");
equal(tip(Object.assign({}, speed, { last_down_mbps: null, last_failure: null, score: null }), none, false),
      "No speed check on this network yet.", "none yet");
// Scored, with no latest rate (the engine started again since its last
// check): never "no speed check yet".
equal(/^From recent checks/.test(tip(Object.assign({}, speed, { last_down_mbps: null, last_failure: null, score: 91, samples: 3 }), none, false)),
      true, "scored with no latest rate: from recent checks");

equal(tip(speed, none, true),
      "Speed checks are paused on this phone's hotspot,\n"
      + "which is sharing its mobile data. Settings turns this off.", "hotspot");

console.log("speed tip ok");
