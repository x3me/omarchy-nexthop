// bin/install-hopsense: one pinned release, checked before anything in it
// is opened, installed only on a person's press.
//
// The script runs for real, in sh, with the real tar, gzip, sha256sum and
// mktemp, on a PATH that holds nothing else: curl, uname, df and id are
// stand-ins first on it, so nothing here reaches the network, and a
// HopSense installed on the machine running the test is never found. Each
// run gets a fresh home and runtime folder. The releases served are made
// here: a copy of the script pinned to their digests stands in for the
// real pin on the paths that need a match, and the real script, given the
// same files, must refuse every one.
//
// Also held here: the pin is the one in the brief, written as constants no
// environment can move; the order (checked, then unpacked, then put in
// place); one download, by digest, HTTPS only; the exit table the panel
// reads (agent.js) equals the script's; and only a press in the card's
// button calls it.

const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawnSync } = require("child_process");

const REPO = path.join(__dirname, "..");
const SCRIPT = path.join(REPO, "bin", "install-hopsense");
const SOURCE = fs.readFileSync(SCRIPT, "utf8");

// The release this plugin pins (HopSense 0.1.97's Linux archives). A bump
// changes the script and this, together.
const PINNED = {
  version: "0.1.97",
  x86_64: "642aeacd7f3edd62990da58fa5ca626b8d15ac4644c244b2ed8b4fc286e313fa",
  aarch64: "381ffa2835ce65b68201b79cb5a2af434f6bc130a17901737832f3f5a4e9855d",
};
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

// ---- the folders -----------------------------------------------------------------
const root = fs.mkdtempSync(path.join(os.tmpdir(), "nexthop-install-"));
process.on("exit", () => fs.rmSync(root, { recursive: true, force: true }));

// The real tools, one link each, in a folder that is the whole PATH; the
// second lacks sha256sum.
const NEEDED = ["sh", "cat", "cp", "mv", "rm", "mkdir", "chmod", "ls", "tar", "gzip",
  "sha256sum", "mktemp", "env", "dirname", "basename", "head", "cut", "tr", "sed",
  "grep", "stat", "sleep", "install", "find", "wc", "df", "id", "touch", "uname"];
const REAL = {};
for (const t of NEEDED) {
  REAL[t] = which(t);
  if (!REAL[t]) { console.log(`install skipped (no ${t} here)`); process.exit(0); }
}
function toolDir(name, without) {
  const d = path.join(root, name);
  fs.mkdirSync(d);
  for (const t of NEEDED) if (t !== without) fs.symlinkSync(REAL[t], path.join(d, t));
  return d;
}
const tools = toolDir("tools", null);
const toolsNoSha = toolDir("tools-no-sha", "sha256sum");

// Stand-ins, first on PATH. Each writes what it was asked into $STUB_LOG.
const stubs = path.join(root, "stubs");
fs.mkdirSync(stubs);
const stub = (name, body) =>
  fs.writeFileSync(path.join(stubs, name), "#!" + REAL.sh + "\n" + body, { mode: 0o755 });
stub("curl", `
for a in "$@"; do printf '%s\\n' "$a"; done > "$STUB_LOG/curl.args"
out=""; prev=""
for a in "$@"; do [ "$prev" = "--output" ] && out=$a; prev=$a; done
[ -n "$out" ] && stat -c '%a %n' "$(dirname "$out")" > "$STUB_LOG/curl.dir"
case \${CURL_DO:-} in
  file:*) cp "\${CURL_DO#file:}" "$out" ;;
  exit:*) [ -n "$out" ] && printf 'partial' > "$out"; exit "\${CURL_DO#exit:}" ;;
esac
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
// tar is the real one, after a line saying it was asked.
stub("tar", `printf '%s\\n' "$*" >> "$STUB_LOG/tar.log"\nexec ${REAL.tar} "$@"\n`);

// ---- releases to serve -------------------------------------------------------------
// A release laid out as HopSense's: its install.sh says it ran, and with
// what, in $MARK.
function release(name, top, extra) {
  const d = path.join(root, "build-" + name);
  const t = path.join(d, top);
  fs.mkdirSync(t, { recursive: true });
  fs.writeFileSync(path.join(t, "install.sh"),
    "#!/bin/sh\n{ printf 'ran %s\\n' \"$0\"; printf 'args %s\\n' \"$*\";"
    + " printf 'bin %s\\n' \"${HOPSENSE_BIN_DIR:-}\";"
    + " printf 'installer %s\\n' \"${HOPSENSE_INSTALLER:-}\";"
    + " printf 'server %s\\n' \"${HOPSENSE_SERVER:-}\"; } > \"$MARK\"\n"
    + "mkdir -p \"$HOPSENSE_BIN_DIR\" && cp \"$(dirname \"$0\")/hopsense-agent\" \"$HOPSENSE_BIN_DIR/\"\n",
    { mode: 0o755 });
  fs.writeFileSync(path.join(t, "hopsense-agent"), "#!/bin/sh\necho 'HopSense 0.1.97'\n", { mode: 0o755 });
  fs.writeFileSync(path.join(t, "hopsense-panel"), "#!/bin/sh\nexit 0\n", { mode: 0o755 });
  if (extra) extra(t);
  const file = path.join(root, name + ".tar.gz");
  const r = spawnSync(REAL.tar, ["-czf", file, "-C", d, top]);
  if (r.status !== 0) throw new Error("could not build " + name);
  const sum = spawnSync(REAL.sha256sum, [file], { encoding: "utf8" }).stdout.split(" ")[0];
  return { file, sum };
}
const goodX86 = release("good-x86", "hopsense-0.1.97-linux-x86_64");
const goodArm = release("good-arm", "hopsense-0.1.97-linux-arm64");
// Another release, as if hopsense.net served something else: the same
// layout, its own installer saying it ran.
const other = release("other", "hopsense-0.1.97-linux-x86_64", (t) =>
  fs.appendFileSync(path.join(t, "install.sh"), "echo other >> \"$MARK\"\n"));
// A release with nothing where the installer should be.
const empty = release("empty", "hopsense-0.1.97-linux-x86_64", (t) =>
  fs.rmSync(path.join(t, "install.sh")));

// The script pinned to the releases made here, and nothing else changed.
function pinnedTo(x86, arm) {
  let s = SOURCE;
  if (s.split(PINNED.x86_64).length !== 2 || s.split(PINNED.aarch64).length !== 2)
    throw new Error("the script does not carry each pin exactly once");
  s = s.replace(PINNED.x86_64, x86).replace(PINNED.aarch64, arm);
  const d = fs.mkdtempSync(path.join(root, "pinned-"));
  const p = path.join(d, "install-hopsense");
  fs.writeFileSync(p, s, { mode: 0o755 });
  return p;
}
const local = pinnedTo(goodX86.sum, goodArm.sum);
const localEmpty = pinnedTo(empty.sum, goodArm.sum);

// ---- a run -----------------------------------------------------------------------------
let n = 0;
function run(script, opts) {
  const o = opts || {};
  n++;
  const home = path.join(root, "home-" + n);
  const runtime = path.join(root, "run-" + n);
  const logs = path.join(root, "logs-" + n);
  for (const d of [home, runtime, logs]) fs.mkdirSync(d, { mode: 0o700 });
  if (o.before) o.before({ home, runtime });
  const env = Object.assign({
    PATH: stubs + ":" + tools,
    HOME: home,
    XDG_RUNTIME_DIR: runtime,
    STUB_LOG: logs,
    MARK: path.join(logs, "installed"),
  }, o.env || {});
  for (const k of Object.keys(env)) if (env[k] === null) delete env[k];
  const r = spawnSync(REAL.sh, [script].concat(o.args || []), { env, cwd: home, encoding: "utf8" });
  const read = (f) => (fs.existsSync(path.join(logs, f)) ? fs.readFileSync(path.join(logs, f), "utf8") : null);
  return {
    code: r.status,
    out: (r.stdout || "").split("\n").filter(Boolean),
    err: r.stderr || "",
    home, runtime,
    curlArgs: read("curl.args") === null ? null : read("curl.args").split("\n").filter(Boolean),
    curlDir: read("curl.dir"),
    tar: read("tar.log"),
    installed: read("installed"),
    left: fs.readdirSync(runtime),
  };
}
const describe = (r) => `code ${r.code}, out ${JSON.stringify(r.out)}, err ${JSON.stringify(r.err.trim())}`;
const last = (r) => r.out[r.out.length - 1];
// Nothing is left behind: no private folder, and no folder of Nexthop 0.2's
// (the switch-over note reads ~/.local/state/nexthop as "used Nexthop 0.2").
function leftNothing(r, label) {
  check(r.left.length === 0, label + ": the private folder is removed", JSON.stringify(r.left));
  const cache = path.join(r.home, ".cache");
  const cached = fs.existsSync(cache) ? fs.readdirSync(cache).filter((f) => f.startsWith("nexthop-install")) : [];
  check(cached.length === 0, label + ": nothing left in the cache folder", JSON.stringify(cached));
  check(!fs.existsSync(path.join(r.home, ".local", "state", "nexthop")),
    label + ": no ~/.local/state/nexthop");
}
function notFetched(r, label) {
  check(r.curlArgs === null, label + ": nothing is downloaded", JSON.stringify(r.curlArgs));
  check(r.tar === null, label + ": nothing is unpacked");
  check(r.installed === null, label + ": nothing is run");
}

// ---- the good path ------------------------------------------------------------------------
// HELD 2026-12-28: the step that puts the verified release in place is not
// built; the script stops there with `failed` and says so. Everything
// before it is checked here.
{
  const r = run(local, { env: { CURL_DO: "file:" + goodX86.file } });
  check(JSON.stringify(r.out.slice(0, 3)) === JSON.stringify(["downloading", "checking", "installing"]),
    "good: the stages in order", describe(r));
  check(/install step is not built yet/.test(r.err) && r.code === 1 && last(r) === "failed",
    "good: verified, unpacked and laid out as a release, then the held step", describe(r));
  const a = r.curlArgs || [];
  check(a[0] === "-q", "good: curl reads no ~/.curlrc (-q first)", JSON.stringify(a));
  const after = (flag) => { const i = a.indexOf(flag); return i >= 0 ? a[i + 1] : undefined; };
  check(after("--proto") === "=https" && after("--proto-redir") === "=https",
    "good: HTTPS only, redirects too", JSON.stringify(a));
  check(a.includes("--tlsv1.2") && a.includes("--fail"), "good: TLS 1.2 or later, an HTTP error fails", JSON.stringify(a));
  check(Number(after("--max-filesize")) > 0 && Number(after("--max-filesize")) <= 64 * 1024 * 1024,
    "good: at most 64 MB", after("--max-filesize"));
  check(Number(after("--connect-timeout")) > 0 && Number(after("--max-time")) > 0,
    "good: connect and total timeouts", JSON.stringify(a));
  const urls = a.filter((x) => /^[a-z]+:\/\//.test(x));
  check(urls.length === 1 && urls[0] === ASSETS + goodX86.sum && a[a.length - 1] === urls[0],
    "good: one address, the release by its digest", JSON.stringify(urls));
  const [mode, dir] = (r.curlDir || "").trim().split(" ");
  check(mode === "700" && path.dirname(dir || "") === r.runtime
    && /^nexthop-install\.[A-Za-z0-9]{8}$/.test(path.basename(dir || "")),
    "good: into a fresh private folder in the runtime folder", r.curlDir);
  check((r.tar || "").trim().split("\n").length === 1 && /^-xzf /.test(r.tar || ""),
    "good: unpacked once", r.tar);
  leftNothing(r, "good");
}
// 64-bit ARM, under both of its names.
for (const m of ["aarch64", "arm64"]) {
  const r = run(local, { env: { CURL_DO: "file:" + goodArm.file, FAKE_MACHINE: m } });
  const urls = (r.curlArgs || []).filter((x) => /^https:\/\//.test(x));
  check(urls[0] === ASSETS + goodArm.sum, `${m}: the ARM release's digest`, JSON.stringify(urls));
  check(/install step is not built yet/.test(r.err), `${m}: verified and laid out (the arm64 folder)`, describe(r));
}
// With no runtime folder (a login over SSH), or one that is a link, the
// cache folder takes its place, as privately.
for (const [label, env, before] of [
  ["no runtime folder", { XDG_RUNTIME_DIR: null }, null],
  ["a runtime folder that is a link", {}, ({ runtime }) => {
    fs.rmdirSync(runtime);
    fs.mkdirSync(runtime + "-real", { mode: 0o700 });
    fs.symlinkSync(runtime + "-real", runtime);
  }],
]) {
  const r = run(local, { env: Object.assign({ CURL_DO: "file:" + goodX86.file }, env), before });
  const [mode, dir] = (r.curlDir || "").trim().split(" ");
  check(mode === "700" && path.dirname(dir || "") === path.join(r.home, ".cache"),
    label + ": into a private folder in ~/.cache", r.curlDir);
  const cached = fs.readdirSync(path.join(r.home, ".cache")).filter((f) => f.startsWith("nexthop-install"));
  check(cached.length === 0, label + ": removed after", JSON.stringify(cached));
}
// The environment cannot move the pin, the version or the address.
{
  const r = run(local, { env: {
    CURL_DO: "file:" + other.file, SHA256_X86_64: other.sum, PIN: other.sum,
    VERSION: "9.9.9", ASSETS: "https://elsewhere.example/x", NEED_KB: "0",
  } });
  const urls = (r.curlArgs || []).filter((x) => /^https:\/\//.test(x));
  check(urls[0] === ASSETS + goodX86.sum, "environment: the address stays the pinned one", JSON.stringify(urls));
  check(r.code === 6 && last(r) === "checksum-mismatch" && r.tar === null && r.installed === null,
    "environment: a digest from the environment is not believed", describe(r));
}

// ---- a download that is not the release ------------------------------------------------------
for (const [label, script, served] of [
  ["mismatch", local, other.file],
  ["the shipped pin", SCRIPT, goodX86.file],
  ["the shipped pin, another file", SCRIPT, other.file],
]) {
  const r = run(script, { env: { CURL_DO: "file:" + served } });
  check(r.code === 6 && last(r) === "checksum-mismatch", label + ": refused as a mismatch", describe(r));
  check(JSON.stringify(r.out) === JSON.stringify(["downloading", "checking", "checksum-mismatch"]),
    label + ": never reaches installing", describe(r));
  check(r.tar === null, label + ": nothing extracted", r.tar);
  check(r.installed === null, label + ": nothing run", r.installed);
  check(/deleted, nothing installed/.test(r.err), label + ": says it was deleted", r.err);
  leftNothing(r, label);
}
// Larger than any release: curl stops at the cap (exit 63).
{
  const r = run(local, { env: { CURL_DO: "exit:63" } });
  check(r.code === 6 && last(r) === "checksum-mismatch" && r.tar === null, "over the cap: a mismatch", describe(r));
  leftNothing(r, "over the cap");
}
// Verified, but not laid out as a release: nothing run.
{
  const r = run(localEmpty, { env: { CURL_DO: "file:" + empty.file } });
  check(r.code === 1 && last(r) === "failed" && r.installed === null, "no installer inside: failed, nothing run", describe(r));
  leftNothing(r, "no installer inside");
}

// ---- before anything is downloaded ------------------------------------------------------------
for (const [label, opts, code, word] of [
  ["riscv64", { env: { FAKE_MACHINE: "riscv64" } }, 7, "arch-not-supported"],
  ["a Mac", { env: { FAKE_SYSTEM: "Darwin", FAKE_MACHINE: "arm64" } }, 7, "arch-not-supported"],
  ["an agent in ~/.local/bin", { before: ({ home }) => {
    fs.mkdirSync(path.join(home, ".local", "bin"), { recursive: true });
    fs.writeFileSync(path.join(home, ".local", "bin", "hopsense-agent"), "#!/bin/sh\n", { mode: 0o755 });
  } }, 3, "already-installed"],
  ["an agent on PATH", { env: { PATH: path.join(root, "onpath") + ":" + stubs + ":" + tools }, before: () => {
    fs.mkdirSync(path.join(root, "onpath"), { recursive: true });
    fs.writeFileSync(path.join(root, "onpath", "hopsense-agent"), "#!/bin/sh\n", { mode: 0o755 });
  } }, 3, "already-installed"],
  ["no curl", { env: { PATH: tools } }, 4, "no-curl"],
  ["no sha256sum", { env: { PATH: stubs + ":" + toolsNoSha } }, 10, "no-tool"],
  ["a full disk", { env: { FAKE_DF_KB: "1024" } }, 8, "disk-full"],
  ["an argument", { args: ["--server"] }, 2, "usage"],
  ["root", { env: { FAKE_UID: "0" } }, 1, "failed"],
  ["no home", { env: { HOME: null } }, 1, "failed"],
]) {
  const r = run(local, Object.assign({}, opts, { env: Object.assign({ CURL_DO: "file:" + goodX86.file }, opts.env || {}) }));
  check(r.code === code && JSON.stringify(r.out) === JSON.stringify([word]), label + ": " + word, describe(r));
  notFetched(r, label);
  check(r.left.length === 0, label + ": no private folder made", JSON.stringify(r.left));
}
// A file there that is not a program is no agent.
{
  const r = run(local, { env: { CURL_DO: "file:" + goodX86.file }, before: ({ home }) => {
    fs.mkdirSync(path.join(home, ".local", "bin"), { recursive: true });
    fs.writeFileSync(path.join(home, ".local", "bin", "hopsense-agent"), "not a program", { mode: 0o644 });
  } });
  check(r.out[0] === "downloading", "a non-executable file is not an agent", describe(r));
}

// ---- the download fails ---------------------------------------------------------------------------
for (const [rc, code, word] of [
  [6, 5, "no-network"], [7, 5, "no-network"], [28, 5, "no-network"], [35, 5, "no-network"],
  [56, 5, "no-network"], [60, 5, "no-network"],
  [22, 9, "not-served"], [23, 1, "failed"], [2, 1, "failed"],
]) {
  const r = run(local, { env: { CURL_DO: "exit:" + rc } });
  check(r.code === code && JSON.stringify(r.out) === JSON.stringify(["downloading", word]),
    `curl exit ${rc}: ${word}`, describe(r));
  check(r.tar === null && r.installed === null, `curl exit ${rc}: nothing unpacked or run`);
  leftNothing(r, `curl exit ${rc}`);
}

// ---- the script's text ------------------------------------------------------------------------------
{
  const pin = (name) => {
    const m = SOURCE.match(new RegExp("^readonly " + name + "=([^\\s#]*)$", "m"));
    return m ? m[1] : null;
  };
  check(pin("VERSION") === PINNED.version, "text: the pinned version", pin("VERSION"));
  check(pin("SHA256_X86_64") === PINNED.x86_64, "text: the x86_64 pin, a literal", pin("SHA256_X86_64"));
  check(pin("SHA256_AARCH64") === PINNED.aarch64, "text: the aarch64 pin, a literal", pin("SHA256_AARCH64"));
  check(pin("ASSETS") === ASSETS.replace(/\/$/, ""), "text: the address, a literal", pin("ASSETS"));
  const pins = SOURCE.match(/^\s*PIN=.*$/gm) || [];
  check(JSON.stringify(pins.map((l) => l.trim())) === JSON.stringify(["PIN=$SHA256_X86_64", "PIN=$SHA256_AARCH64"]),
    "text: the pin is only ever one of the two", JSON.stringify(pins));
  // Lines that run something, comments set aside.
  const code = SOURCE.split("\n").map((l) => l.replace(/^\s*#.*$/, "")).join("\n");
  // Run as a command: at a line's start, after ; & or |, or inside $( ).
  const runs = code.split("\n").filter((l) => /(^\s*|[;&|]\s*|\$\(\s*|`\s*)curl\b/.test(l));
  check(runs.length === 1 && /^curl -q /.test(runs[0].trim()), "text: one download", JSON.stringify(runs));
  check((code.match(/https:\/\//g) || []).length === 1, "text: one address in the code");
  const at = (re) => { const m = re.exec(code); return m ? m.index : -1; };
  const verify = at(/\[ "\$got" != "\$PIN" \]/);
  const unpack = at(/\btar -x/);
  const held = at(/install step is not built yet/);
  check(verify > 0 && unpack > verify && held > unpack,
    "text: checked, then unpacked, then put in place", `verify ${verify}, unpack ${unpack}, place ${held}`);
  check(at(/say checking/) < at(/say installing/) && at(/say downloading/) < at(/say checking/),
    "text: the stages in order");
}

// ---- the panel's table is the script's ------------------------------------------------------------
{
  const src = fs.readFileSync(path.join(REPO, "agent.js"), "utf8");
  const names = ["INSTALL_STAGES", "INSTALL_EXITS", "installStage", "installOutcome", "installFound",
    "installStageWords", "installWords"];
  const A = new Function(src + "\nreturn {" + names.map((x) => x + ": " + x).join(", ") + "};")();
  const said = {};
  for (const m of SOURCE.matchAll(/\bfinish (\d+) ([a-z-]+)\b/g)) said[m[1]] = m[2];
  said["0"] = said["0"] || null;
  const scriptCodes = Object.keys(said).filter((k) => said[k]);
  for (const k of scriptCodes)
    check(A.INSTALL_EXITS[k] === said[k], `table: exit ${k} is ${said[k]} in both`, String(A.INSTALL_EXITS[k]));
  for (const k of Object.keys(A.INSTALL_EXITS))
    check(k === "0" || said[k] === A.INSTALL_EXITS[k], `table: agent.js's exit ${k} is one the script uses`);
  check(A.INSTALL_EXITS[0] === "done", "table: 0 is done");
  for (const s of A.INSTALL_STAGES) {
    check(new RegExp("say " + s + "\\b").test(SOURCE), `table: the script says the stage ${s}`);
    check(A.installStage(s + "\n") === s && A.installStageWords(s).endsWith("…"), `table: ${s} has words`);
  }
  check(A.installStage("done") === "" && A.installStage("x".repeat(9999)) === "", "table: a result is no stage");
  check(A.installOutcome(42) === "failed" && A.installOutcome(null) === "failed", "table: an unknown code is failed");
  check(A.installFound("done") && A.installFound("already-installed") && !A.installFound("failed"),
    "table: an agent is looked for after done and already-installed only");
  const generic = A.installWords("failed");
  for (const w of Object.values(A.INSTALL_EXITS)) {
    if (w === "failed" || w === "usage") continue;
    check(A.installWords(w) && A.installWords(w) !== generic, `table: ${w} has words of its own`);
  }
}

// ---- only a press runs it --------------------------------------------------------------------------
{
  const qml = fs.readdirSync(REPO).filter((f) => f.endsWith(".qml"));
  const calls = [];
  const paths = [];
  for (const f of qml) {
    const lines = fs.readFileSync(path.join(REPO, f), "utf8").split("\n");
    lines.forEach((l, i) => {
      if (/installHopSense\s*\(/.test(l) && !/function installHopSense\s*\(/.test(l)) calls.push(`${f}:${i + 1}: ${l.trim()}`);
      if (/install-hopsense/.test(l) && !/objectName/.test(l) && !/^\s*\/\//.test(l)) paths.push(`${f}:${i + 1}`);
    });
  }
  check(calls.length === 1 && /^AgentCard\.qml:\d+: onActivated:/.test(calls[0]),
    "press: the card's button is the one caller", JSON.stringify(calls));
  check(paths.length === 1 && /^BarWidget\.qml:/.test(paths[0]), "press: one process runs the script", JSON.stringify(paths));
  const card = fs.readFileSync(path.join(REPO, "AgentCard.qml"), "utf8");
  check(/TapHandler \{\s*enabled: button\.active\s*onTapped: button\.activated\(\)/.test(card),
    "press: the button acts on a tap only");
  const panel = fs.readFileSync(path.join(REPO, "Panel.qml"), "utf8");
  const ipc = panel.slice(panel.indexOf("IpcHandler"));
  check(!/install/i.test(ipc.slice(0, ipc.indexOf("\n  }") + 1)), "press: no IPC command installs");
}

if (failures) {
  console.error(`${failures} of ${checks} install checks failed`);
  process.exit(1);
}
console.log(`install ok — ${checks} checks over ${n} runs of the script`);
