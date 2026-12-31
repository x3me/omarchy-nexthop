// bin/install-engine: one pinned engine, checked before it is used, made
// current by one rename, the version before kept; run only on a press.
//
// The script runs for real, in sh, with the real sha256sum, mktemp, ln and
// mv, on a PATH that holds nothing else: curl, uname, df and id are
// stand-ins first on it, so nothing here reaches the network, and nothing
// installed on the machine running the test is found. Each run gets a
// fresh home. The engines served are made here (a script that says its
// version, as the engine's --version does); a copy of the script pinned to
// their digests stands in for the real pin on the paths that need a match,
// and the real script must refuse every one.
//
// Also held here: the pin is written as constants no environment can move,
// and is a real one before this ships (set NEXTHOP_ALLOW_UNPINNED=1 to run
// the rest while it is still the placeholder); the order (checked, then
// started to say its version, then put in place); one download, by digest,
// HTTPS only; bin/agent runs what this made current, and one source a
// call; the exit table the panel reads (agent.js) equals the script's;
// only a press runs it.

const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawnSync, spawn } = require("child_process");

const REPO = path.join(__dirname, "..");
const SCRIPT = path.join(REPO, "bin", "install-engine");
const AGENT = path.join(REPO, "bin", "agent");
const SOURCE = fs.readFileSync(SCRIPT, "utf8");
const ASSETS = "https://hopsense.net/updates/assets/";

let failures = 0;
let checks = 0;
function check(ok, label, detail) {
  checks++;
  if (!ok) {
    failures++;
    console.error("FAIL " + label + (detail ? "\n  " + detail : ""));
  }
}

function which(tool) {
  const r = spawnSync("sh", ["-c", 'command -v "$1"', "sh", tool], { encoding: "utf8" });
  const p = (r.stdout || "").trim();
  return p.startsWith("/") ? p : "";
}

// ---- the pin ------------------------------------------------------------------------
const pinLine = (name) => {
  const m = SOURCE.match(new RegExp("^readonly " + name + "=([^\\s#]*)$", "m"));
  return m ? m[1] : null;
};
const PIN = { version: pinLine("VERSION"), x86_64: pinLine("SHA256_X86_64"), aarch64: pinLine("SHA256_AARCH64") };
const real = (d) => /^[0-9a-f]{64}$/.test(d || "");
const placeholder = (d) => /^UNPINNED-/.test(d || "");
check(/^\d+\.\d+\.\d+$/.test(PIN.version || ""), "pin: a version", PIN.version);
for (const a of ["x86_64", "aarch64"])
  check(real(PIN[a]) || placeholder(PIN[a]), `pin: ${a} is a digest or the marked placeholder`, PIN[a]);
// The gate: an unpinned plugin must not ship. Red until the engine's
// release digests are written in; NEXTHOP_ALLOW_UNPINNED=1 runs the rest.
const shipsUnpinned = !(real(PIN.x86_64) && real(PIN.aarch64));
if (shipsUnpinned && process.env.NEXTHOP_ALLOW_UNPINNED !== "1") {
  check(false, "pin: bin/install-engine still carries the placeholder pin; write HopSense's "
    + "published digests for nexthop-engine " + PIN.version + " (both arches) before this ships");
}

// ---- the folders -----------------------------------------------------------------
const root = fs.mkdtempSync(path.join(os.tmpdir(), "nexthop-engine-install-"));
process.on("exit", () => fs.rmSync(root, { recursive: true, force: true }));

const NEEDED = ["sh", "cat", "cp", "mv", "rm", "mkdir", "chmod", "ls", "sha256sum", "mktemp",
  "env", "dirname", "basename", "head", "cut", "tr", "sed", "grep", "stat", "sleep", "find",
  "wc", "df", "id", "touch", "uname", "ln", "readlink", "timeout", "flock", "setsid"];
const REAL = {};
for (const t of NEEDED) {
  REAL[t] = which(t);
  if (!REAL[t]) { console.log(`install_engine skipped (no ${t} here)`); process.exit(0); }
}
function toolDir(name, without) {
  const d = path.join(root, name);
  fs.mkdirSync(d);
  for (const t of NEEDED) if (t !== without) fs.symlinkSync(REAL[t], path.join(d, t));
  return d;
}
const tools = toolDir("tools", null);
const toolsNoSha = toolDir("tools-no-sha", "sha256sum");
const toolsNoFlock = toolDir("tools-no-flock", "flock");

const stubs = path.join(root, "stubs");
fs.mkdirSync(stubs);
const stub = (name, body) =>
  fs.writeFileSync(path.join(stubs, name), "#!" + REAL.sh + "\n" + body, { mode: 0o755 });
stub("curl", `
for a in "$@"; do printf '%s\\n' "$a"; done > "$STUB_LOG/curl.args"
echo call >> "$STUB_LOG/curl.calls"
[ -n "\${CURL_COUNT:-}" ] && echo call >> "$CURL_COUNT"
out=""; prev=""
for a in "$@"; do [ "$prev" = "--output" ] && out=$a; prev=$a; done
[ -n "$out" ] && stat -c '%a %n' "$(dirname "$out")" > "$STUB_LOG/curl.dir"
case \${CURL_DO:-} in
  file:*) cp "\${CURL_DO#file:}" "$out" ;;
  gate:*) g=\${CURL_DO#gate:}; src=\${g#*:}; g=\${g%%:*}
          # Opened first, as curl opens its output at the first byte, and
          # written once the gate opens.
          exec 3>"$out" || exit 23
          n=0; while [ ! -e "$g" ] && [ $n -lt 600 ]; do sleep 0.1; n=$((n + 1)); done
          cat "$src" >&3 || exit 23 ;;
  exit:*) [ -n "$out" ] && printf 'partial' > "$out"; exit "\${CURL_DO#exit:}" ;;
esac
`);
// The network as `auto` asks it: ip's default routes and NetworkManager's
// connectivity, each set per run; unset, a home Wi-Fi.
stub("ip", `
case "$*" in
  "-4 route show default") [ -n "\${FAKE_ROUTE4-default via 192.168.1.1 dev wlan0 proto dhcp}" ] && printf '%s\\n' "\${FAKE_ROUTE4-default via 192.168.1.1 dev wlan0 proto dhcp}" ;;
  "-6 route show default") [ -n "\${FAKE_ROUTE6:-}" ] && printf '%s\\n' "$FAKE_ROUTE6" ;;
esac
exit 0
`);
stub("nmcli", `
echo "$*" > "$STUB_LOG/nmcli.args"
[ "\${FAKE_NM:-}" = hang ] && exec sleep 30
printf '%s\\n' "\${FAKE_NM:-full}"
`);
stub("uname", `
case "$1" in
  -m) printf '%s\\n' "\${FAKE_MACHINE:-x86_64}" ;;
  *) printf '%s\\n' "\${FAKE_SYSTEM:-Linux}" ;;
esac
`);
stub("df", `
if [ -n "\${FAKE_DF_KB:-}" ]; then
  printf 'Filesystem 1024-blocks Used Available Capacity Mounted on\\n'
  printf '/dev/fake 999999 1 %s 1%% /\\n' "$FAKE_DF_KB"
  exit 0
fi
exec ${REAL.df} "$@"
`);
stub("id", `
if [ "$1" = -u ] && [ -n "\${FAKE_UID:-}" ]; then printf '%s\\n' "$FAKE_UID"; exit 0; fi
exec ${REAL.id} "$@"
`);

// ---- engines to serve ------------------------------------------------------------------
// A stand-in engine: says its version as the engine's --version does, and
// leaves a mark if it is ever run for anything else.
function engine(name, says) {
  const file = path.join(root, "engine-" + name);
  fs.writeFileSync(file, "#!" + REAL.sh + "\n"
    + `case "$1" in --version) printf '%s\\n' "${says}"; exit 0 ;; ppid) echo "$PPID"; exit 0 ;;\n`
    + `  run) [ "\${2:-}" = ppid ] && { echo "$PPID"; exit 0; } ;; esac\n`
    + `echo "ran $*" >> "\${ENGINE_MARK:-/dev/null}"\n`, { mode: 0o644 });
  const sum = spawnSync(REAL.sha256sum, [file], { encoding: "utf8" }).stdout.split(" ")[0];
  return { file, sum };
}
const V = PIN.version;
const good = engine("good", `Nexthop ${V} (protocol 1, spec 1.3.5)`);
const goodArm = engine("good-arm", `Nexthop ${V} (protocol 1, spec 1.3.5) arm`);
const older = engine("older", "Nexthop 0.1.97 (protocol 1, spec 1.3.5)");
const oldest = engine("oldest", "Nexthop 0.1.96 (protocol 1, spec 1.3.5)");
const other = engine("other", `Nexthop ${V} (protocol 1, spec 1.3.5) not the one pinned`);
const wrongVersion = engine("wrong-version", "Nexthop 0.1.90 (protocol 1, spec 1.3.5)");
const broken = { file: path.join(root, "engine-broken") };
fs.writeFileSync(broken.file, Buffer.from([0x7f, 0x45, 0x4c, 0x46, 2, 1, 1, 0, 9, 9, 9, 9]));
broken.sum = spawnSync(REAL.sha256sum, [broken.file], { encoding: "utf8" }).stdout.split(" ")[0];

// The script pinned to engines made here, nothing else changed.
function pinnedTo(x86, arm, version) {
  let s = SOURCE;
  const swap = (name, value) => {
    const re = new RegExp("^readonly " + name + "=.*$", "m");
    if (!re.test(s)) throw new Error("no " + name + " line");
    s = s.replace(re, "readonly " + name + "=" + value);
  };
  swap("SHA256_X86_64", x86);
  swap("SHA256_AARCH64", arm);
  if (version) swap("VERSION", version);
  const d = fs.mkdtempSync(path.join(root, "pinned-"));
  const p = path.join(d, "install-engine");
  fs.writeFileSync(p, s, { mode: 0o755 });
  return p;
}
const local = pinnedTo(good.sum, goodArm.sum);
const localOlder = pinnedTo(older.sum, goodArm.sum, "0.1.97");
const localOldest = pinnedTo(oldest.sum, goodArm.sum, "0.1.96");
const localWrong = pinnedTo(wrongVersion.sum, goodArm.sum);
const localBroken = pinnedTo(broken.sum, goodArm.sum);

// ---- a run -----------------------------------------------------------------------------
let n = 0;
function home() {
  n++;
  const h = path.join(root, "home-" + n);
  fs.mkdirSync(h, { mode: 0o700 });
  return h;
}
function run(script, o) {
  o = o || {};
  const h = o.home || home();
  const logs = fs.mkdtempSync(path.join(root, "logs-"));
  if (o.before) o.before(h);
  const env = Object.assign({ PATH: stubs + ":" + tools, HOME: h, STUB_LOG: logs,
    ENGINE_MARK: path.join(logs, "ran") }, o.env || {});
  for (const k of Object.keys(env)) if (env[k] === null) delete env[k];
  const r = spawnSync(REAL.sh, [script].concat(o.args || []), { env, cwd: root, encoding: "utf8" });
  const read = (f) => (fs.existsSync(path.join(logs, f)) ? fs.readFileSync(path.join(logs, f), "utf8") : null);
  return {
    code: r.status, home: h,
    out: (r.stdout || "").split("\n").filter(Boolean),
    err: r.stderr || "",
    curlArgs: read("curl.args") === null ? null : read("curl.args").split("\n").filter(Boolean),
    calls: read("curl.calls") === null ? 0 : read("curl.calls").split("\n").filter(Boolean).length,
    curlDir: read("curl.dir"),
    ran: read("ran"),
  };
}
const describe = (r) => `code ${r.code}, out ${JSON.stringify(r.out)}, err ${JSON.stringify(r.err.trim())}`;
const last = (r) => r.out[r.out.length - 1];
const eroot = (h) => path.join(h, ".local", "share", "nexthop-engine");
const link = (h, name) => { try { return fs.readlinkSync(path.join(eroot(h), name)); } catch (e) { return null; } };
const versionsIn = (h) => { try { return fs.readdirSync(path.join(eroot(h), "versions")).sort(); } catch (e) { return []; } };
const strays = (h) => {
  try { return fs.readdirSync(eroot(h)).filter((f) => /^\.(staging|current\.new|previous\.new)/.test(f)); }
  catch (e) { return []; }
};
const snapshot = (h) => JSON.stringify({ current: link(h, "current"), previous: link(h, "previous"), versions: versionsIn(h) });
const target = (v, sum) => `versions/${v}-${sum}/nexthop-engine`;

// ---- unpinned: nothing is fetched ----------------------------------------------------------
if (shipsUnpinned) {
  const r = run(SCRIPT, { env: { CURL_DO: "file:" + good.file } });
  check(r.code === 11 && JSON.stringify(r.out) === '["unpinned"]', "unpinned: says so", describe(r));
  check(r.curlArgs === null, "unpinned: nothing downloaded");
  const s = run(SCRIPT, { args: ["status"] });
  check(s.code === 0 && JSON.stringify(s.out) === '["pinned none","installed none"]', "unpinned: status", describe(s));
}

// ---- a fresh install -------------------------------------------------------------------------
{
  const r = run(local, { env: { CURL_DO: "file:" + good.file } });
  check(r.code === 0 && JSON.stringify(r.out) === JSON.stringify(["downloading", "checking", "installing", "done"]),
    "fresh: the stages, then done", describe(r));
  check(link(r.home, "current") === target(V, good.sum), "fresh: current is the pinned version", link(r.home, "current"));
  check(link(r.home, "previous") === null, "fresh: nothing before it");
  const f = path.join(eroot(r.home), target(V, good.sum));
  check(fs.existsSync(f) && fs.readFileSync(f, "utf8") === fs.readFileSync(good.file, "utf8")
    && (fs.statSync(f).mode & 0o111) !== 0, "fresh: the engine itself, executable");
  check((fs.statSync(eroot(r.home)).mode & 0o777) === 0o700, "fresh: its folder is private");
  check(strays(r.home).length === 0, "fresh: nothing left of the staging", JSON.stringify(strays(r.home)));
  check(r.ran === null, "fresh: run once, for --version only", r.ran);
  const a = r.curlArgs || [];
  check(a[0] === "-q", "fresh: curl reads no ~/.curlrc (-q first)", JSON.stringify(a));
  const after = (flag) => { const i = a.indexOf(flag); return i >= 0 ? a[i + 1] : undefined; };
  check(after("--proto") === "=https" && after("--proto-redir") === "=https", "fresh: HTTPS only, redirects too");
  check(a.includes("--tlsv1.2") && a.includes("--fail"), "fresh: TLS 1.2 or later, an HTTP error fails");
  check(Number(after("--max-filesize")) > 0 && Number(after("--max-filesize")) <= 64 * 1024 * 1024,
    "fresh: at most 64 MB", after("--max-filesize"));
  check(Number(after("--connect-timeout")) > 0 && Number(after("--max-time")) > 0, "fresh: connect and total timeouts");
  const urls = a.filter((x) => /^[a-z]+:\/\//.test(x));
  check(urls.length === 1 && urls[0] === ASSETS + good.sum && a[a.length - 1] === urls[0],
    "fresh: one address, the engine by its digest", JSON.stringify(urls));
  const [mode, dir] = (r.curlDir || "").trim().split(" ");
  check(mode === "700" && path.dirname(dir || "") === eroot(r.home)
    && /^\.staging\.[A-Za-z0-9]{8}$/.test(path.basename(dir || "")),
    "fresh: into a private folder beside the versions", r.curlDir);
  const s = run(local, { home: r.home, args: ["status"] });
  check(JSON.stringify(s.out) === JSON.stringify([`pinned ${V}`, `pinned-sha256 ${good.sum}`, `installed ${V}`,
    `installed-sha256 ${good.sum}`, "installed-intact yes"]), "fresh: status", describe(s));
  // bin/agent runs what this made current, with the arguments given.
  const ag = spawnSync(REAL.sh, [AGENT, "engine", "--version"], { env: { PATH: tools, HOME: r.home }, encoding: "utf8" });
  check(ag.status === 0 && ag.stdout.trim() === `Nexthop ${V} (protocol 1, spec 1.3.5)`,
    "fresh: bin/agent engine runs the current engine", ag.stdout + ag.stderr);
  // Pressed again: nothing fetched.
  const again = run(local, { home: r.home, env: { CURL_DO: "file:" + good.file } });
  check(again.code === 3 && JSON.stringify(again.out) === '["up-to-date"]' && again.curlArgs === null,
    "again: up to date, nothing fetched", describe(again));
}
// 64-bit ARM, under both of its names.
for (const m of ["aarch64", "arm64"]) {
  const r = run(local, { env: { CURL_DO: "file:" + goodArm.file, FAKE_MACHINE: m } });
  const urls = (r.curlArgs || []).filter((x) => /^https:\/\//.test(x));
  check(urls[0] === ASSETS + goodArm.sum && r.code === 0 && link(r.home, "current") === target(V, goodArm.sum),
    `${m}: the ARM build`, describe(r));
}

// ---- updates: one rename, the version before kept -------------------------------------------
{
  const h = home();
  run(localOldest, { home: h, env: { CURL_DO: "file:" + oldest.file } });
  run(localOlder, { home: h, env: { CURL_DO: "file:" + older.file } });
  check(link(h, "current") === target("0.1.97", older.sum) && link(h, "previous") === target("0.1.96", oldest.sum),
    "update: 0.1.96 then 0.1.97, the first kept as previous", snapshot(h));
  const st = run(local, { home: h, args: ["status"] });
  check(JSON.stringify(st.out) === JSON.stringify([`pinned ${V}`, `pinned-sha256 ${good.sum}`, "installed 0.1.97",
    `installed-sha256 ${older.sum}`, "installed-intact yes"]), "update: status says behind", describe(st));
  // The pin changed: a failed press changes nothing.
  const before = snapshot(h);
  for (const [label, script, env] of [
    ["a mismatch", local, { CURL_DO: "file:" + other.file }],
    ["no network", local, { CURL_DO: "exit:6" }],
    ["over the cap", local, { CURL_DO: "exit:63" }],
    ["an engine that says another version", localWrong, { CURL_DO: "file:" + wrongVersion.file }],
    ["an engine that does not start", localBroken, { CURL_DO: "file:" + broken.file }],
    ["a full disk", local, { CURL_DO: "file:" + good.file, FAKE_DF_KB: "1024" }],
  ]) {
    const r = run(script, { home: h, env });
    check(r.code !== 0 && r.code !== 3, `failed update (${label}): not done`, describe(r));
    check(snapshot(h) === before, `failed update (${label}): the engine before stays current, nothing removed`, snapshot(h));
    check(strays(h).length === 0, `failed update (${label}): nothing left of the staging`, JSON.stringify(strays(h)));
    check(r.ran === null, `failed update (${label}): the download never run for anything else`, r.ran);
  }
  // The update itself: 0.1.97 becomes previous, 0.1.96 goes.
  const r = run(local, { home: h, env: { CURL_DO: "file:" + good.file } });
  check(r.code === 0 && last(r) === "done", "update: done", describe(r));
  check(link(h, "current") === target(V, good.sum) && link(h, "previous") === target("0.1.97", older.sum),
    "update: current is new, previous the one it replaced", snapshot(h));
  check(JSON.stringify(versionsIn(h)) === JSON.stringify([`0.1.97-${older.sum}`, `${V}-${good.sum}`].sort()),
    "update: two versions kept, the oldest removed", JSON.stringify(versionsIn(h)));
  // The kept one made current by hand (as if put back): the pinned one is
  // made current again from what is already here, nothing fetched.
  fs.unlinkSync(path.join(eroot(h), "current"));
  fs.symlinkSync(target("0.1.97", older.sum), path.join(eroot(h), "current"));
  const back = run(local, { home: h, env: { CURL_DO: "file:" + good.file } });
  check(back.code === 0 && back.curlArgs === null && link(h, "current") === target(V, good.sum),
    "kept version: made current again without a download", describe(back) + " " + snapshot(h));
}
// A new build of the same version (the pin changed): installed beside the
// old one, which is kept as previous; status says the old one until then.
{
  const rebuilt = engine("rebuilt", `Nexthop ${V} (protocol 1, spec 1.3.5) rebuilt`);
  const localRebuilt = pinnedTo(rebuilt.sum, goodArm.sum);
  const h = home();
  run(local, { home: h, env: { CURL_DO: "file:" + good.file } });
  const st = run(localRebuilt, { home: h, args: ["status"] });
  check(st.out[1] === `pinned-sha256 ${rebuilt.sum}` && st.out[3] === `installed-sha256 ${good.sum}`,
    "rebuild: status names both builds", describe(st));
  const r = run(localRebuilt, { home: h, env: { CURL_DO: "file:" + rebuilt.file } });
  check(r.code === 0 && link(h, "current") === target(V, rebuilt.sum) && link(h, "previous") === target(V, good.sum),
    "rebuild: the new build current, the old kept", describe(r) + " " + snapshot(h));
}
// A pinned version on disk that is not the pinned build is fetched again.
{
  const h = home();
  run(local, { home: h, env: { CURL_DO: "file:" + good.file } });
  fs.appendFileSync(path.join(eroot(h), target(V, good.sum)), "tampered\n");
  const r = run(local, { home: h, env: { CURL_DO: "file:" + good.file } });
  check(r.code === 0 && r.curlArgs !== null
    && fs.readFileSync(path.join(eroot(h), target(V, good.sum)), "utf8") === fs.readFileSync(good.file, "utf8"),
    "a changed file in place: fetched and checked again", describe(r));
}

// ---- two at once: the rollback copy is never lost ----------------------------------------------
// A stand-in mv first on PATH pauses an install between making its
// `previous` link and renaming it into place (or fails that rename); a
// `status` and a losing second install run in the pause. Neither may
// touch the first install's temporaries, and when keeping the version
// before fails, nothing is pruned.
const pauseBin = path.join(root, "pause-bin");
fs.mkdirSync(pauseBin);
fs.writeFileSync(path.join(pauseBin, "mv"), "#!" + REAL.sh + "\n"
  + 'for a in "$@"; do case $a in *.previous.new*)\n'
  + '  if [ -n "${MV_PAUSE:-}" ]; then : > "$MV_PAUSE.paused"; while [ ! -e "$MV_PAUSE.go" ]; do sleep 0.05; done; fi\n'
  + '  if [ -n "${MV_FAIL_PREVIOUS:-}" ]; then exit 1; fi ;;\n'
  + "esac; done\nexec " + REAL.mv + ' "$@"\n', { mode: 0o755 });
const waitFor = (f, ms) => {
  for (let t = 0; t < ms; t += 50) { if (fs.existsSync(f)) return true; spawnSync(REAL.sleep, ["0.05"]); }
  return false;
};
{
  const h = home();
  run(localOlder, { home: h, env: { CURL_DO: "file:" + older.file } });
  const gate = path.join(root, "gate-" + n);
  const out = path.join(root, "bg-" + n);
  // The first install, in the background: its exit code lands in a file.
  spawn(REAL.sh, ["-c", 'sh "$1" > "$2.out" 2> "$2.err"; echo $? > "$2.code"', "sh", local, out],
    { env: { PATH: pauseBin + ":" + stubs + ":" + tools, HOME: h, STUB_LOG: root, CURL_DO: "file:" + good.file,
             MV_PAUSE: gate }, stdio: "ignore", detached: false });
  check(waitFor(gate + ".paused", 10000), "interleaving: the first install reached the rename of previous");
  const st = run(local, { home: h, args: ["status"] });
  const second = run(local, { home: h, env: { CURL_DO: "file:" + good.file } });
  check(st.code === 0, "interleaving: status answers", describe(st));
  check(second.code === 12 && JSON.stringify(second.out) === '["busy"]', "interleaving: the second install is busy", describe(second));
  fs.writeFileSync(gate + ".go", "");
  check(waitFor(out + ".code", 10000), "interleaving: the first install finished");
  const code = fs.existsSync(out + ".code") ? fs.readFileSync(out + ".code", "utf8").trim() : "";
  check(code === "0", "interleaving: the first install is done", code + " " + (fs.existsSync(out + ".err") ? fs.readFileSync(out + ".err", "utf8") : ""));
  check(link(h, "current") === target(V, good.sum) && link(h, "previous") === target("0.1.97", older.sum)
    && versionsIn(h).includes(`0.1.97-${older.sum}`),
    "interleaving: the version before is kept as previous, its folder not pruned", snapshot(h));
  check(strays(h).length === 0, "interleaving: no temporaries left", JSON.stringify(strays(h)));
}
{
  const h = home();
  run(localOldest, { home: h, env: { CURL_DO: "file:" + oldest.file } });
  run(localOlder, { home: h, env: { CURL_DO: "file:" + older.file } });
  const r = run(local, { home: h, env: { CURL_DO: "file:" + good.file, MV_FAIL_PREVIOUS: "1",
    PATH: pauseBin + ":" + stubs + ":" + tools } });
  check(link(h, "current") === target(V, good.sum), "previous not kept: the new engine is still current", snapshot(h));
  check(versionsIn(h).includes(`0.1.97-${older.sum}`) && versionsIn(h).includes(`0.1.96-${oldest.sum}`),
    "previous not kept: nothing pruned", JSON.stringify(versionsIn(h)));
  check(/the one before/.test(r.err), "previous not kept: said", r.err);
}

// ---- a home with a space in it -----------------------------------------------------------------
// Each temporary is one quoted path: `<base>/Session Home` is never also
// `<base>/Session`, a file of someone's that must survive every run.
{
  const base = fs.mkdtempSync(path.join(root, "spaced-"));
  const h = path.join(base, "Session Home");
  fs.mkdirSync(h, { mode: 0o700 });
  const sentinel = path.join(base, "Session");
  fs.writeFileSync(sentinel, "keep me\n");
  const env = (file, extra) => Object.assign({ CURL_DO: "file:" + file }, extra || {});
  const a = run(localOldest, { home: h, env: env(oldest.file) });
  const b = run(localOlder, { home: h, env: env(older.file) });
  const c = run(local, { home: h, env: env(good.file, { MV_FAIL_PREVIOUS: "1", PATH: pauseBin + ":" + stubs + ":" + tools }) });
  check([a.code, b.code, c.code].join() === "0,0,0", "spaced home: installs and updates run", [a, b, c].map(describe).join(" | "));
  check(fs.existsSync(sentinel) && fs.readFileSync(sentinel, "utf8") === "keep me\n",
    "spaced home: the file at the first word of the home's path survives");
  check(link(h, "current") === target(V, good.sum) && strays(h).length === 0,
    "spaced home: current is the new one, no temporaries left", snapshot(h) + " " + JSON.stringify(strays(h)));
}

// ---- links that cannot be read: nothing lost -------------------------------------------------------
// A stand-in readlink first on PATH fails for `current`, or for `previous`
// from its n-th call on.
const readlinkBin = path.join(root, "readlink-bin");
fs.mkdirSync(readlinkBin);
fs.writeFileSync(path.join(readlinkBin, "readlink"), "#!" + REAL.sh + "\n"
  + 'last=""; for a in "$@"; do last=$a; done\n'
  + 'case $last in\n'
  + '  */current) [ -n "${RL_FAIL_CURRENT:-}" ] && exit 1 ;;\n'
  + '  */previous) [ -n "${RL_PREVIOUS_SAYS:-}" ] && { printf "%s\\n" "$RL_PREVIOUS_SAYS"; exit 0; }\n'
  + '    if [ -n "${RL_FAIL_PREVIOUS_FROM:-}" ]; then\n'
  + '      n=$(cat "$STUB_LOG/rl.n" 2>/dev/null || echo 0); n=$((n + 1)); echo "$n" > "$STUB_LOG/rl.n"\n'
  + '      [ "$n" -ge "$RL_FAIL_PREVIOUS_FROM" ] && exit 1\n'
  + '    fi ;;\n'
  + 'esac\nexec ' + REAL.readlink + ' "$@"\n', { mode: 0o755 });
function twoKept() {
  const h = home();
  run(localOldest, { home: h, env: { CURL_DO: "file:" + oldest.file } });
  run(localOlder, { home: h, env: { CURL_DO: "file:" + older.file } });
  return h;
}
{
  const h = twoKept();
  const before = snapshot(h);
  const r = run(local, { home: h, env: { CURL_DO: "file:" + good.file, RL_FAIL_CURRENT: "1",
    PATH: readlinkBin + ":" + stubs + ":" + tools } });
  check(r.code === 1 && last(r) === "failed" && r.curlArgs === null,
    "current unreadable: stops before anything is fetched", describe(r));
  check(snapshot(h) === before && strays(h).length === 0, "current unreadable: nothing changed", snapshot(h));
}
for (const from of [1, 2]) {
  const h = twoKept();
  const r = run(local, { home: h, env: { CURL_DO: "file:" + good.file, RL_FAIL_PREVIOUS_FROM: String(from),
    PATH: readlinkBin + ":" + stubs + ":" + tools } });
  check(r.code === 0 && link(h, "current") === target(V, good.sum), `previous unreadable from read ${from}: the new one current`,
    describe(r) + " " + snapshot(h));
  check(versionsIn(h).includes(`0.1.97-${older.sum}`) && link(h, "previous") === target("0.1.97", older.sum),
    `previous unreadable from read ${from}: the one before kept, and its folder`, snapshot(h));
}
// previous read back as another build than the one it was made to keep
// (changed under the switch): nothing pruned.
{
  const h = twoKept();
  const r = run(local, { home: h, env: { CURL_DO: "file:" + good.file, RL_PREVIOUS_SAYS: "versions/0.0.1-x/nexthop-engine",
    PATH: readlinkBin + ":" + stubs + ":" + tools } });
  check(r.code === 0 && versionsIn(h).includes(`0.1.97-${older.sum}`) && versionsIn(h).includes(`0.1.96-${oldest.sum}`),
    "previous read back as another: nothing pruned", describe(r) + " " + snapshot(h));
}
// The pinned build fetched again in place (its bytes had changed): current
// stays where it was, and an unreadable previous still prunes nothing.
{
  const h = twoKept();
  run(local, { home: h, env: { CURL_DO: "file:" + good.file } });
  fs.appendFileSync(path.join(eroot(h), target(V, good.sum)), "changed\n");
  const r = run(local, { home: h, env: { CURL_DO: "file:" + good.file, RL_FAIL_PREVIOUS_FROM: "1",
    PATH: readlinkBin + ":" + stubs + ":" + tools } });
  check(r.code === 0 && r.curlArgs !== null && link(h, "current") === target(V, good.sum)
    && versionsIn(h).includes(`0.1.97-${older.sum}`),
    "fetched again in place, previous unreadable: the one before kept", describe(r) + " " + snapshot(h));
}
// current made by hand with an absolute target ("From source instead"):
// its folder is the one kept, however the link is written.
{
  const h = twoKept();
  const abs = path.join(eroot(h), target("0.1.97", older.sum));
  fs.unlinkSync(path.join(eroot(h), "current"));
  fs.symlinkSync(abs, path.join(eroot(h), "current"));
  const r = run(local, { home: h, env: { CURL_DO: "file:" + good.file } });
  check(r.code === 0 && link(h, "previous") === abs && versionsIn(h).includes(`0.1.97-${older.sum}`),
    "an absolute current: kept as previous, its folder not pruned", describe(r) + " " + snapshot(h));
}

// ---- the bytes, not the name --------------------------------------------------------------------------
// The installed file is checked against the digest its own folder names,
// before any call executes it, a read as much as `run`: status says so,
// bin/agent never runs a file that fails (65), and a press fetches it
// again, after which every call runs as before. Hashed at every `run` and
// otherwise once (a stamp holds the file's identity and times); never
// refused for not being the pin. A stand-in sha256sum first on PATH counts
// the hashes.
{
  const h = home();
  run(localOlder, { home: h, env: { CURL_DO: "file:" + older.file } });
  const hashBin = path.join(root, "hash-bin-" + n);
  fs.mkdirSync(hashBin);
  fs.writeFileSync(path.join(hashBin, "sha256sum"), "#!" + REAL.sh + "\n"
    + 'echo x >> "$HASH_LOG"\nexec ' + REAL.sha256sum + ' "$@"\n', { mode: 0o755 });
  const hashLog = path.join(h, "hashes");
  const mark = path.join(h, "mark");
  const hashes = () => (fs.existsSync(hashLog) ? fs.readFileSync(hashLog, "utf8").split("\n").filter(Boolean).length : 0);
  const ag = (args) => spawnSync(REAL.sh, [AGENT, "engine"].concat(args),
    { env: { PATH: hashBin + ":" + tools, HOME: h, ENGINE_MARK: mark, HASH_LOG: hashLog }, encoding: "utf8" });
  const ran = () => (fs.existsSync(mark) ? fs.readFileSync(mark, "utf8") : "");
  let r = ag(["stream", "--v", "1", "live"]);
  check(r.status === 0 && /ran stream/.test(ran()) && hashes() === 1, "intact: the first read is checked once, then runs",
    r.status + " " + r.stderr + " hashes " + hashes());
  ag(["query"]); ag(["events"]);
  check(hashes() === 1 && /ran query/.test(ran()) && /ran events/.test(ran()), "intact: later reads are not hashed again", "hashes " + hashes());
  r = ag(["run", "--headless"]);
  check(r.status === 0 && /ran run --headless/.test(ran()) && hashes() === 2,
    "intact: `run` is hashed at every start; a build that is not the pin still runs", r.status + " " + r.stderr);
  r = ag(["run", "ppid"]);
  check(r.status === 0 && Number(r.stdout.trim()) === process.pid,
    "intact: checked, then exec'd: the engine's parent is still bin/agent's caller", r.stdout + r.stderr);
  const f = path.join(eroot(h), target("0.1.97", older.sum));
  // Changed in place, same size, its modification time put back: only the
  // change time tells, and it does.
  const was = fs.statSync(f, { bigint: true });
  const ref = path.join(h, "times-ref");
  fs.writeFileSync(ref, "");
  spawnSync(REAL.touch, ["-r", f, ref]);
  const bytes = fs.readFileSync(f);
  const at = bytes.indexOf("ran ");
  const fd = fs.openSync(f, "r+");
  fs.writeSync(fd, Buffer.from("RAN "), 0, 4, at);
  fs.closeSync(fd);
  spawnSync(REAL.touch, ["-r", ref, f]);
  const now = fs.statSync(f, { bigint: true });
  check(now.size === was.size && now.mtimeNs === was.mtimeNs && now.ino === was.ino,
    "changed bytes: same file, size and mtime to the nanosecond");
  fs.rmSync(mark, { force: true });
  for (const args of [["stream", "--v", "1", "live"], ["--version"], ["query"], ["settings", "set", "x", "1"], ["run", "--headless"]]) {
    r = ag(args);
    check(r.status === 65 && /not the build its folder names/.test(r.stderr) && r.stdout === "",
      `changed bytes (time put back): ${args[0]} refused with 65`, r.status + " " + r.stdout + r.stderr);
  }
  check(ran() === "", "changed bytes: the file was never executed, by a read or by run", ran());
  const st = run(local, { home: h, args: ["status"] });
  check(st.out.includes("installed-intact no"), "changed bytes: status says so", describe(st));
  // The press: fetched again in place; every call runs again.
  const fix = run(localOlder, { home: h, env: { CURL_DO: "file:" + older.file } });
  r = ag(["stream", "--v", "1", "live"]);
  check(fix.code === 0 && r.status === 0 && /ran stream/.test(ran()), "repaired: the stream runs again",
    describe(fix) + " / " + r.status + " " + r.stderr);
  // current switched to another build while this call was hashing (an
  // install's rename landing in between): the file checked is the one run,
  // never whatever the link names by then.
  {
    const swapBin = path.join(root, "swap-bin-" + n);
    fs.mkdirSync(swapBin);
    const otherDir = path.join(eroot(h), "versions", `${V}-${other.sum}`);
    fs.mkdirSync(otherDir);
    fs.copyFileSync(other.file, path.join(otherDir, "nexthop-engine"));
    fs.chmodSync(path.join(otherDir, "nexthop-engine"), 0o755);
    fs.writeFileSync(path.join(swapBin, "sha256sum"), "#!" + REAL.sh + "\n"
      + REAL.sha256sum + ' "$@"\nrc=$?\n'
      + 'ln -s "' + target(V, other.sum) + '" "$SWAP_ROOT/.swap" && mv -f "$SWAP_ROOT/.swap" "$SWAP_ROOT/current"\nexit $rc\n', { mode: 0o755 });
    fs.rmSync(path.join(path.dirname(f), ".verified"), { force: true });
    const sw = spawnSync(REAL.sh, [AGENT, "engine", "--version"],
      { env: { PATH: swapBin + ":" + tools, HOME: h, SWAP_ROOT: eroot(h) }, encoding: "utf8" });
    check(sw.status === 0 && sw.stdout.trim() === "Nexthop 0.1.97 (protocol 1, spec 1.3.5)" && link(h, "current") === target(V, other.sum),
      "current switched during the check: the build checked is the one run", sw.status + " " + sw.stdout + sw.stderr);
    fs.unlinkSync(path.join(eroot(h), "current"));
    fs.symlinkSync(target("0.1.97", older.sum), path.join(eroot(h), "current"));
  }
  // A folder with no digest in its name: nothing to check against.
  const mine = path.join(eroot(h), "versions", "mine");
  fs.mkdirSync(mine);
  fs.copyFileSync(older.file, path.join(mine, "nexthop-engine"));
  fs.chmodSync(path.join(mine, "nexthop-engine"), 0o755);
  fs.unlinkSync(path.join(eroot(h), "current"));
  fs.symlinkSync("versions/mine/nexthop-engine", path.join(eroot(h), "current"));
  check(ag(["run", "--headless"]).status === 65 && ag(["stream"]).status === 65, "no digest in the folder's name: no call runs");
}

// ---- a download that is not the engine ------------------------------------------------------
for (const [label, script, served] of [
  ["mismatch", local, other.file],
  ["the shipped pin", SCRIPT, good.file],
]) {
  if (label === "the shipped pin" && shipsUnpinned) continue;
  const r = run(script, { env: { CURL_DO: "file:" + served } });
  check(r.code === 6 && JSON.stringify(r.out) === JSON.stringify(["downloading", "checking", "checksum-mismatch"]),
    label + ": refused, never reaches installing", describe(r));
  check(link(r.home, "current") === null && versionsIn(r.home).length === 0 && strays(r.home).length === 0,
    label + ": nothing put in place, nothing left", snapshot(r.home));
  check(r.ran === null, label + ": never run", r.ran);
  check(/deleted, nothing changed/.test(r.err), label + ": says it was deleted", r.err);
}

// ---- before anything is downloaded ------------------------------------------------------------
for (const [label, opts, code, word] of [
  ["riscv64", { env: { FAKE_MACHINE: "riscv64" } }, 7, "arch-not-supported"],
  ["a Mac", { env: { FAKE_SYSTEM: "Darwin", FAKE_MACHINE: "arm64" } }, 7, "arch-not-supported"],
  ["no curl", { env: { PATH: tools } }, 4, "no-curl"],
  ["no sha256sum", { env: { PATH: stubs + ":" + toolsNoSha } }, 10, "no-tool"],
  ["no flock", { env: { PATH: stubs + ":" + toolsNoFlock } }, 10, "no-tool"],
  ["a full disk", { env: { FAKE_DF_KB: "1024" } }, 8, "disk-full"],
  ["an argument", { args: ["--server"] }, 2, "usage"],
  ["status and more", { args: ["status", "x"] }, 2, "usage"],
  ["root", { env: { FAKE_UID: "0" } }, 1, "failed"],
  ["no home", { env: { HOME: null } }, 1, "failed"],
  ["current is not a link", { before: (h) => {
    fs.mkdirSync(eroot(h), { recursive: true });
    fs.writeFileSync(path.join(eroot(h), "current"), "mine");
  } }, 1, "failed"],
]) {
  const r = run(local, Object.assign({}, opts, { env: Object.assign({ CURL_DO: "file:" + good.file }, opts.env || {}) }));
  check(r.code === code && JSON.stringify(r.out) === JSON.stringify([word]), label + ": " + word, describe(r));
  check(r.curlArgs === null, label + ": nothing downloaded");
  check(strays(r.home).length === 0, label + ": nothing staged");
}
{
  const h = home();
  fs.mkdirSync(eroot(h), { recursive: true });
  fs.writeFileSync(path.join(eroot(h), "current"), "mine");
  run(local, { home: h, env: { CURL_DO: "file:" + good.file } });
  check(fs.readFileSync(path.join(eroot(h), "current"), "utf8") === "mine", "a file where current goes is left as it is");
}
// One at a time: a second press while one holds the lock is busy.
{
  const h = home();
  fs.mkdirSync(path.join(eroot(h), "versions"), { recursive: true });
  const holder = spawn(REAL.flock, [path.join(eroot(h), ".lock"), REAL.sleep, "3"], { stdio: "ignore" });
  spawnSync(REAL.sleep, ["0.5"]);
  const r = run(local, { home: h, env: { CURL_DO: "file:" + good.file } });
  check(r.code === 12 && JSON.stringify(r.out) === '["busy"]' && r.curlArgs === null, "busy: a second press waits for nothing", describe(r));
  holder.kill("SIGKILL");
}

// ---- the download fails ---------------------------------------------------------------------------
for (const [rc, code, word] of [
  [6, 5, "no-network"], [7, 5, "no-network"], [28, 5, "no-network"], [35, 5, "no-network"],
  [56, 5, "no-network"], [60, 5, "no-network"], [22, 9, "not-served"], [23, 1, "failed"], [2, 1, "failed"],
]) {
  const r = run(local, { env: { CURL_DO: "exit:" + rc } });
  check(r.code === code && JSON.stringify(r.out) === JSON.stringify(["downloading", word]),
    `curl exit ${rc}: ${word}`, describe(r));
  check(link(r.home, "current") === null && strays(r.home).length === 0, `curl exit ${rc}: nothing kept`);
}
// The environment cannot move the pin, the version or the address.
{
  const r = run(local, { env: { CURL_DO: "file:" + other.file, SHA256_X86_64: other.sum, PIN: other.sum,
    VERSION: "9.9.9", ASSETS: "https://elsewhere.example/x", NEED_KB: "0" } });
  const urls = (r.curlArgs || []).filter((x) => /^https:\/\//.test(x));
  check(urls[0] === ASSETS + good.sum, "environment: the address stays the pinned one", JSON.stringify(urls));
  check(r.code === 6 && link(r.home, "current") === null, "environment: a digest from it is not believed", describe(r));
}

// ---- the script's text ------------------------------------------------------------------------------
{
  const code = SOURCE.split("\n").map((l) => l.replace(/^\s*#.*$/, "")).join("\n");
  const pins = code.match(/^\s*(x86_64 \| amd64|aarch64 \| arm64)\) PIN=.*$/gm) || [];
  check(JSON.stringify(pins.map((l) => l.trim())) === JSON.stringify(
    ["x86_64 | amd64) PIN=$SHA256_X86_64 ;;", "aarch64 | arm64) PIN=$SHA256_AARCH64 ;;"]),
    "text: the pin is only ever one of the two", JSON.stringify(pins));
  check((code.match(/\bPIN=/g) || []).length === 3, "text: PIN set nowhere else (the two, and empty)");
  check(pinLine("ASSETS") === ASSETS.replace(/\/$/, ""), "text: the address, a literal");
  const runs = code.split("\n").filter((l) => /(^\s*|[;&|]\s*|\$\(\s*|`\s*)curl\b/.test(l));
  check(runs.length === 1 && /^curl -q /.test(runs[0].trim()), "text: one download", JSON.stringify(runs));
  check((code.match(/https:\/\//g) || []).length === 1, "text: one address in the code");
  const at = (re) => { const m = re.exec(code); return m ? m.index : -1; };
  const verify = at(/if ! digest_ok "\$file"/);
  const exec = at(/"\$file" --version/);
  const place = at(/mv "\$stage"/);
  const sw = code.lastIndexOf("\nswitch\n");
  check(verify > 0 && exec > verify && place > exec && sw > place,
    "text: checked, then asked its version, then put in place, then made current",
    `verify ${verify}, version ${exec}, place ${place}, switch ${sw}`);
  const agentText = fs.readFileSync(AGENT, "utf8");
  check(/HOME\/\.local\/share\/nexthop-engine\b/.test(code)
    && /root=\$\{HOME:-\/nonexistent\}\/\.local\/share\/nexthop-engine\n\s*b=\$root\/current\n/.test(agentText),
    "text: bin/agent and install-engine name the same place");
}

// ---- bin/agent: one source a call, no fallback -------------------------------------------------------
{
  const h = home();
  const hsBin = path.join(h, ".local", "bin");
  fs.mkdirSync(hsBin, { recursive: true });
  fs.writeFileSync(path.join(hsBin, "hopsense-agent"), "#!/bin/sh\necho hopsense \"$@\"\n", { mode: 0o755 });
  const ag = (args) => spawnSync(REAL.sh, [AGENT].concat(args), { env: { PATH: tools, HOME: h }, encoding: "utf8" });
  let r = ag(["engine", "stream"]);
  check(r.status === 127 && r.stdout === "", "agent: no engine is 127, never HopSense instead", r.stdout);
  r = ag(["hopsense", "stream", "--v", "1"]);
  check(r.status === 0 && r.stdout.trim() === "hopsense stream --v 1", "agent: hopsense from ~/.local/bin", r.stdout);
  check(ag(["nexthop", "stream"]).status === 64, "agent: an unknown source is refused");
  check(ag([]).status === 64, "agent: no source is refused");
  fs.unlinkSync(path.join(hsBin, "hopsense-agent"));
  run(local, { home: h, env: { CURL_DO: "file:" + good.file } });
  check(ag(["hopsense", "--version"]).status === 127, "agent: no HopSense is 127, never the engine instead");
  r = ag(["engine", "--version"]);
  check(r.status === 0 && /^Nexthop /.test(r.stdout), "agent: the engine once installed");
  // bin/agent execs the engine: its parent is whoever ran bin/agent (the
  // shell, for the Service), never a wrapper that would outlive it, which
  // `--with-parent` needs.
  r = ag(["engine", "ppid"]);
  check(r.status === 0 && Number(r.stdout.trim()) === process.pid,
    "agent: the engine's parent is bin/agent's caller (exec, no wrapper between)", r.stdout + " vs " + process.pid);
}

// ---- auto: what the session runs on its own -------------------------------------------------------
// Counters, not strings: how many downloads each run made (curl's argument
// log), and whether the engine was run for anything but --version.
{
  const downloads = (r) => r.calls;
  const auto = (o) => run(local, Object.assign({ args: ["auto"] }, o || {},
    { env: Object.assign({ CURL_DO: "file:" + good.file }, (o && o.env) || {}) }));
  const claimed = (h) => fs.existsSync(path.join(eroot(h), ".auto-" + good.sum));
  // A pristine computer: installed, by the one download.
  let r = auto();
  check(r.code === 0 && JSON.stringify(r.out) === JSON.stringify(["downloading", "checking", "installing", "done"])
    && link(r.home, "current") === target(V, good.sum) && downloads(r) === 1 && r.ran === null,
    "auto, pristine: one download, installed, run only to say its version", describe(r));
  check(claimed(r.home), "auto: the download claimed before it ran");
  // Its claim holds across a reload, a second shell, the next login: the
  // same pin is never downloaded by itself again.
  const h1 = r.home;
  fs.rmSync(path.join(eroot(h1), "current"));
  fs.rmSync(path.join(eroot(h1), "versions"), { recursive: true, force: true });
  r = auto({ home: h1 });
  check(r.code === 16 && last(r) === "tried" && downloads(r) === 0, "auto, the engine gone after its one download: tried, nothing fetched", describe(r));
  r = run(local, { home: h1, env: { CURL_DO: "file:" + good.file } });
  check(r.code === 0 && downloads(r) === 1, "a press installs it again whatever auto tried", describe(r));
  // A mismatch: refused, and no automatic try after it, ever.
  r = auto({ env: { CURL_DO: "file:" + other.file } });
  check(r.code === 6 && last(r) === "checksum-mismatch" && link(r.home, "current") === null && downloads(r) === 1,
    "auto: a mismatch is refused, nothing changed", describe(r));
  const again = auto({ home: r.home });
  check(again.code === 16 && downloads(again) === 0, "auto after a mismatch: tried, never fetched again by itself", describe(again));
  // A network failure counts too: the press's from then on.
  r = auto({ env: { CURL_DO: "exit:7" } });
  const after = auto({ home: r.home });
  check(r.code === 5 && after.code === 16 && downloads(after) === 0, "auto after no-network: tried", describe(after));
  // Offline: nothing fetched, nothing claimed; online later, the one download.
  const off = (label, env) => {
    const x = auto({ env });
    check(x.code === 13 && last(x) === "offline" && downloads(x) === 0 && !claimed(x.home) && link(x.home, "current") === null,
      `auto, ${label}: offline, nothing fetched or claimed`, describe(x));
    return x;
  };
  const o1 = off("no route at all", { FAKE_ROUTE4: "" });
  off("NetworkManager: no internet", { FAKE_NM: "none" });
  off("NetworkManager: a sign-in page", { FAKE_NM: "portal" });
  off("NetworkManager: limited", { FAKE_NM: "limited" });
  r = auto({ home: o1.home });
  check(r.code === 0 && downloads(r) === 1, "auto, back online: the one download", describe(r));
  for (const [label, env] of [["an IPv6-only route", { FAKE_ROUTE4: "", FAKE_ROUTE6: "default via fe80::1 dev wlan0 proto ra" }],
                              ["connectivity not checked (unknown)", { FAKE_NM: "unknown" }],
                              ["a NetworkManager that hangs, bounded", { FAKE_NM: "hang" }],
                              ["a phone's hotspot (the clone came over it)", { FAKE_ROUTE4: "default via 172.20.10.1 dev wlan0" }]]) {
    const x = auto({ env });
    check(x.code === 0 && downloads(x) === 1, `auto, ${label}: installs`, describe(x));
  }
  check(!/METERED|metered/.test(SOURCE.slice(SOURCE.indexOf("net_guard() {"), SOURCE.indexOf("claim() {"))),
    "auto holds back on no network only: no metered or hotspot rule of its own");
  // Up to date: nothing asked of the network, nothing claimed.
  const h = home();
  run(local, { home: h, env: { CURL_DO: "file:" + good.file } });
  r = auto({ home: h, env: { FAKE_ROUTE4: "" } });
  check(r.code === 3 && last(r) === "up-to-date" && downloads(r) === 0 && !claimed(h),
    "auto with the pinned build current: up to date, even offline, nothing claimed", describe(r));
  // Damaged or half there: the press's.
  const damaged = (label, before) => {
    const x = auto({ before });
    check(x.code === 14 && last(x) === "repair" && downloads(x) === 0 && !claimed(x.home), `auto, ${label}: repair, nothing fetched`, describe(x));
  };
  damaged("current a dangling link", (hh) => {
    fs.mkdirSync(eroot(hh), { recursive: true });
    fs.symlinkSync(target(V, good.sum), path.join(eroot(hh), "current"));
  });
  damaged("its bytes not the build its folder names", (hh) => {
    const d = path.join(eroot(hh), "versions", `${V}-${good.sum}`);
    fs.mkdirSync(d, { recursive: true });
    fs.copyFileSync(other.file, path.join(d, "nexthop-engine"));
    fs.chmodSync(path.join(d, "nexthop-engine"), 0o755);
    fs.symlinkSync(target(V, good.sum), path.join(eroot(hh), "current"));
  });
  damaged("not executable", (hh) => {
    const d = path.join(eroot(hh), "versions", `${V}-${good.sum}`);
    fs.mkdirSync(d, { recursive: true });
    fs.copyFileSync(good.file, path.join(d, "nexthop-engine"));
    fs.chmodSync(path.join(d, "nexthop-engine"), 0o644);
    fs.symlinkSync(target(V, good.sum), path.join(eroot(hh), "current"));
  });
  damaged("a version there but none current", (hh) => {
    const d = path.join(eroot(hh), "versions", `0.1.97-${older.sum}`);
    fs.mkdirSync(d, { recursive: true });
    fs.copyFileSync(older.file, path.join(d, "nexthop-engine"));
  });
  // An intact older build: updated by itself (the pin moved); a newer one,
  // or the same version built otherwise, kept.
  const ho = home();
  run(localOlder, { home: ho, env: { CURL_DO: "file:" + older.file } });
  r = auto({ home: ho });
  check(r.code === 0 && downloads(r) === 1 && link(ho, "current") === target(V, good.sum) && link(ho, "previous") === target("0.1.97", older.sum),
    "auto, an intact older build: updated, the older kept as previous", describe(r));
  const hn = home();
  run(local, { home: hn, env: { CURL_DO: "file:" + good.file } });
  r = run(localOlder, { home: hn, args: ["auto"], env: { CURL_DO: "file:" + older.file } });
  check(r.code === 15 && last(r) === "kept" && downloads(r) === 0 && link(hn, "current") === target(V, good.sum),
    "auto pinned to an older build, a newer one current: kept, never a downgrade", describe(r));
  const hs = home();
  const localOther = pinnedTo(other.sum, goodArm.sum);
  run(localOther, { home: hs, env: { CURL_DO: "file:" + other.file } });
  r = auto({ home: hs });
  check(r.code === 15 && downloads(r) === 0 && link(hs, "current") === target(V, other.sum),
    "auto, the same version built otherwise: kept (a repin is the press's)", describe(r));
  // Busy: another install holds the lock; nothing fetched, then the winner seen.
  const hb = home();
  fs.mkdirSync(eroot(hb), { recursive: true });
  const holder = spawn(REAL.flock, [path.join(eroot(hb), ".lock"), REAL.sleep, "3"]);
  spawnSync(REAL.sleep, ["0.5"]);
  r = auto({ home: hb });
  check(r.code === 12 && last(r) === "busy" && downloads(r) === 0 && !claimed(hb), "auto while another install runs: busy, nothing fetched or claimed", describe(r));
  spawnSync(REAL.sleep, ["3"]);
  holder.kill();
  run(local, { home: hb, env: { CURL_DO: "file:" + good.file } });
  r = auto({ home: hb });
  check(r.code === 3 && downloads(r) === 0, "and after the winner installed it: up to date, no second download", describe(r));
  // The press: never held back by auto's rules.
  r = run(local, { env: { CURL_DO: "file:" + good.file, FAKE_ROUTE4: "" } });
  check(r.code === 0, "a press with no route still tries (the person asked)", describe(r));
  const u = run(local, { args: ["auto", "x"] });
  check(u.code === 2 && last(u) === "usage", "auto takes nothing after it", describe(u));
  // Order in the script: the decision under the lock, the network and the
  // claim right before the transfer.
  const at = (x) => SOURCE.indexOf(x);
  check(at("flock -n 9") > 0 && at('if [ "$mode" = auto ]; then') > at("flock -n 9")
    && at("[ \"$mode\" = auto ] && { net_guard; claim; }") > at('if [ "$mode" = auto ]; then')
    && at("stage downloading") > at("[ \"$mode\" = auto ] && { net_guard; claim; }"),
    "auto decides under the lock, then checks the network and claims, then downloads");
}
// ---- a reload never ends a download: the worker in its own session --------------------------------
// Astra's regression at the script's level: A spawns its install (`spawn
// auto`); the transfer is held on a gate; A's waiter is killed and its pipes
// closed, as a reload destroys the Service; B finds no engine to run
// (bin/agent exits 127) and its own `auto` finds the lock held (12); the
// gate opens; A's worker finishes alone and leaves its result; B's next
// `auto` is up to date, and `progress` says what happened. One download.
{
  const h = home();
  const logs = fs.mkdtempSync(path.join(root, "logs-"));
  const gate = path.join(root, "gate-" + n);
  const count = path.join(logs, "all-calls");
  const env = { PATH: stubs + ":" + tools, HOME: h, STUB_LOG: logs, ENGINE_MARK: path.join(logs, "ran"),
    CURL_DO: "gate:" + gate + ":" + good.file, CURL_COUNT: count };
  const a = spawn(REAL.sh, [local, "spawn", "auto"], { env, stdio: ["pipe", "pipe", "pipe"] });
  const wait = (cond, ms) => { const end = Date.now() + ms; while (!cond() && Date.now() < end) spawnSync(REAL.sleep, ["0.1"]); return cond(); };
  const progress = () => {
    const r = spawnSync(REAL.sh, [local, "progress"], { env, encoding: "utf8" });
    return (r.stdout || "").split("\n").filter(Boolean);
  };
  check(wait(() => progress().includes("stage downloading"), 10000), "spawn: the worker runs, and says its stage", JSON.stringify(progress()));
  check(progress().includes("running yes"), "progress: running while the lock is held");
  // The Service goes: its waiter killed, its pipes closed.
  a.stdout.destroy(); a.stderr.destroy(); a.stdin.destroy();
  a.kill("SIGKILL");
  spawnSync(REAL.sleep, ["0.5"]);
  check(progress().includes("running yes"), "the waiter killed: the worker still runs and holds the lock", JSON.stringify(progress()));
  // B: nothing to run yet, and its own auto finds the lock held.
  const b127 = spawnSync(REAL.sh, [AGENT, "engine", "--version"], { env, encoding: "utf8" });
  check(b127.status === 127, "B's launch finds no engine: 127", b127.status);
  let r = run(local, { home: h, args: ["auto"], env: { CURL_DO: "file:" + good.file, CURL_COUNT: count } });
  check(r.code === 12 && r.calls === 0, "B's auto while A's worker holds the lock: busy, nothing fetched", describe(r));
  // The gate opens: A's worker finishes alone.
  fs.writeFileSync(gate, "go");
  check(wait(() => progress().includes("running no"), 15000), "A's worker finishes", JSON.stringify(progress()));
  check(progress().includes("last 0 done") && link(h, "current") === target(V, good.sum), "and leaves its result, the engine current",
    JSON.stringify(progress()) + " " + link(h, "current"));
  r = run(local, { home: h, args: ["auto"], env: { CURL_DO: "file:" + good.file, CURL_COUNT: count } });
  check(r.code === 3 && r.calls === 0, "B looks again: up to date, nothing fetched", describe(r));
  check(progress().includes("last 0 done") && progress().includes("current yes"),
    "and the last result is still the install's, with an engine current", JSON.stringify(progress()));
  const b = spawnSync(REAL.sh, [AGENT, "engine", "--version"], { env, encoding: "utf8" });
  check(b.status === 0 && /^Nexthop /.test(b.stdout), "and B's launch now finds the engine", b.status + " " + b.stdout);
  const calls = fs.existsSync(count) ? fs.readFileSync(count, "utf8").split("\n").filter(Boolean).length : 0;
  check(calls === 1, "one transfer in all", calls);
  check(!progress().some((l) => /^stage /.test(l)), "no stage once it is over");
}
// An install killed outright (its whole group, the transfer too) leaves its
// stage file behind: it is the lock that says whether one runs, never the
// file.
{
  const h = home();
  const logs = fs.mkdtempSync(path.join(root, "logs-"));
  const gate = path.join(root, "gate-k-" + n);
  const env = { PATH: stubs + ":" + tools, HOME: h, STUB_LOG: logs, ENGINE_MARK: path.join(logs, "ran"), CURL_DO: "gate:" + gate + ":" + good.file };
  const w = spawn(REAL.sh, [local, "auto"], { env, stdio: "ignore", detached: true });
  const progress = () => (spawnSync(REAL.sh, [local, "progress"], { env, encoding: "utf8" }).stdout || "").split("\n").filter(Boolean);
  const until = Date.now() + 10000;
  while (!progress().includes("stage downloading") && Date.now() < until) spawnSync(REAL.sleep, ["0.05"]);
  process.kill(-w.pid, "SIGKILL");
  const end = Date.now() + 5000;
  while (progress().includes("running yes") && Date.now() < end) spawnSync(REAL.sleep, ["0.05"]);
  check(fs.existsSync(path.join(eroot(h), ".stage")), "killed outright: its stage file is left behind");
  check(progress().includes("running no") && !progress().some((l) => /^stage /.test(l)),
    "and progress says none runs, with no stage: the lock decides, not the file", JSON.stringify(progress()));
  fs.writeFileSync(gate, "go");
}
// The same, the gate opening before B's lock: B's auto is up to date straight away.
{
  const h = home();
  const logs = fs.mkdtempSync(path.join(root, "logs-"));
  const gate = path.join(root, "gate2-" + n);
  const env = { PATH: stubs + ":" + tools, HOME: h, STUB_LOG: logs, ENGINE_MARK: path.join(logs, "ran"), CURL_DO: "gate:" + gate + ":" + good.file };
  const a = spawn(REAL.sh, [local, "spawn", "auto"], { env, stdio: ["pipe", "pipe", "pipe"] });
  spawnSync(REAL.sleep, ["0.8"]);
  a.stdout.destroy(); a.stderr.destroy(); a.kill("SIGKILL");
  fs.writeFileSync(gate, "go");
  const end = Date.now() + 15000;
  while (link(h, "current") === null && Date.now() < end) spawnSync(REAL.sleep, ["0.1"]);
  spawnSync(REAL.sleep, ["0.3"]);
  const r = run(local, { home: h, args: ["auto"], env: { CURL_DO: "file:" + good.file } });
  check(r.code === 3 && r.calls === 0, "the winner done before B's lock: up to date, nothing fetched", describe(r));
}
// A mismatch in the detached worker: its result is the mismatch, and the
// next auto has nothing to fetch by itself.
{
  const h = home();
  const logs = fs.mkdtempSync(path.join(root, "logs-"));
  const env = { PATH: stubs + ":" + tools, HOME: h, STUB_LOG: logs, ENGINE_MARK: path.join(logs, "ran"), CURL_DO: "file:" + other.file };
  const w = spawnSync(REAL.sh, [local, "spawn", "auto"], { env, encoding: "utf8" });
  check(w.status === 6 && w.stdout === "", "spawn: the waiter returns the worker's exit, and prints nothing (its output is isolated)", w.status + " " + JSON.stringify(w.stdout));
  const p = spawnSync(REAL.sh, [local, "progress"], { env, encoding: "utf8" }).stdout;
  check(/last 6 checksum-mismatch/.test(p), "progress: the mismatch is the last result", p);
  const r = run(local, { home: h, args: ["auto"], env: { CURL_DO: "file:" + good.file } });
  check(r.code === 16 && r.calls === 0, "and auto after it: tried", describe(r));
  const p2 = spawnSync(REAL.sh, [local, "progress"], { env, encoding: "utf8" }).stdout;
  check(/last 6 checksum-mismatch/.test(p2) && /current no/.test(p2),
    "a run that only looked (tried) leaves the failure before it as the last result; nothing current", p2);
  const busyRun = (() => {
    const hh = home();
    fs.mkdirSync(eroot(hh), { recursive: true });
    fs.writeFileSync(path.join(eroot(hh), ".result"), "0 done\n");
    fs.writeFileSync(path.join(eroot(hh), ".stage"), "downloading\n");
    const holder = spawn(REAL.flock, [path.join(eroot(hh), ".lock"), REAL.sleep, "2"]);
    spawnSync(REAL.sleep, ["0.4"]);
    const x = run(local, { home: hh, args: ["auto"] });
    holder.kill();
    const st = path.join(eroot(hh), ".stage");
    return { x, result: fs.readFileSync(path.join(eroot(hh), ".result"), "utf8"), stage: fs.existsSync(st) ? fs.readFileSync(st, "utf8") : null };
  })();
  check(busyRun.x.code === 12 && busyRun.result === "0 done\n", "a busy run leaves the winner's result as it was", JSON.stringify(busyRun.result));
  check(busyRun.stage === "downloading\n", "and the stage of the install under way", JSON.stringify(busyRun.stage));
  const u = run(local, { args: ["spawn", "now"] });
  check(u.code === 2, "spawn takes auto or press", describe(u));
}

// ---- progress <pid>: the build that engine runs, against current ------------------------------
{
  const hh = home();
  // The stand-in engine: a copy of node waiting, not of sleep. A multicall
  // coreutils (uutils, Ubuntu 26.04's) picks its tool by its own file name,
  // so `sleep` copied as nexthop-engine exits at once and there is no
  // process left to look at.
  const real = fs.realpathSync(process.execPath);
  const WAIT = ["-e", "setTimeout(() => {}, 30000)"];
  const mk = (v, sum) => {
    const d = path.join(eroot(hh), "versions", `${v}-${sum}`);
    fs.mkdirSync(d, { recursive: true });
    const f = path.join(d, "nexthop-engine");
    // A link where the file system allows one (no 100 MB copy; and never
    // a chmod through it, which would touch node itself), else a copy.
    try { fs.linkSync(real, f); } catch (_) { fs.copyFileSync(real, f); fs.chmodSync(f, 0o755); }
    return target(v, sum);
  };
  const a = mk(V, good.sum), b = mk("0.1.97", older.sum);
  const cur = path.join(eroot(hh), "current");
  fs.symlinkSync(a, cur);
  const prog = (args) => (spawnSync(REAL.sh, [local, "progress"].concat(args), { env: { PATH: tools, HOME: hh }, encoding: "utf8" }).stdout || "")
    .split("\n").filter(Boolean);
  const e = spawn(path.join(eroot(hh), a), WAIT);
  const q = spawn(real, WAIT);
  const until = Date.now() + 5000;
  while (!prog([String(e.pid)]).includes("engine current") && Date.now() < until) spawnSync(REAL.sleep, ["0.05"]);
  check(prog([String(e.pid)]).includes("engine current"), "progress <pid>: the engine runs the current build", JSON.stringify(prog([String(e.pid)])));
  fs.unlinkSync(cur);
  fs.symlinkSync(b, cur);
  check(prog([String(e.pid)]).includes("engine other"), "progress <pid>: current moved on under it: another build", JSON.stringify(prog([String(e.pid)])));
  check(prog([String(q.pid)]).includes("engine unknown"), "progress <pid>: a process not run from the versions cannot be told");
  check(!prog([]).some((l) => /^engine /.test(l)), "progress with no pid says nothing of an engine");
  e.kill("SIGKILL"); q.kill("SIGKILL");
  spawnSync(REAL.sleep, ["0.2"]);
  check(prog([String(e.pid)]).includes("engine unknown"), "progress <pid>: a process gone cannot be told");
  check(prog([]).length > 0 && fs.readdirSync(eroot(hh)).sort().join(",") === "current,versions", "progress creates nothing",
    fs.readdirSync(eroot(hh)).join(","));
  for (const bad of [["12x"], ["-1"], [""], ["1", "2"]]) {
    const r = run(local, { home: hh, args: ["progress"].concat(bad) });
    check(r.code === 2, "progress takes one number at most: " + JSON.stringify(bad), describe(r));
  }
}

// ---- removed while it downloads: nothing put in place ------------------------------------------
// A transfer held on a gate, run as the Service runs it, with its exit
// code written down: the plugin removed (its copy of the script gone), or
// the engine's folder removed and made again by another install.
{
  const held = (removeIt) => {
    const d = fs.mkdtempSync(path.join(root, "plugin-"));
    const script = path.join(d, "install-engine");
    fs.copyFileSync(local, script);
    const hh = home();
    const logs = fs.mkdtempSync(path.join(root, "logs-"));
    const gate = path.join(logs, "gate");
    const codeFile = path.join(logs, "code");
    const env = { PATH: stubs + ":" + tools, HOME: hh, STUB_LOG: logs, ENGINE_MARK: path.join(logs, "ran"),
      CURL_DO: "gate:" + gate + ":" + good.file };
    spawn(REAL.sh, ["-c", 'sh "$0" auto; echo $? > "$1"', script, codeFile], { env, stdio: "ignore" });
    const prog = () => (spawnSync(REAL.sh, [local, "progress"], { env, encoding: "utf8" }).stdout || "");
    const until = Date.now() + 10000;
    while (!/stage downloading/.test(prog()) && Date.now() < until) spawnSync(REAL.sleep, ["0.05"]);
    removeIt(script, hh);
    fs.writeFileSync(gate, "go");
    const end = Date.now() + 15000;
    while (!fs.existsSync(codeFile) && Date.now() < end) spawnSync(REAL.sleep, ["0.05"]);
    return { code: fs.existsSync(codeFile) ? Number(fs.readFileSync(codeFile, "utf8")) : null, home: hh };
  };
  let r = held((script) => fs.unlinkSync(script));
  check(r.code === 17 && link(r.home, "current") === null && versionsIn(r.home).length === 0 && strays(r.home).length === 0,
    "the plugin removed during the download: removed, nothing put in place, nothing left", r.code + " " + snapshot(r.home));
  // Made again by another install, with the same build of its own in it.
  const theirs = (hh) => path.join(eroot(hh), "versions", `${V}-${good.sum}`, "nexthop-engine");
  r = held((script, hh) => {
    fs.rmSync(eroot(hh), { recursive: true, force: true });
    fs.mkdirSync(path.dirname(theirs(hh)), { recursive: true });
    fs.writeFileSync(path.join(eroot(hh), ".lock"), "");
    fs.writeFileSync(theirs(hh), "theirs");
  });
  check(r.code === 17 && fs.readdirSync(eroot(r.home)).sort().join(",") === ".lock,versions"
    && fs.existsSync(theirs(r.home)) && fs.readFileSync(theirs(r.home), "utf8") === "theirs",
    "the folder removed and made again: removed, and the new folder untouched", r.code + " " + fs.readdirSync(eroot(r.home)).join(","));
  r = held((script, hh) => fs.rmSync(eroot(hh), { recursive: true, force: true }));
  check(r.code !== 0 && !fs.existsSync(eroot(r.home)), "the folder removed: never made again by the install", r.code);
}
// The folder removed and made again by another install in the last
// moment before this one is put in place (the served engine does it as it
// is started to say its version): this run's lock is no longer the
// folder's, and the other install's build is not touched.
{
  const file = path.join(root, "engine-recreator");
  fs.writeFileSync(file, "#!" + REAL.sh + "\n"
    + 'case "$1" in --version)\n'
    + '  r=$HOME/.local/share/nexthop-engine\n'
    + '  rm -rf "$r"; mkdir -p "$r/versions/$THEIRS"; : > "$r/.lock"; printf theirs > "$r/versions/$THEIRS/nexthop-engine"\n'
    + `  printf '%s\\n' "Nexthop ${V} (protocol 1, spec 1.3.5) recreator"; exit 0 ;; esac\n`, { mode: 0o644 });
  const sum = spawnSync(REAL.sha256sum, [file], { encoding: "utf8" }).stdout.split(" ")[0];
  const script = pinnedTo(sum, goodArm.sum);
  const r = run(script, { args: ["auto"], env: { CURL_DO: "file:" + file, THEIRS: `${V}-${sum}` } });
  const theirs = path.join(eroot(r.home), "versions", `${V}-${sum}`, "nexthop-engine");
  check(r.code === 17 && fs.existsSync(theirs) && fs.readFileSync(theirs, "utf8") === "theirs"
    && fs.readdirSync(eroot(r.home)).sort().join(",") === ".lock,versions",
    "made again just before it is put in place: removed, the other install's build untouched, nothing written there",
    describe(r) + " " + fs.readdirSync(eroot(r.home)).join(","));
}

// ---- a file that cannot be run is never made current ---------------------------------------------
{
  // An intact older engine runs; the pinned bytes are there, not executable.
  const prep = () => {
    const hh = home();
    run(localOlder, { home: hh, env: { CURL_DO: "file:" + older.file } });
    const d = path.join(eroot(hh), "versions", `${V}-${good.sum}`);
    fs.mkdirSync(d, { recursive: true });
    fs.copyFileSync(good.file, path.join(d, "nexthop-engine"));
    fs.chmodSync(path.join(d, "nexthop-engine"), 0o644);
    return hh;
  };
  let hh = prep();
  let r = run(local, { home: hh, args: ["auto"], env: { FAKE_ROUTE4: "" } });
  check(r.code === 14 && last(r) === "repair" && link(hh, "current") === target("0.1.97", older.sum) && r.calls === 0,
    "auto: pinned bytes that cannot be run: repair, the working engine left current", describe(r));
  const next = spawnSync(REAL.sh, [AGENT, "engine", "--version"], { env: { PATH: tools, HOME: hh }, encoding: "utf8" });
  check(next.status === 0 && /0\.1\.97/.test(next.stdout), "and the next launch runs the working one", next.status + " " + next.stdout);
  r = run(local, { home: hh });
  check(r.code === 0 && link(hh, "current") === target(V, good.sum)
    && (fs.statSync(path.join(eroot(hh), target(V, good.sum))).mode & 0o111) !== 0 && r.calls === 0,
    "a press: made executable again and current, nothing fetched", describe(r));
  const after = spawnSync(REAL.sh, [AGENT, "engine", "--version"], { env: { PATH: tools, HOME: hh }, encoding: "utf8" });
  check(after.status === 0 && new RegExp(V.replace(/\./g, "\\.")).test(after.stdout), "and the next launch runs it", after.status + " " + after.stdout);
  // The pinned build current but not executable: a press restores it, never "up to date" for ever.
  hh = home();
  run(local, { home: hh, env: { CURL_DO: "file:" + good.file } });
  fs.chmodSync(path.join(eroot(hh), target(V, good.sum)), 0o644);
  r = run(local, { home: hh });
  check(r.code === 0 && (fs.statSync(path.join(eroot(hh), target(V, good.sum))).mode & 0o111) !== 0,
    "a press on a current engine that cannot be run: made executable again", describe(r));
  r = run(local, { home: hh });
  check(r.code === 3, "then up to date", describe(r));
}
// A version that is not three numbers is never compared: kept.
{
  const hh = home();
  const d = path.join(eroot(hh), "versions", `0.1.97.5-${older.sum}`);
  fs.mkdirSync(d, { recursive: true });
  fs.copyFileSync(older.file, path.join(d, "nexthop-engine"));
  fs.chmodSync(path.join(d, "nexthop-engine"), 0o755);
  fs.symlinkSync(`versions/0.1.97.5-${older.sum}/nexthop-engine`, path.join(eroot(hh), "current"));
  const r = run(local, { home: hh, args: ["auto"], env: { CURL_DO: "file:" + good.file } });
  check(r.code === 15 && r.calls === 0, "auto: an installed version that is not three numbers is kept, never compared", describe(r));
  const s2 = SOURCE.slice(SOURCE.indexOf("triple() {"), SOURCE.indexOf("older() {"));
  check(/\*\[!0-9\.\]\*/.test(s2) && /older\(\) \{\s*triple "\$1" && triple "\$2" \|\| return 1/.test(SOURCE), "both versions validated before comparing");
}

// Two automatic runs at once (two shells): one download between them.
{
  const h = home();
  const logsA = fs.mkdtempSync(path.join(root, "logs-")), logsB = fs.mkdtempSync(path.join(root, "logs-"));
  const env = (logs) => ({ PATH: stubs + ":" + tools, HOME: h, STUB_LOG: logs, ENGINE_MARK: path.join(logs, "ran"),
    CURL_DO: "file:" + good.file });
  const a = spawn(REAL.sh, [local, "auto"], { env: env(logsA) });
  const b = spawn(REAL.sh, [local, "auto"], { env: env(logsB) });
  let left = 2;
  const codes = [];
  const done = () => {
    const n = [logsA, logsB].filter((l) => fs.existsSync(path.join(l, "curl.args"))).length;
    check(n === 1, "two automatic runs at once: one download between them", "downloads " + n + ", exits " + codes.join(","));
    check(link(h, "current") === target(V, good.sum), "and the engine installed");
  };
  for (const c of [a, b]) c.on("exit", (code) => { codes.push(code); if (--left === 0) done(); });
}

// ---- the panel's table is the script's ------------------------------------------------------------
{
  const src = require("./ui").read("agent.js");
  const names = ["INSTALL_STAGES", "INSTALL_EXITS", "installStage", "installOutcome", "installFound",
    "installStageWords", "installWords", "engineStatus", "engineBehind"];
  const A = new Function(src + "\nreturn {" + names.map((x) => x + ": " + x).join(", ") + "};")();
  const said = {};
  for (const m of SOURCE.matchAll(/\bfinish (\d+) "?([a-z-]+)"?(?=\s)/g)) said[m[1]] = m[2];
  for (const k of Object.keys(said))
    check(A.INSTALL_EXITS[k] === said[k], `table: exit ${k} is ${said[k]} in both`, String(A.INSTALL_EXITS[k]));
  for (const k of Object.keys(A.INSTALL_EXITS))
    check(said[k] === A.INSTALL_EXITS[k], `table: agent.js's exit ${k} is one the script uses`);
  for (const s of A.INSTALL_STAGES) {
    check(new RegExp("(say|stage) " + s + "\\b").test(SOURCE), `table: the script says the stage ${s}`);
    check(A.installStage(s + "\n") === s && A.installStageWords(s) !== "", `table: ${s} has words`);
  }
  check(A.installStage("done") === "" && A.installStage("x".repeat(9999)) === "", "table: a result is no stage");
  check(A.installOutcome(42) === "failed" && A.installOutcome(null) === "failed", "table: an unknown code is failed");
  check(A.installFound("done") && A.installFound("up-to-date") && !A.installFound("failed"),
    "table: the engine is (re)started after done and up-to-date only");
  const generic = A.installWords("failed");
  for (const w of Object.values(A.INSTALL_EXITS))
    if (w !== "failed" && w !== "usage")
      check(A.installWords(w) && A.installWords(w) !== generic, `table: ${w} has words of its own`);
  const a64 = "a".repeat(64), b64 = "b".repeat(64);
  const st = A.engineStatus("pinned 0.1.98\npinned-sha256 " + a64 + "\ninstalled 0.1.97\ninstalled-sha256 " + b64 + "\n");
  check(st.pinned === "0.1.98" && st.installed === "0.1.97" && st.pinnedSha === a64 && st.installedSha === b64
    && A.engineBehind(st), "status: an older version is behind");
  check(!A.engineBehind(A.engineStatus(`pinned 0.1.98\npinned-sha256 ${a64}\ninstalled 0.1.98\ninstalled-sha256 ${a64}`)),
    "status: the pinned build is current");
  check(A.engineBehind(A.engineStatus(`pinned 0.1.98\npinned-sha256 ${a64}\ninstalled 0.1.98\ninstalled-sha256 ${b64}`)),
    "status: another build of the same version is behind (the pin changed)");
  check(!A.engineBehind(A.engineStatus(`pinned 0.1.98\npinned-sha256 ${a64}\ninstalled 0.1.99\ninstalled-sha256 ${b64}`)),
    "status: a newer version is never offered a downgrade");
  check(A.engineStatus("installed-sha256 ../../etc").installedSha === "", "status: a digest is 64 hex or nothing");
  check(!A.engineBehind(A.engineStatus("pinned none\ninstalled 0.1.98")), "status: unpinned is never behind");
  check(A.engineStatus("pinned none\ninstalled none").installed === "", "status: none");
  check(A.engineStatus("installed ../../x y").installed === "", "status: junk refused");
}

// ---- only a press runs it --------------------------------------------------------------------------
{
  const UI = require("./ui");
  const qml = UI.files.filter((f) => f.endsWith(".qml"));
  const calls = [];
  const refs = [];
  for (const f of qml) {
    const lines = UI.read(f).split("\n");
    lines.forEach((l, i) => {
      if (/\binstallEngine\s*\(/.test(l) && !/function installEngine\s*\(/.test(l)) calls.push(`${f}:${i + 1}: ${l.trim()}`);
      if (/install-engine/.test(l) && !/objectName/.test(l) && !/^\s*\/\//.test(l)) refs.push(`${f}:${i + 1}: ${l.trim()}`);
    });
  }
  // A press is the card's (calling the bar's installEngine, which hands it
  // to the Service); the Service installs, the bar only asks the status.
  check(calls.length >= 1 && calls.every((c) => /^AgentCard\.qml:\d+: onActivated:/.test(c)
      || /^BarWidget\.qml:\d+: if \(root\.session && typeof root\.session\.installEngine === "function"\) root\.session\.installEngine\(\)/.test(c)),
    "press: only the card's buttons call it, through the Service", JSON.stringify(calls));
  const installs = refs.filter((r) => !/"status"/.test(r));
  check(installs.length >= 1 && installs.every((r) => /^Session\.qml:/.test(r)), "press: the Service alone installs", JSON.stringify(refs));
  check(refs.filter((r) => /"status"/.test(r)).every((r) => /^BarWidget\.qml:/.test(r)), "press: status asked from the bar entry only");
  const card = UI.read("AgentCard.qml");
  check(/TapHandler \{\s*enabled: button\.active\s*onTapped: button\.activated\(\)/.test(card),
    "press: the button acts on a tap only");
  const panel = UI.read("Panel.qml");
  const ipc = panel.slice(panel.indexOf("IpcHandler"));
  check(!/install/i.test(ipc.slice(0, ipc.indexOf("\n  }") + 1)), "press: no IPC command installs");
}

if (failures) {
  console.error(`${failures} of ${checks} install-engine checks failed`);
  process.exit(1);
}
console.log(`install_engine ok — ${checks} checks over ${n} homes`
  + (shipsUnpinned ? " (UNPINNED: allowed by NEXTHOP_ALLOW_UNPINNED; red without it)" : ""));
