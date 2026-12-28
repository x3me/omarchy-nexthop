// Nothing pathspark draws may land outside the canvas it was given.
//
// Two geometry defects shipped from this file in one day: the ring on the
// wrong slot (0.2.39) and the ring drawn half outside the right edge
// (0.2.41). Both were invisible to every other check in the battery —
// qmllint does not evaluate it, and the Python suite cannot reach it.
// `draw()` is pure, so a fake 2d context can.
//
// Run by test/test_pathspark.py, which skips when node is absent.

const fs = require("fs");
const path = require("path");

const src = require("./ui").read("pathspark.js");
const Spark = new Function(
  src + "\nreturn { draw: draw, slots: slots, sharedMax: sharedMax, ringAt: ringAt, ringShape: ringShape,"
  + " PAD: PAD, RING_R: RING_R, DOT_R: DOT_R, RING_STROKE: RING_STROKE };")();

function recorder(w, h) {
  const marks = [];
  let lw = 1, cur = null;
  const note = (what, x0, y0, x1, y1) =>
    marks.push({ what, x0, y0, x1, y1 });
  return {
    marks,
    set lineWidth(v) { lw = v; },
    get lineWidth() { return lw; },
    set strokeStyle(v) {}, set fillStyle(v) {},
    set lineJoin(v) {}, set lineCap(v) {}, set globalAlpha(v) {},
    clearRect() {},
    beginPath() { cur = []; },
    moveTo(x, y) { cur.push([x, y]); },
    lineTo(x, y) { cur.push([x, y]); },
    arc(x, y, r) { cur.push(["arc", x, y, r]); },
    stroke() {
      for (const p of cur || []) {
        if (p[0] === "arc") {
          const [, x, y, r] = p;
          note("ring", x - r - lw / 2, y - r - lw / 2,
                       x + r + lw / 2, y + r + lw / 2);
        } else {
          note("line", p[0] - lw / 2, p[1] - lw / 2,
                       p[0] + lw / 2, p[1] + lw / 2);
        }
      }
      cur = null;
    },
    fill() {
      for (const p of cur || []) {
        if (p[0] === "arc") {
          const [, x, y, r] = p;
          note("dot", x - r, y - r, x + r, y + r);
        }
      }
      cur = null;
    },
    fillRect(x, y, rw, rh) { note("bar", x, y, x + rw, y + rh); },
  };
}

const opts = (live) => ({
  max: 50, live,
  colorFor: () => "#9ece6a", downColor: "#f7768e", dimColor: "#565f89",
});

const N = 36;
const cases = {
  "all at the top of the scale": Array(N).fill({ v: 50 }),
  "all at zero": Array(N).fill({ v: 0 }),
  "over the scale max": Array(N).fill({ v: 5000 }),
  "all down": Array(N).fill({ down: true }),
  "all gaps": Array(N).fill(null),
  "newest is down": Array(N).fill({ v: 5 }).map((p, i) =>
    i >= N - 3 ? { down: true } : p),
  "newest is a gap": Array(N).fill({ v: 5 }).map((p, i) =>
    i === N - 1 ? null : p),
  "one lone measured slot": Array(N).fill(null).map((p, i) =>
    i === N - 1 ? { v: 50 } : p),
  "alternating gaps": Array(N).fill(null).map((p, i) =>
    i % 2 ? { v: 50 } : null),
};

let checks = 0, bad = [];
const outside = (w, h, m) => m.x0 < -0.01 || m.y0 < -0.01 || m.x1 > w + 0.01 || m.y1 > h + 0.01;
for (const [w, h] of [[120, 22], [60, 22], [200, 22], [120, 16], [40, 12]]) {
  for (const [name, series] of Object.entries(cases)) {
    // The canvas: the line, the down bars and the newest dot, never a ring
    // (the ring is an item of its own, so the canvas is not painted again
    // for every frame of its pulse).
    const ctx = recorder(w, h);
    Spark.draw(ctx, w, h, series, opts(true));
    for (const m of ctx.marks) {
      checks++;
      if (m.what === "ring") bad.push(`${w}x${h} ${name}: the canvas paints a ring`);
      if (outside(w, h, m))
        bad.push(`${w}x${h} ${name}: ${m.what} spans x[${m.x0.toFixed(2)},${m.x1.toFixed(2)}] `
          + `y[${m.y0.toFixed(2)},${m.y1.toFixed(2)}]`);
    }
    // The ring item, at every point of its pulse and still: inside the
    // canvas wherever the newest mark lands.
    for (const live of [true, false]) {
      const at = Spark.ringAt(w, h, series, opts(live));
      if (!live && at !== null) bad.push(`${w}x${h} ${name}: a ring over data that is not live`);
      if (!at) continue;
      for (const [phase, motion] of [[0, true], [0.25, true], [0.5, true], [0.75, true], [1, true], [0, false]]) {
        const sh = Spark.ringShape(phase, motion);
        const e = sh.r + Spark.RING_STROKE / 2;
        checks++;
        if (outside(w, h, { x0: at.x - e, y0: at.y - e, x1: at.x + e, y1: at.y + e }))
          bad.push(`${w}x${h} ${name} phase=${phase} motion=${motion}: the ring spans `
            + `x[${(at.x - e).toFixed(2)},${(at.x + e).toFixed(2)}] y[${(at.y - e).toFixed(2)},${(at.y + e).toFixed(2)}]`);
      }
    }
  }
}
// Where the ring goes: on the last slot, whatever its kind; on the down bar
// for a down sample; none on a gap. The 0.2.39 defect put it on the last
// measured point instead.
{
  const w = 120, h = 22, o = opts(true);
  const eq = (a, b) => Math.abs(a - b) < 1e-9;
  const want = (what, got, ok) => { checks++; if (!ok) bad.push(`ring: ${what} (${JSON.stringify(got)})`); };
  let r = Spark.ringAt(w, h, cases["newest is down"], o);
  want("a down newest slot is ringed at the down bar, in the down colour", r,
    r && eq(r.x, w - Spark.PAD) && eq(r.y, h - Spark.PAD) && r.color === "#f7768e");
  r = Spark.ringAt(w, h, cases["newest is a gap"], o);
  want("a gap gets no ring", r, r === null);
  r = Spark.ringAt(w, h, cases["all gaps"], o);
  want("nothing measured gets no ring", r, r === null);
  r = Spark.ringAt(w, h, cases["one lone measured slot"], o);
  want("a lone newest point is ringed at the right edge", r, r && eq(r.x, w - Spark.PAD) && r.color === "#9ece6a");
  const still = Spark.ringShape(0.6, false);
  want("still when motion is off", still, still.r === Spark.RING_R && still.alpha === 0.4);
  const a = Spark.ringShape(0, true), b = Spark.ringShape(1, true);
  want("the pulse grows from the dot and fades out", [a, b],
    a.r === Spark.DOT_R && b.r === Spark.RING_R && a.alpha === 0.5 && b.alpha === 0);
}

// PathChain.qml: the canvas is painted again only when what it draws
// changes, and the one animation is the ring item's, stopped with the
// liveness claim (and still when the desktop's motion is off).
{
  const qml = require("./ui").read("PathChain.qml").split("\n").filter((l) => !/^\s*\/\//.test(l)).join("\n");
  const repaints = (qml.match(/on(\w+)Changed: requestPaint\(\)/g) || []).map((m) => m.replace(/: requestPaint\(\)/, ""));
  checks++;
  if (JSON.stringify(repaints) !== JSON.stringify(["onSeriesChanged", "onSparkScaleChanged", "onWidthChanged", "onHeightChanged", "onTonesChanged"]))
    bad.push(`PathChain: the canvas repaints on ${repaints.join(", ")}`);
  // One animation, the ring's, a few pulses and never endless: any running
  // animation has the shell draw every frame (7.4 % of a core on a
  // 3840x2160 screen for an endless pulse of one small item).
  const anims = qml.match(/NumberAnimation[^{]*\{[^}]*\}/g) || [];
  checks++;
  if (anims.length !== 1 || !/target: ring\s+property: "phase"/.test(anims[0])
      || !/loops: 3\b/.test(anims[0]) || /Infinite|running:/.test(anims[0])
      || !/onFinished: ring\.pulsing = false/.test(anims[0]))
    bad.push(`PathChain: the animations are ${JSON.stringify(anims)}`);
  checks++;
  if (!/ring\.pulsing = ring\.visible && ring\.motion\s+if \(ring\.pulsing\) pulse\.start\(\)/.test(qml)
      || !/onVisibleChanged: pulseAgain\(\)/.test(qml) || !/onMotionChanged: pulseAgain\(\)/.test(qml)
      || !/readonly property var shape: Spark\.ringShape\(phase, motion && pulsing\)/.test(qml)
      || /Animation\.Infinite/.test(qml))
    bad.push("PathChain: the ring does not pulse on appearing and then hold still");
  checks++;
  if (!/visible: spark\.visible && spark\.ringPos !== null/.test(qml)
      || !/Spark\.ringAt\(width, height, series, \{\s*max: sparkScale, live: root\.sparkLive/.test(qml))
    bad.push("PathChain: the ring is not placed by Spark.ringAt with the liveness claim");
}

if (!checks) {
  console.error("the harness drew nothing — it is not testing anything");
  process.exit(1);
}
const seen = [...new Set(bad)];
if (seen.length) {
  console.error(`${seen.length} marks outside the canvas:`);
  for (const b of seen.slice(0, 12)) console.error("  " + b);
  process.exit(1);
}
// The tunnel filter: each connector keeps only points measured on its own
// path, and the router leg keeps everything. Points are local-v1 `recent`
// points: round trips in ms, losses in percent.
const mixed = [
  { t: 1, loss_pct: 0, local_ms: 2, internet_ms: 9, wan_ms: 7, vpn: false },
  { t: 2, loss_pct: 0, local_ms: 2, internet_ms: 150, wan_ms: 148, vpn: true },
  { t: 3, loss_pct: 50, local_ms: 2, internet_ms: null, wan_ms: null, vpn: true },
];
const want = (got, exp, what) => {
  if (JSON.stringify(got) !== JSON.stringify(exp)) {
    console.error(`slots ${what}: got ${JSON.stringify(got)}, want ${JSON.stringify(exp)}`);
    process.exit(1);
  }
};
want(Spark.slots(mixed, "wan", 3, true), [null, { v: 148 }, { down: true }], "tunnel");
want(Spark.slots(mixed, "wan", 3, false), [{ v: 7 }, null, null], "line");
want(Spark.slots(mixed, "wan", 3), [{ v: 7 }, { v: 148 }, { down: true }], "unfiltered");
want(Spark.slots(mixed, "local", 3, true), [{ v: 2 }, { v: 2 }, { v: 2 }], "router leg");

// Each leg is judged on its own sends. `loss_pct` pools both, so a bucket
// where only one leg's probes ran is a gap for the other, not an outage.
const legs = [
  { local_ms: null, internet_ms: 8, wan_ms: 6, loss_pct: 0, local_loss_pct: null, internet_loss_pct: 0 },    // router ping absent
  { local_ms: 2, internet_ms: null, wan_ms: null, loss_pct: 0, local_loss_pct: 0, internet_loss_pct: null }, // internet probes absent
  { local_ms: null, internet_ms: null, wan_ms: null, loss_pct: 100, local_loss_pct: 100, internet_loss_pct: 100 }, // everything lost
  { local_ms: 2, internet_ms: 8, wan_ms: null, loss_pct: 0, local_loss_pct: 0, internet_loss_pct: 0 },        // wan withheld
  { local_ms: null, internet_ms: null, wan_ms: null, loss_pct: null, local_loss_pct: null, internet_loss_pct: null }, // nothing sent
];
want(Spark.slots(legs, "local", 5), [null, { v: 2 }, { down: true }, { v: 2 }, null], "router leg, own sends");
want(Spark.slots(legs, "wan", 5), [{ v: 6 }, null, { down: true }, null, null], "internet leg, own sends");

// The contract's own fixture, as the agent writes it: its second point lost
// every internet probe through a tunnel (down on the tunnel connector, a
// gap on the line's) while the router answered, and its third sent nothing
// at all, which is a gap on every leg and never an outage.
const recent = JSON.parse(fs.readFileSync(
  path.join(__dirname, "fixtures", "local-v1", "recent.json"), "utf8"));
want(Spark.slots(recent.points, "local", 3), [{ v: 2.1 }, { v: 2.3 }, null], "fixture router leg");
want(Spark.slots(recent.points, "wan", 3, false), [{ v: 7.3 }, null, null], "fixture line");
want(Spark.slots(recent.points, "wan", 3, true), [null, { down: true }, null], "fixture tunnel");

console.log(`ok — ${checks} marks, all inside the canvas; tunnel slots ok; legs judged on their own sends`);
