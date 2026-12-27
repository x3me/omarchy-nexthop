# Nexthop

**Is it your Wi-Fi, or your ISP? Know before you reboot anything.**

Nexthop sits in your [Omarchy](https://omarchy.org) bar and watches both
halves of your connection — this machine to the router, and the router to
the internet. When things feel slow, one glance tells you which side of
the router owns the problem.

![Nexthop panel](preview.png)

**Since 0.3.0 Nexthop runs on HopSense's engine.** The measuring is done by
[HopSense](https://github.com/x3me/hopsense)'s agent, `hopsense-agent`: open
source (MIT or Apache-2.0), running as your user, keeping its history on
this computer. Nexthop is the bar entry and the panel you already know,
reading the agent's local, versioned interface. The plugin itself measures
nothing and ships no binary, so what the marketplace reviews is QML, plain
JavaScript and four short shell scripts.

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
  capture. The agent runs as your user and reads what any process may read.
- **You won't feel it.** On the laptop it was measured on, side by side with
  Nexthop's old engine: about 0.6 % of one CPU core and 29 MB of memory,
  where the old engine took 4.4 % and 38 MB plus two helpers.
- **It doesn't clog your line.** The probes are pings and payload-free
  handshakes; the speed check moves at most a few tens of MB and runs
  about once an hour, never over your own traffic, never on a phone's
  hotspot unless you say so. Nothing saturates your connection unless you
  press the button.
- **Private by construction.** Everything it measures stays on your machine
  — no account, no cloud, no telemetry. Even your own IP is shown masked, so
  a screenshot of the panel is safe to post. The plugin's own contact with
  the outside world is asking, once a day, the repository you installed it
  from whether a newer version exists (the Setup tab, the cog, turns that
  off), and, only when you press *Install HopSense*, one download from
  hopsense.net: the release this plugin pins, asked for by its SHA-256.
  What the agent contacts is listed in its own repository.

## Made for Omarchy

Nexthop is not a ported app — it is built for this desktop. It follows
your theme automatically, uses the shell's own type and spacing, and
opens instantly from the bar like every other panel. It is MIT-licensed,
built in the open, and shaped by community feedback — the masked WAN
address on the Overview came from a reader's suggestion the day after
launch.

## Install

```bash
omarchy plugin add https://github.com/x3me/omarchy-nexthop.git --enable
```

Then open the panel and press **Install HopSense**. HopSense's agent does
the measuring, and that one press installs it: the release this plugin
pins (about 9 MB from hopsense.net), checked against its SHA-256 before
anything in it is opened, installed for your user with no root and no
account, and connected to no service. Nothing runs until you press it.
From then on the agent keeps itself up to date from HopSense's signed
releases, so the pinned version is only the first. To do it by hand
instead, follow **[hopsense.net/omarchy](https://hopsense.net/omarchy)**;
the panel links there too, with the agent's source. Nexthop needs
HopSense 0.1.96 or later; an older agent is told to update, and an agent
whose format this plugin does not read asks for the plugin to be updated.
With HopSense 0.1.97 or later the Events tab also shows the index over
the last day and week, and Setup has HopSense's desktop alerts and, on
Linux, a switch for HopSense's own bar icon; on 0.1.96 those are not
shown.

Requirements beyond HopSense: `wl-copy` for *Copy report*, `git` for the
daily update notice, and `curl`, `tar` and `sha256sum` for the install
button. All are on a stock Omarchy.

| Latency, by leg | Speed |
|---|---|
| ![Latency tab](docs/latency.png) | ![Speed tab](docs/speed.png) |

| Wi-Fi | Applications |
|---|---|
| ![Wi-Fi tab](docs/wifi.png) | ![Apps tab](docs/apps.png) |

The event log, naming who did what — including the router that kicks:

![Events tab](docs/events.png)

## Coming from Nexthop 0.2

Updating to 0.3.0 changes what does the measuring, not what you see. The
first time the new plugin runs:

- **The old engine stops.** `nexthopd`, the Python daemon Nexthop used to
  run, is stopped if it still runs from the plugin's folder, and the
  optional systemd unit, if you installed it, is turned off. Each is
  identified by its owner, its exact command line and its folder, never by
  name. The unit file stays where you put it; delete
  `~/.config/systemd/user/nexthopd.service` if you like.
- **History starts fresh.** HopSense's history is its own, and Nexthop's is
  not carried over: its rows cannot make the per-network fingerprint
  HopSense keys Reliability and speed on. Your old history stays on disk, in
  `~/.local/state/nexthop/`. Delete that folder if you want nothing left
  behind.
- **The measurements you had stay on.** Per-app traffic, timing as your apps
  see it, the peak test and why the Wi-Fi dropped are HopSense *modules*;
  the plugin turns them on in its name, once, and says so in the panel. It
  never turns one on over your own choice: a module you turned off, here or
  in HopSense, stays off through every update.
- **One icon on the bar.** With HopSense 0.1.97 or later, HopSense's own
  tray icon is hidden in Nexthop's name while this widget is on the bar,
  unless you chose otherwise; it comes back by itself five minutes after the
  widget stops reading. The panel says so once, with *Show it*, and Setup
  has the switch.
- **Your settings move where they now apply.** Your plan speed, the speed
  check's interval and the hotspot choice are carried into HopSense's own
  settings once, where it has none of its own, and from then on live there
  (the Setup tab writes them).
- **Access point names** now come from HopSense's `access-points.csv`, the
  same format as Nexthop's inventory:

  ```bash
  cp ~/.config/nexthop/bssid_to_ap_inventory.csv ~/.local/state/hopsense/access-points.csv
  ```

The panel shows this once, with what the switch saved on the machine it
was measured on.

### What is not there any more

The plugin hides what HopSense does not have, rather than drawing an
element that never fills:

- on HopSense 0.1.96, the Events tab's strips of the last 24 hours and the
  last 7 days (that agent keeps no index per minute or per hour; 0.1.97
  does, and the strips come back), and Setup's switches for HopSense's
  alerts and its own bar icon (0.1.97 says their state);
- the bufferbloat grade from the peak test (HopSense's peak test keeps no
  round trips; *While you were using it* on the Latency tab is the agent's
  own load window);
- the session totals beside the live throughput, the access point's
  address, and the peak test's server;
- the 7 days as one figure a day: the strip is the hours themselves, the
  median of each hour's minutes, faint where under half of them had one;
- the settings for the internet anchor, the probe interval, the speed-test
  engine, how long history is kept, the throughput window and turning the
  speed check off. Notifications are HopSense's own, switched in Setup
  (0.1.97 and later).

## Updating

```bash
omarchy plugin update io.github.x3me.nexthop
```

It shows you what changed before applying it. Nexthop checks once a day
whether a newer version is published and puts a small mark beside the
verdict in the panel header; it never installs anything itself. HopSense's
agent updates itself from signed releases, and the same mark says when a
newer one is available (`hopsense-agent updates off` stops that).

If the update refuses to apply, you probably edited a file in the plugin
yourself:

```bash
git -C ~/.config/omarchy/plugins/io.github.x3me.nexthop status --short   # see what you changed
git -C ~/.config/omarchy/plugins/io.github.x3me.nexthop checkout -- Panel.qml
omarchy plugin update io.github.x3me.nexthop
```

## Using it

- **Bar widget**: the index, the lag figure, or just the icon
  (`displayMode` on the widget's entry in `~/.config/omarchy/shell.json`).
  Colour is the verdict; during an outage it shows how long you've been
  down. Click opens the panel, middle-click runs a peak test.
- **Panel tabs**: Overview (is it me or is it them), Latency (5 minutes to
  7 days, per-leg stats, the instruments, latency while in use), Speed (the
  speed checks and the last peak test), Wi-Fi (the local leg in detail,
  airtime, link events), Apps (who is using the connection), Events (what
  happened, the index over the day and the week, Copy report), and a Setup
  cog: HopSense's measurements, speed check and alerts, its own bar icon,
  and the plugin's own update notice. Arrow keys or 1–6 switch tabs.
- **IPC**: `omarchy-shell io.github.x3me.nexthop toggle | speedTest |
  showTab Latency`
- **Scripts**: HopSense's own commands print the same documents the plugin
  reads: `hopsense-agent stream live`, `query --window 24h`, `events`,
  `tests`.

## What it measures

All of it is HopSense's agent's, described in full in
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

The plugin is a reader. One `hopsense-agent stream live` process feeds the
bar and the panel: the agent prints a versioned document (local-v1) each
time its reading changes, about every two seconds while it is read. The
half hour of five-second points (`recent`) is added only while the open
panel draws a chart from it, and the programs (`apps`) only while the Apps
tab is open, because each makes the agent do work for nobody once the
panel is closed. History comes from short commands (`query`, `events`,
`tests`), and every write is one of the agent's own commands (`modules
on|off`, `settings set`, `peak`). The shell never opens a file of the
agent's.

Four scripts in `bin/`, each plain POSIX sh:

| script | what it does |
|---|---|
| `bin/agent` | runs your own `hopsense-agent` (from `PATH`, else `~/.local/bin`) with fixed arguments, or exits 127 when there is none |
| `bin/nexthop-retire` | stops Nexthop 0.2's `nexthopd` and turns off its unit, by identity; run at every shell start, and finds nothing once done |
| `bin/nexthop-update-check` | asks the repository you installed from whether a newer Nexthop exists (`git ls-remote`, read-only); once a day |
| `bin/install-hopsense` | on a press of *Install HopSense* only: downloads the one HopSense release it pins, by its SHA-256, with curl over HTTPS into a private folder, checks it before anything in it is opened, and installs it for your user |

## Remove

```bash
omarchy plugin remove io.github.x3me.nexthop
hopsense-agent uninstall     # HopSense too, if you no longer want it
```

Nexthop 0.2's history stays in `~/.local/state/nexthop/`; delete that folder
if you want nothing left behind.

## Development

```bash
for t in test/*.js; do node "$t"; done     # mapping, contract, scripts, geometry
omarchy plugin validate .
```

`test/fixtures/local-v1/` holds the local interface's own conformance
documents from HopSense's repository, so the plugin is tested against what
the agent is held to. Design mockups live in `design/` as the source
artboards of the project's design canvas.

## License

MIT © [Extreme Labs](https://github.com/x3me)
