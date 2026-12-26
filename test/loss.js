// loss.js, the four steps of one red, run in node: the step edges as
// HopSense draws them (its device page's loss strips), and the colours
// checked as an ordinal ramp against the lightnesses HopSense documents for
// its own bad colour (sink/web/src/index.css: in dark 0.47, 0.72, 0.81,
// 0.88; in light 0.72, 0.53, 0.40, 0.28).

const fs = require("fs");
const path = require("path");

const src = fs.readFileSync(path.join(__dirname, "..", "loss.js"), "utf8");
const L = new Function(src + "\nreturn { LOSS_STEPS, lossStep, lossWords, lossFills, lightness };")();

let failures = 0;
function equal(got, want, what) {
  if (got !== want) {
    failures++;
    console.error(`FAIL ${what}: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);
  }
}
function near(got, want, tol, what) {
  if (!(Math.abs(got - want) <= tol)) {
    failures++;
    console.error(`FAIL ${what}: got ${got.toFixed(3)}, want ${want} ±${tol}`);
  }
}

// ---- the steps ------------------------------------------------------------
equal(L.lossStep(null), null, "no figure");
equal(L.lossStep(undefined), null, "absent");
equal(L.lossStep(NaN), null, "not a number");
equal(L.lossStep(0), "none", "nothing lost");
equal(L.lossStep(0.01), "slight", "one reply in an hour is still marked");
equal(L.lossStep(0.99), "slight", "under 1 %");
equal(L.lossStep(1), "some", "1 % opens 1-3 %");
equal(L.lossStep(2.99), "some", "under 3 %");
equal(L.lossStep(3), "much", "3 % opens 3-10 %");
equal(L.lossStep(9.99), "much", "under 10 %");
equal(L.lossStep(10), "most", "10 % or more");
equal(L.lossStep(100), "most", "all of it");

// ---- the readout's words ------------------------------------------------------
equal(L.lossWords(0), "nothing lost", "words: none");
equal(L.lossWords(0.01), "under 0.1% lost", "words: a reply in an hour");
equal(L.lossWords(0.83), "0.8% lost", "words: one decimal under 10");
equal(L.lossWords(12.4), "12% lost", "words: whole from 10");

// ---- the colours -----------------------------------------------------------
function rgb(h) {
  return { r: parseInt(h.slice(1, 3), 16) / 255, g: parseInt(h.slice(3, 5), 16) / 255,
           b: parseInt(h.slice(5, 7), 16) / 255 };
}
function lightOf(h) { const c = rgb(h); return L.lightness(c.r, c.g, c.b); }

// HopSense's own: dark bad #f7768e on #16181f, light #b1433b on white.
const dark = L.lossFills(rgb("#f7768e"), rgb("#16181f"));
[0.47, 0.72, 0.81, 0.88].forEach((want, i) =>
  near(lightOf(dark[L.LOSS_STEPS[i]]), want, 0.012, "dark " + L.LOSS_STEPS[i]));
const light = L.lossFills(rgb("#b1433b"), rgb("#ffffff"));
[0.72, 0.53, 0.40, 0.28].forEach((want, i) =>
  near(lightOf(light[L.LOSS_STEPS[i]]), want, 0.012, "light " + L.LOSS_STEPS[i]));

// An ordinal ramp on any theme: lightness in order, adjacent steps at least
// 0.06 apart (HopSense's own check), more loss lighter on a dark surface.
const themes = [
  ["#f7768e", "#1a1b26"], ["#bf616a", "#2e3440"], ["#e06c75", "#282c34"],
  ["#d20f39", "#eff1f5"], ["#b4637a", "#faf4ed"],
];
for (const [bad, surface] of themes) {
  const f = L.lossFills(rgb(bad), rgb(surface));
  const ls = L.LOSS_STEPS.map((s) => lightOf(f[s]));
  const darkSurface = lightOf(surface) < 0.6;
  for (let i = 1; i < ls.length; i++) {
    const step = darkSurface ? ls[i] - ls[i - 1] : ls[i - 1] - ls[i];
    if (!(step >= 0.06)) {
      failures++;
      console.error(`FAIL ramp ${bad} on ${surface}: ${L.LOSS_STEPS[i - 1]} -> ${L.LOSS_STEPS[i]} ${step.toFixed(3)}`);
    }
  }
  for (const s of L.LOSS_STEPS) equal(/^#[0-9a-f]{6}$/.test(f[s]), true, "hex " + s);
}

if (failures) {
  console.error(failures + " failure(s)");
  process.exit(1);
}
console.log("loss steps ok");
