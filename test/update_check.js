// bin/nexthop-update-check against real git repositories, no mocks: a bare
// origin, the plugin's checkout cloned from it, and a second clone that
// publishes. Ported from 0.2.74's test_update.py, case for case.

const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawnSync } = require("child_process");

const SCRIPT = path.join(__dirname, "..", "bin", "nexthop-update-check");
if (spawnSync("sh", ["-c", "command -v git"]).status !== 0) {
  console.log("update check skipped (no git)");
  process.exit(0);
}

const base = fs.mkdtempSync(path.join(os.tmpdir(), "nexthop-update-"));
const emptyConfig = path.join(base, "gitconfig");
fs.writeFileSync(emptyConfig, "");
// Nobody's own git settings (a signing key, a hook path) reach these repos.
const env = Object.assign({}, process.env, {
  GIT_CONFIG_GLOBAL: emptyConfig, GIT_CONFIG_NOSYSTEM: "1",
  GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.invalid",
  GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.invalid",
});

function git(cwd, ...args) {
  const r = spawnSync("git", args, { cwd, env, encoding: "utf8" });
  if (r.status !== 0) throw new Error("git " + args.join(" ") + ": " + r.stderr);
  return r.stdout.trim();
}
function commit(dir, name) {
  fs.writeFileSync(path.join(dir, name), name);
  git(dir, "add", name);
  git(dir, "commit", "-q", "-m", name);
}
function check(dir) {
  const r = spawnSync("sh", [SCRIPT, dir], { env, encoding: "utf8" });
  if (r.status !== 0) throw new Error("exit " + r.status + ": " + r.stderr);
  return r.stdout.trim();
}
function equal(actual, expected, label) {
  if (actual !== expected) throw new Error(label + ": got " + actual + ", want " + expected);
}

try {
  const origin = path.join(base, "origin.git");
  git(base, "init", "-q", "--bare", origin);
  const pub = path.join(base, "publisher");
  git(base, "clone", "-q", origin, pub);
  commit(pub, "a");
  git(pub, "push", "-q", "origin", "HEAD");

  const plugin = path.join(base, "plugins", "io.github.x3me.nexthop");
  fs.mkdirSync(path.dirname(plugin));
  git(base, "clone", "-q", origin, plugin);

  equal(check(plugin), "current", "at origin's HEAD");

  commit(pub, "b");
  git(pub, "push", "-q", "origin", "HEAD");
  equal(check(plugin), "behind", "origin moved and nothing was fetched");

  // `omarchy plugin update` fetches before it shows its diff: a person who
  // said "not now" holds origin's commit and is still behind it.
  git(plugin, "fetch", "-q", "origin");
  equal(check(plugin), "behind", "fetched, declined, still behind");

  git(plugin, "merge", "-q", "--ff-only", "FETCH_HEAD");
  equal(check(plugin), "current", "updated");

  commit(plugin, "local");
  equal(check(plugin), "ahead", "a developer's checkout is never nagged");

  commit(pub, "c");
  git(pub, "push", "-q", "origin", "HEAD");
  git(plugin, "fetch", "-q", "origin");
  equal(check(plugin), "diverged", "neither contains the other");

  // A copy-install with no .git of its own, inside a home that is itself a
  // checkout (dotfiles): never compared with, or contacting, that remote.
  const home = path.join(base, "home");
  git(base, "clone", "-q", origin, home);
  const copy = path.join(home, ".config", "omarchy", "plugins", "io.github.x3me.nexthop");
  fs.mkdirSync(copy, { recursive: true });
  equal(check(copy), "unknown", "no .git of its own: unknown, never the dotfiles' answer");

  // An origin that does not answer.
  git(plugin, "remote", "set-url", "origin", path.join(base, "gone.git"));
  equal(check(plugin), "unknown", "origin unreachable");

  // A folder that does not exist.
  equal(check(path.join(base, "nowhere")), "unknown", "no folder");

  console.log("update check ok — current, behind (fetched or not), ahead, diverged, unknown");
} catch (e) {
  console.error(e.message);
  process.exitCode = 1;
} finally {
  fs.rmSync(base, { recursive: true, force: true });
}
