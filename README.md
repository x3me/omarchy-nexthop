# Nexthop

**Is it your Wi-Fi, or your ISP? Know before you reboot anything.**

Nexthop sits in your [Omarchy](https://omarchy.org) bar and watches both
halves of your connection — this machine to the router, and the router to
the internet. When things feel slow, one glance tells you which side of
the router owns the problem.

![Nexthop panel](preview.png)

**Since 0.3.0 Nexthop has its own engine.** The measuring is done by
`nexthop-engine`: [HopSense](https://github.com/x3me/hopsense)'s open-source
agent (MIT or Apache-2.0) built under Nexthop's name, one program that runs
as your user and keeps its history on this computer, unenrolled by default:
it sends its readings nowhere unless someone enrols it from a terminal.
Enabling the plugin installs it (about 10 MB, once), runs it while your
desktop runs, and reads it through its local, versioned interface. The plugin
itself ships no binary, so what the marketplace reviews is QML, plain
JavaScript and six short shell scripts; what the engine is, does and
contacts is in [Its engine](#its-engine).

## Why you'd want it

- **An answer, not a graph.** One 0–100 score in the bar, colour-coded.
  Green means stop worrying. When it drops, the panel says why — in the
  words you'd use to a person: responsiveness, reliability, speed.
- **"Is it me or is it them", settled.** The Overview draws your laptop,
  your router and the internet with a live latency number on each leg,
  and three minutes of each drawn into the line between them.
- **Proof your ISP can't wave away.** Every outage is logged with its
  start, duration and which side failed. *Copy report* puts the
  plain-text summary a support desk asks for on your clipboard.
- **It sees what you can't.** A router kicking your laptop off Wi-Fi (with
  the 802.11 reason it gave), an access point renegotiating to a crawl, the
  3 a.m. outage that was over before breakfast — all in the log.
- **Speed answers without speed tests.** Small speed checks keep the speed
  score honest; the big saturating test runs only when you ask.

## It won't get in your way

- **No root, ever.** No elevated privileges, no capabilities, no packet
  capture. The engine runs as your user and reads what any process may read.
- **You won't feel it.** On the laptop it was measured on, side by side with
  Nexthop's old engine: about 0.6 % of one CPU core and 29 MB of memory,
  where the old engine took 4.4 % and 38 MB plus two helpers.
- **It doesn't clog your line.** The probes are pings and payload-free
  handshakes; the speed check moves at most a few tens of MB and runs
  about once an hour, never over your own traffic, never on a phone's
  hotspot unless you say so. Nothing saturates your connection unless you
  press the button for the peak test.
- **Private by default.** The engine is unenrolled: what it measures stays
  on your machine, with no account, cloud or telemetry, unless someone enrols
  it from a terminal (`enrol`). If Nexthop reads HopSense instead, HopSense's
  own enrolment applies: an enrolled HopSense uploads to its service. Even
  your own IP is shown masked, so
  a screenshot of the panel is safe to post. The plugin's own contact with
  the outside world is asking, once a day, the repository you installed it
  from whether a newer version exists (the Settings tab, the cog, turns that
  off), and the engine's download from hopsense.net: the build this plugin
  pins, asked for by its SHA-256, once when Nexthop is enabled (and again
  when a newer Nexthop pins a newer build), or when you press *Install
  Nexthop's engine*, *Install engine again* or *Update engine*. What the
  engine contacts is in [Its engine](#its-engine).

## Made for Omarchy

Nexthop is not a ported app — it is built for this desktop. It follows
your theme automatically, uses the shell's own type and spacing, and
opens instantly from the bar like every other panel. It is MIT-licensed,
built in the open, and shaped by community feedback — the masked WAN
address on the Overview came from a reader's suggestion the day after
launch.

## Install

**Enabling Nexthop downloads its engine (about 10 MB) from hopsense.net and
runs it as your user. No account; readings stay here.** (A HopSense you
already run is read instead, and keeps its own account and uploads.)

```bash
omarchy plugin add https://github.com/x3me/omarchy-nexthop.git --enable
```

That is all: the first time your desktop shell loads Nexthop, it fetches
the one engine build this plugin pins, checks it against its SHA-256 before
it is used, installs it for your user with no root, and starts it; the
first reading arrives a few seconds later. The panel shows each step
(*Downloading Nexthop's engine · about 10 MB*, *Checking the download*,
*Installing*, *Waiting for first reading*), then once what was installed,
where from, and how to turn it off or remove it, behind an (i). From then
on the plugin starts the engine with your desktop.

It downloads once: a failed download, or one that did not match its digest,
is not tried again by itself, and the panel offers *Install Nexthop's
engine* with the reason. With no network it waits, and looks again after
1, 5 and 30 minutes, then every 30. A
damaged engine is never replaced by itself either: the panel offers
*Install engine again*. To stop it, disable or remove the plugin (below).

The download runs on its own, so a reload of the shell while it runs (a
theme change, another plugin added) does not cut it short: the shell that
comes back shows it under way and starts the engine when it is done.
Disabled meanwhile, it finishes and nothing starts the engine until
Nexthop is enabled again; removed meanwhile (and not added back before
it ends), nothing is put in place. If the engine it replaces still works
and the new one cannot be fetched (no network, a failed download), the
working one goes on measuring.

If you already run [HopSense](https://hopsense.net) itself, Nexthop reads
it instead and installs nothing: one of the two measures at a time
(below). That is decided as your desktop shell starts; a HopSense started
later finds Nexthop's engine giving way to it. A HopSense you have
connected to a service goes on sending its readings there, as before:
Nexthop only reads them. Nexthop needs HopSense 0.1.96 or later.

Requirements: `wl-copy` for *Copy report*, `git` for the daily update
notice, and `curl` and `sha256sum` for the engine's install. All are on a
stock Omarchy.

| Latency, by leg | Speed |
|---|---|
| ![Latency tab](docs/latency.png) | ![Speed tab](docs/speed.png) |

| Wi-Fi | Applications |
|---|---|
| ![Wi-Fi tab](docs/wifi.png) | ![Apps tab](docs/apps.png) |

The event log, naming who did what — including the router that kicks:

![Events tab](docs/events.png)

## Its engine

What the plugin puts on your computer, and everything it does with it.

- **The program.** One executable, `nexthop-engine`, for x86_64 or 64-bit
  ARM Linux: HopSense's agent from
  [github.com/x3me/hopsense](https://github.com/x3me/hopsense), built
  with Nexthop's name and a state folder of its own, headless (no tray
  icon, no window), with no updater and no service to connect to.
  `bin/install-engine` names the version and each build's SHA-256.
- **The download.** When Nexthop is enabled and finds no engine (once a
  pinned build: a claim beside the versions, written before the transfer,
  keeps it from being fetched by itself again, through reloads, other
  shells and logins), when a newer Nexthop pins a newer build than the
  intact one you have, and on your press: from
  `https://hopsense.net/updates/assets/<sha256>`, HTTPS only, at most
  64 MB, into a private folder, checked against the pinned digest before
  it is used for anything, then started once to say its version. A file
  that does not match is deleted and nothing changes. No pipe into a
  shell, no root, no package manager. Its file is checked again against
  the digest its folder is named by each time it is started to measure,
  and before anything else runs it (the panel's readings too, hashed
  once and then known by the file's identity and times); one that does
  not match (a disk error, a file changed) is never run, for anything,
  and the panel offers *Install engine again*.
- **Where it goes.** `~/.local/share/nexthop-engine/`:
  `versions/<version>-<sha256>/nexthop-engine`, with `current` (the one
  that runs) and `previous` (the one before, kept). Its history and
  settings are in `~/.local/state/nexthop-engine/`, its live readings in
  `$XDG_RUNTIME_DIR/nexthop-engine/`. Nothing is written anywhere else: no
  systemd unit, no autostart entry, no desktop file.
- **How it runs.** The plugin's service starts `nexthop-engine run
  --headless` as its own child when your desktop shell starts, starts it
  again if it stops (waiting longer each time), and the shell stops it when
  the shell stops. A reload of the shell (a theme change) leaves a gap of a
  few seconds. It gives way to HopSense by itself: it does not start while
  HopSense's agent holds its lock, and, running, it looks once a minute
  and before every speed check or peak test, so both may measure for up
  to a minute after HopSense starts; then it stops and the panel offers
  *Use HopSense*. The plugin never stops it for that. It is bound to the
  shell's life (`--with-parent --parent-pid <the shell's pid>`): if the
  shell is killed outright, even before the engine has looked, the engine
  stops by itself. One left behind by an older engine is found by its
  identity and stopped at the next start; one the plugin cannot stop is
  named in the panel, not retried for ever. An engine too old for those
  options is not started again and again: it is updated to the pinned
  build, as when the pin moves (below).
- **What it contacts.** What HopSense's agent contacts, as its own
  [EGRESS.md](https://github.com/x3me/hopsense/blob/main/EGRESS.md) lists
  (the probes, the hourly speed check, the peak test when you ask), less
  everything to do with updates. Unenrolled, as it is installed, it sends
  no readings and nothing about you anywhere.
- **Updates.** Only when a newer Nexthop pins a newer engine: the plugin
  then fetches it by itself, the same checked download, once, while the
  engine you have keeps running (offline too), and starts the new one. A
  newer engine, or one built otherwise, is kept as it is; a failed update
  keeps the engine you had, and the panel offers *Update engine*.
- **Removing it.** `omarchy plugin remove io.github.x3me.nexthop` stops it
  with the plugin (disabling the plugin does too). The engine and its
  history stay in their two folders until you delete them, which is a
  second, optional step, safe only once nothing uses them: see
  [Remove](#remove). Not before: a running engine holds a lock in its
  state folder, an install holds one in the engine's, and removing a
  folder under either would let a second one start beside it.
- **From source instead.** Build HopSense's agent from its public
  repository at the commit exported for that release, with
  `HOPSENSE_BRAND=nexthop-engine`, as HopSense's own build notes describe,
  and put the binary in a `versions/<version>-<sha256>/` folder with
  `current` pointing at it.

## Coming from Nexthop 0.2

**Still seeing WAITING FOR DAEMON?** Run `omarchy restart shell` or sign out
and back in, then open Nexthop. (The update to 0.3.0 left the shell running
0.2's panel until then; the update to 0.3.1 takes effect at once.)

**Before you update:** the update installs Nexthop's engine by itself
(about 10 MB) once 0.2's `nexthopd` has stopped, and your history so far
stays where it is, separate from the new engine's. If 0.2's speed checks
were off, the engine's regular speed-check interval is set to 24 hours,
its longest; it still checks on its first run, after a move to another
network or Wi-Fi band, and again to confirm a low result. That is carried
on an update straight from 0.2. An update that went through 0.3.0, 0.3.1
or 0.3.2 carried your settings then, without it, and the interval stays
as it is now: set it in the Settings tab.

The first time the new plugin runs:

- **The old engine stops.** `nexthopd`, the Python daemon Nexthop used to
  run, is stopped if it still runs from the plugin's folder, and waited for
  until it has exited; the optional systemd unit, if you installed it, is
  turned off. Each is identified by its owner, its exact command line and
  its folder, never by name. The unit file stays where you put it; delete
  `~/.config/systemd/user/nexthopd.service` if you like. A `nexthopd` you
  run from a checkout of your own is left alone; while it holds 0.2's lock
  (one for your account, whichever folder it runs from; asked by trying
  that lock, never only from the kernel's list of locks), the new engine
  does not start and no removal of 0.2's history is offered, and the panel
  says so. Stop it, and the engine starts within a minute.
- **History starts fresh, and the old one is left alone.** The new engine
  keeps its own in `~/.local/state/nexthop-engine/`; Nexthop 0.2's stays in
  `~/.local/state/nexthop/`, untouched (its rows cannot make the
  per-network fingerprint the engine keys Reliability and speed on). The
  panel says so once, with the one command that removes it, by its exact
  path.
- **The measurements you had stay on.** Per-app traffic, timing as your apps
  see it, the peak test and why the Wi-Fi dropped are the engine's
  *modules*; the plugin turns them on in its name, once, and says so in the
  panel. It never turns one on over your own choice: a module you turned
  off stays off through every update.
- **Your settings move where they now apply.** Your plan speed, and the
  speed check's interval if 0.2's checks were on, are carried into the
  engine's own settings once, where it has none of its own, and from then
  on live there (the Settings tab writes them). Checks on a phone's hotspot or
  a metered link stay off until you turn them on in Settings: 0.2's choices
  are not taken as consent to them. A HopSense you already run keeps its
  own settings: no 0.2 settings are imported into it (Nexthop still turns
  its modules on there, in its own name, and hides HopSense's own icon, as
  below).
- **Left behind, harmlessly:** 0.2's live readings in
  `$XDG_RUNTIME_DIR/nexthop/` (memory only, gone at the next boot) and
  Python's `nexthopd/__pycache__/` in the plugin's folder (files git
  ignores; `rm -r ~/.config/omarchy/plugins/io.github.x3me.nexthop/nexthopd`
  removes them).
- **Access point names** now come from the engine's `access-points.csv`,
  the same format as Nexthop's inventory:

  ```bash
  cp ~/.config/nexthop/bssid_to_ap_inventory.csv ~/.local/state/nexthop-engine/access-points.csv
  ```

**With HopSense.** If HopSense's own agent is running when your desktop
starts, Nexthop reads HopSense instead, says so in the panel header and in
Settings, and installs and runs nothing. It does not switch between the two on
its own: if HopSense stops or is removed, the panel offers *Use Nexthop's
engine*; if HopSense starts while the engine runs, the engine finds it within
a minute (sooner if a speed check was due) and stops itself, and the panel
offers *Use HopSense*. Each keeps its own history and
settings. With HopSense 0.1.97 or later its own tray icon is hidden in
Nexthop's name while this widget is on the bar, said once, with *Show it*.

### What is not there any more

The plugin hides what the engine does not have, rather than drawing an
element that never fills:

- when it reads HopSense 0.1.96, the Events tab's strips of the last 24
  hours and the last 7 days (that agent keeps no index per minute or per
  hour), and Settings' alerts;
- the bufferbloat grade from the peak test (the engine's peak test keeps
  no round trips; *While you were using it* on the Latency tab is its own
  load window);
- the session totals beside the live throughput, the access point's
  address, and the peak test's server;
- the 7 days as one figure a day: the strip is the hours themselves, the
  median of each hour's minutes, faint where under half of them had one;
- the settings for the internet anchor, the probe interval, the speed-test
  engine, how long history is kept, the throughput window and turning the
  speed check off. Notifications are the engine's, switched in Settings.

## Updating

```bash
omarchy plugin update io.github.x3me.nexthop
```

It shows you what changed before applying it. Nexthop checks once a day
whether a newer version is published and puts a small mark beside the
verdict in the panel header; it never installs anything itself. The engine
has no updater of its own: when a newer Nexthop pins a newer engine, the
panel says so and offers *Update engine*. When Nexthop reads HopSense,
HopSense updates itself, and the same mark says when a newer one is out.

If the update refuses to apply, you probably edited a file in the plugin
yourself:

```bash
git -C ~/.config/omarchy/plugins/io.github.x3me.nexthop status --short   # see what you changed
git -C ~/.config/omarchy/plugins/io.github.x3me.nexthop checkout -- Panel.qml
omarchy plugin update io.github.x3me.nexthop
```

## Using it

- **Bar widget**: the index, the lag figure, or just the icon (Settings,
  *Bar shows*). Colour is the verdict; during an outage it shows how long
  you've been down, and "measuring…" while the agent has scored no minute
  in the last hour, as on a first start. Click opens the panel;
  middle-click asks for a speed check, marked beside the figure while it
  runs, then done, reused or failed (on a phone's hotspot, or with checks
  allowed on metered links, it opens the panel with the check's cost and
  waits for your press there).
- **Panel tabs**: Overview (is it me or is it them), Latency (5 minutes to
  7 days, per-leg stats, the instruments, latency while in use), Speed (the
  speed checks and the last peak test), Wi-Fi (the local leg in detail,
  airtime, link events), Apps (who is using the connection), Events (what
  happened, the index over the day and the week, Copy report), and a Settings
  cog: whose history and settings these are, the measurements, the speed
  check and alerts, and the plugin's own update notice. Arrow keys or 1–6
  switch tabs.
- **Speed check and peak test**: the Overview's *Speed check* runs the
  ordinary check that feeds Speed, up to the engine's own figure (44 MB on
  a desktop); the Speed tab's *Peak test* saturates the line, its cost
  beside it (up to 400 MB down and 200 MB up a press). Never both at once.
- **IPC**: `omarchy-shell io.github.x3me.nexthop toggle | speedTest |
  showTab Latency` (`speedTest` is the speed check, as the middle click)
- **Scripts**: the engine's own commands print the same documents the
  plugin reads: `~/.local/share/nexthop-engine/current stream live`,
  `query --window 24h`, `events`, `tests`.

## What it measures

All of it is the engine's, which is HopSense's agent, described in full in
[its design notes](https://github.com/x3me/hopsense/tree/main/design):

- **Two-leg latency.** Probes to your gateway and to a small pool of
  internet instruments (ICMP, TCP handshakes), the two steadiest of which
  feed the score; the leg past the router is measured by paired probes
  where the machine allows it.
- **Lag** — one number for how the connection feels, folding latency,
  jitter and packet loss, reported as best / typical / worst.
- **An experience index (0–100)** from Responsiveness, Reliability (a day
  watched on the network you are on) and Speed (the speed checks of the
  last three hours on this network and Wi-Fi band, against the line's own
  normal). The plan speed you type is shown beside it, never scored.
- **The peak test, on demand only**: about ten seconds each way, at most
  400 MB down and 200 MB up a press, three an hour and 1.5 GB a day, never
  on a phone's hotspot. It never feeds the score.
- **Wi-Fi health**: signal, band and channel, rates, the station's retry,
  failure and beacon-loss counters, and every change of access point with
  who ended the association and why.
- **Per-application traffic and timing as your apps see it**, from the
  system's table of TCP connections, with no packet capture; QUIC and UDP
  shown as their own unattributed remainder.
- **Outages, failing name lookups, sign-in pages, VPNs** (drawn as a fourth
  stop, never charged to your ISP) and part of the internet not answering.

## How it works

The plugin is a reader with a supervisor. At each desktop start its
service chooses, once, what it reads for that session: HopSense if its
agent is installed and running, else Nexthop's engine, which it then runs,
installing it first when there is none (`install-engine auto`, below).
Every call names that choice, and only a press changes it. One `stream
live` process feeds the bar and the panel: the engine prints a versioned
document (local-v1) each time its reading changes, about every two seconds
while it is read. The half hour of five-second points (`recent`) is added
only while the open panel draws a chart from it, and the programs (`apps`)
only while the Apps tab is open, because each makes the engine do work for
nobody once the panel is closed. History comes from short commands
(`query`, `events`, `tests`), and every write is one of the engine's own
commands (`modules on|off`, `settings set`, `peak`), and *Speed check* is
asked of its own MCP server over a pipe (`mcp`, the `run_speed_check` tool,
by a client the panel starts on your press and that ends with the answer),
which leaves its own request for the engine. The shell never opens a file
of the engine's.

Seven scripts in `bin/`, each plain POSIX sh:

| script | what it does |
|---|---|
| `bin/agent` | runs the session's source, `engine` (`~/.local/share/nexthop-engine/current`) or `hopsense` (your own `hopsense-agent`), with fixed arguments, or exits 127 when that one is not there; never the other instead; the engine only when its file is the build its folder names (else 65, nothing run), hashed at each `run` and otherwise once |
| `bin/install-engine` | `spawn auto` from the plugin's service at each desktop start: decides under its lock (no engine at all: installs; an intact older build: updates; anything else is left for a press), waits with no network, and fetches a pinned build by itself once ever; `spawn press` on a press of *Install Nexthop's engine*, *Install engine again* or *Update engine*: downloads the one engine it pins, by its SHA-256, with curl over HTTPS into a private folder, checks it before it is used, and makes it current by one rename, keeping the one before. Either runs in a session of its own, holding its lock to the end, so a reload of the shell does not end it; it starts nothing. `progress` says whether an install runs, its stage and its last result (and, given the engine's pid, whether it runs the current build), for the service; `status` says what is pinned and installed, and whether the installed file is intact |
| `bin/nexthop-retire` | stops Nexthop 0.2's `nexthopd` and turns off its unit, by identity, waits until it has exited, then tries 0.2's own lock with a shared, non-blocking flock (exit 1 if one would not stop, or the lock is still held, cannot be tried, or cannot be proven absent: no engine starts until neither is so); run at every shell start, and finds nothing once done |
| `bin/hopsense-running` | says whether HopSense's agent holds its own lock (through `bin/lock-held`) |
| `bin/lock-held` | names the pid holding a lock file, from the kernel's table of locks, taking nothing, creating nothing, following no link (a listing can miss a lock, so its `free` is never taken as proof where it matters) |
| `bin/engine-orphans` | after the engine found its own lock held: names the holder, and stops one a killed shell left behind, by identity |
| `bin/nexthop-update-check` | asks the repository you installed from whether a newer Nexthop exists (`git ls-remote`, read-only); once a day |

## Remove

```bash
omarchy plugin remove io.github.x3me.nexthop       # the plugin; the engine stops with it
```

That leaves the engine and its history in two folders. Deleting them is a
second step, optional, and only once nothing uses them: an install under
way holds the engine folder's lock until it ends (its download is cut off
at 15 minutes; checking and placing it take seconds more), and the engine
holds its own until it has stopped. Wait for both, then delete:

```bash
flock ~/.local/share/nexthop-engine/.lock true                # waits for an install under way
while pgrep -u "$USER" -x nexthop-engine >/dev/null; do sleep 1; done   # waits for the engine to stop
rm -r ~/.local/share/nexthop-engine ~/.local/state/nexthop-engine        # the engine and its history
```

Its live readings, in `$XDG_RUNTIME_DIR/nexthop-engine/`, are in memory
only and go at the next boot (or `rm -r "$XDG_RUNTIME_DIR/nexthop-engine"`
after the wait above).

Remove the plugin first: while Nexthop is enabled, an engine folder
removed under it is installed again at the next desktop start.

Nexthop 0.2's history stays in `~/.local/state/nexthop/`; delete that folder
if you want nothing left behind. HopSense, if you also run it, is its own:
`hopsense-agent uninstall`.

## Development

```bash
for t in test/*.js; do node "$t"; done     # mapping, contract, scripts, geometry
omarchy plugin validate .
```

The QML and JavaScript live in a folder named for the release that last
changed them (`ui033/`, since 0.3.3), and both of the manifest's entry points name it:
the shell reuses a component it has compiled at the same URL, so a release
that changes the UI moves it to a fresh folder, or `omarchy plugin update`
leaves the old code running until the shell restarts. The tests read their
sources from the manifest's folder (`test/ui.js`).

`test/fixtures/local-v1/` holds the local interface's own conformance
documents from HopSense's repository, so the plugin is tested against what
the agent is held to. Design mockups live in `design/` as the source
artboards of the project's design canvas.

## License

MIT © [Extreme Labs](https://github.com/x3me)
