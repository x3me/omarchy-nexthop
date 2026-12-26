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

const src = fs.readFileSync(
  path.join(__dirname, "..", "pathspark.js"), "utf8");
const Spark = new Function(
  src + "\nreturn { draw: draw, slots: slots, sharedMax: sharedMax };")();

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

const opts = (phase, live, motion) => ({
  max: 50, phase, live, motion,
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
for (const [w, h] of [[120, 22], [60, 22], [200, 22], [120, 16], [40, 12]]) {
  for (const [name, series] of Object.entries(cases)) {
    for (const phase of [0, 0.25, 0.5, 0.75, 1]) {
      for (const [live, motion] of [[true, true], [true, false], [false, false]]) {
        const ctx = recorder(w, h);
        Spark.draw(ctx, w, h, series, opts(phase, live, motion));
        for (const m of ctx.marks) {
          checks++;
          const out = m.x0 < -0.01 || m.y0 < -0.01
                   || m.x1 > w + 0.01 || m.y1 > h + 0.01;
          if (out) {
            bad.push(`${w}x${h} ${name} phase=${phase} motion=${motion}: `
              + `${m.what} spans x[${m.x0.toFixed(2)},${m.x1.toFixed(2)}] `
              + `y[${m.y0.toFixed(2)},${m.y1.toFixed(2)}]`);
          }
        }
      }
    }
  }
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
