// Lost replies in HopSense's four steps of one red, wherever this plugin
// draws loss (the charts' ticks and their legend).
//
// A single red tick for any loss above zero made a clean week look lossy:
// on this laptop's last 7 days, 58 of 169 hours carried one, all but one
// between 0.01 and 0.07 % (a reply or so lost in an hour of 7,200). Steps
// keep every hour with a loss marked and say how much: under 1 %, 1–3 %,
// 3–10 % and 10 % or more. The edges are HopSense's own (its device page's
// loss strips), set by the per-app anchors: video calls are at risk from
// 0.5 % and fail at 3 %, and from 10 % nothing live works.
//
// The colours are one hue, the theme's own alert colour, mixed in OKLab as
// HopSense mixes its bad colour: on a dark surface more loss is lighter
// (65 % with black, the colour itself, 70 % and 42 % with white); on a light
// one, darker (60 % with white, itself, 75 % and 52 % with black).
//
// Deliberately plain JS with no Qt calls, so test/loss.js runs it in node.

var LOSS_STEPS = ["slight", "some", "much", "most"];

/** The step a loss in percent falls in: null for no figure, "none" for
 *  nothing lost, else one of LOSS_STEPS. */
function lossStep(pct) {
    if (pct === null || pct === undefined || typeof pct !== "number" || !isFinite(pct))
        return null;
    if (pct <= 0) return "none";
    if (pct < 1) return "slight";
    if (pct < 3) return "some";
    if (pct < 10) return "much";
    return "most";
}

/** A loss in percent in words, as HopSense's readout says it:
 *  "nothing lost", "under 0.1% lost", "0.8% lost", "12% lost". */
function lossWords(pct) {
    if (pct <= 0) return "nothing lost";
    if (pct < 0.1) return "under 0.1% lost";
    var shown = pct < 10 ? Math.round(pct * 10) / 10 : Math.round(pct);
    return shown + "% lost";
}

// sRGB (0..1) <-> OKLab, as CSS Color 4 defines them.
function toLinear(c) {
    return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}
function fromLinear(c) {
    var v = c <= 0.0031308 ? 12.92 * c : 1.055 * Math.pow(c, 1 / 2.4) - 0.055;
    return Math.max(0, Math.min(1, v));
}
function oklab(r, g, b) {
    var lr = toLinear(r), lg = toLinear(g), lb = toLinear(b);
    var l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb);
    var m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb);
    var s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb);
    return [
        0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s,
        1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s,
        0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s,
    ];
}
function srgb(lab) {
    var l = Math.pow(lab[0] + 0.3963377774 * lab[1] + 0.2158037573 * lab[2], 3);
    var m = Math.pow(lab[0] - 0.1055613458 * lab[1] - 0.0638541728 * lab[2], 3);
    var s = Math.pow(lab[0] - 0.0894841775 * lab[1] - 1.2914855480 * lab[2], 3);
    return [
        fromLinear(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s),
        fromLinear(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s),
        fromLinear(-0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s),
    ];
}
function hex(rgb) {
    var out = "#";
    for (var i = 0; i < 3; i++) {
        var v = Math.round(rgb[i] * 255);
        out += (v < 16 ? "0" : "") + v.toString(16);
    }
    return out;
}

/** `share` of the colour with the rest black or white, mixed in OKLab. */
function mix(lab, share, withWhite) {
    var other = withWhite ? [1, 0, 0] : [0, 0, 0];
    return [
        lab[0] * share + other[0] * (1 - share),
        lab[1] * share + other[1] * (1 - share),
        lab[2] * share + other[2] * (1 - share),
    ];
}

/** OKLab lightness of an sRGB colour (0..1 channels). */
function lightness(r, g, b) {
    return oklab(r, g, b)[0];
}

/** The four step colours as "#rrggbb", from the alert colour and the surface
 *  they are drawn on (each as r, g, b in 0..1). */
function lossFills(bad, surface) {
    var lab = oklab(bad.r, bad.g, bad.b);
    var dark = lightness(surface.r, surface.g, surface.b) < 0.6;
    if (dark) {
        return {
            slight: hex(srgb(mix(lab, 0.65, false))),
            some: hex(srgb(lab)),
            much: hex(srgb(mix(lab, 0.70, true))),
            most: hex(srgb(mix(lab, 0.42, true))),
        };
    }
    return {
        slight: hex(srgb(mix(lab, 0.60, true))),
        some: hex(srgb(lab)),
        much: hex(srgb(mix(lab, 0.75, false))),
        most: hex(srgb(mix(lab, 0.52, false))),
    };
}
