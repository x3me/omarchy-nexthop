// The recent history drawn into the path connectors on the Overview.
//
// The two lines between the nodes were flat 2 px bars coloured by the current
// value. They already occupied this space, so showing three minutes of each
// leg there costs no new row — the constraint that decides most of this
// panel's layout.
//
// What this file owns is slot derivation and the paint. It owns no arithmetic
// about the legs: the leg past the router is subtracted by HopSense's agent
// and arrives per point (`wan_ms`), because the rule that matters there is the one that
// REFUSES to answer when a gateway reads slower than the internet behind it,
// and a second copy of a refusal is the copy that forgets. Colours come in as
// a function so `PathChain.legColor` stays the only place thresholds live.
//
// No `.pragma library`: it would drop the QML context and `Qt.rgba` with it.

// 36 slots of 5 s is three minutes. `recent` holds 360 of them, but the
// Latency tab already draws the whole half hour; a second long window here
// would be the same chart twice. Three minutes is what changes while you
// watch, which is the point of putting it here.
var SLOTS = 36;

// Both legs share one zero-based scale at least this tall, so a wobble on a
// 2 ms local leg cannot be drawn larger than a slower WAN. The cost is that a
// fast local leg is a flat line near the floor. That is honest: it IS flat.
var SCALE_FLOOR_MS = 50;

// The ring is the widest thing drawn, so it — not the line — sets the
// margins. Everything below is derived from it: a plot inset by less than
// the ring's outer edge cuts the ring, and the newest point is exactly
// where the ring goes, which is exactly the right edge. That is how the
// first cut shipped: the line was laid out edge to edge, correctly for a
// line, and the ring inherited an inset of zero.
// [Plamen, 2026-09-12: "its a bit cut off the pulsing dot?"]
var DOT_R = 2;
var RING_R = 4.5;
var RING_STROKE = 1.2;

// The arc's outer edge, which is what must stay inside the canvas.
var PAD = RING_R + RING_STROKE / 2 + 0.4;

// Clearance between the lowest a line may sit and the down bar, so a
// value at zero is not read as an outage marker.
var DOWN_GAP = 2;

/**
 * One leg's last `n` slots, newest last, from local-v1 `recent` points.
 *
 * Three outcomes, and keeping them apart is the whole job:
 *   {v: ms}      measured
 *   {down: true} probes went out and nothing came back
 *   null         nothing to say — no probe was sent, or the figure is withheld
 *
 * `loss_pct === null` is the agent's way of saying it sent nothing in that
 * bucket, which is a gap rather than an outage. A bucket that sent and got
 * no reply carries a loss figure with no `internet_ms`, and that is down.
 *
 * But `loss_pct` pools both legs' probes, so each leg is judged on its own:
 * `local_loss_pct` / `internet_loss_pct` are null when that leg sent
 * nothing, which is a gap for that leg however busy the other was.
 *
 * `tunnel`, when given, keeps only the points whose own `vpn` flag matches it
 * and leaves the rest as gaps: the TUNNEL connector draws only what went
 * through the VPN, the WAN connector only what did not. A point is judged by
 * the path it was measured on, never by the one in use now — labelling a
 * history from the current state relabelled a whole pre-VPN hour as the
 * tunnel's in HopSense 0.1.15.
 */
function slots(points, key, n, tunnel) {
    var out = [];
    var pts = points || [];
    var from = Math.max(0, pts.length - (n || SLOTS));
    for (var i = from; i < pts.length; i++) {
        var p = pts[i];
        if (!p || p.loss_pct === null || p.loss_pct === undefined) { out.push(null); continue; }
        if (tunnel !== undefined && key !== "local" && !!p.vpn !== !!tunnel) {
            out.push(null);
            continue;
        }
        if (key === "local") {
            // The router probe sent nothing here: say nothing, not "down".
            if (p.local_loss_pct === null) { out.push(null); continue; }
            // The router itself did not answer.
            if (p.local_ms === null || p.local_ms === undefined) { out.push({ down: true }); continue; }
            out.push({ v: p.local_ms });
            continue;
        }
        // No internet probe was sent here: a gap, not an outage.
        if (p.internet_loss_pct === null) { out.push(null); continue; }
        // Nothing beyond the router answered at all.
        if (p.internet_ms === null || p.internet_ms === undefined) { out.push({ down: true }); continue; }
        // It answered, but the subtraction was withheld — unknown, not zero,
        // and certainly not an outage.
        if (p.wan_ms === null || p.wan_ms === undefined) { out.push(null); continue; }
        out.push({ v: p.wan_ms });
    }
    while (out.length < (n || SLOTS)) out.unshift(null);
    return out;
}

/** The tallest measured value across every leg, floored. */
function sharedMax(seriesList, floor) {
    var m = floor === undefined ? SCALE_FLOOR_MS : floor;
    for (var i = 0; i < seriesList.length; i++) {
        var s = seriesList[i] || [];
        for (var j = 0; j < s.length; j++) {
            if (s[j] && !s[j].down && s[j].v > m) m = s[j].v;
        }
    }
    return m;
}

/** The newest slot that carries anything at all, or -1. */
function newestIndex(series) {
    for (var i = series.length - 1; i >= 0; i--) if (series[i]) return i;
    return -1;
}

// Where every mark goes, for a canvas w x h holding n slots: one margin on
// all four sides, so a ring fits wherever a mark can land (at the top of the
// scale, on the down bar, or at either end). draw() and ringAt() both use
// it, so the ring cannot sit anywhere the line does not end.
function layout(w, h, n, max) {
    var downY = h - PAD;
    var plotTop = PAD;
    var plotH = Math.max(1, downY - DOWN_GAP - plotTop);
    var left = PAD, right = w - PAD;
    var m = max || SCALE_FLOOR_MS;
    return {
        downY: downY,
        x: function (i) { return left + i * (n > 1 ? (right - left) / (n - 1) : 0); },
        y: function (v) { return plotTop + plotH - (Math.min(v, m) / m) * plotH; }
    };
}

/**
 * Paint one leg: the line, the down bars and the newest mark's dot. The
 * ring that says it is live is not painted here: it is an item of its own
 * over the canvas (PathChain's ring), placed by ringAt(), so the canvas is
 * painted again only when the series, the scale, the size or a colour
 * changes. Until 0.3.1 the ring was painted here at every frame of its
 * animation, both canvases, which was 13.5 % of a core on a 3840x2160
 * screen while the Overview was open.
 *
 * `opts`: { max, colorFor, downColor }. `colorFor(ms, down)` is the panel's
 * own `legColor`, passed in rather than reimplemented.
 */
function draw(ctx, w, h, series, opts) {
    ctx.clearRect(0, 0, w, h);
    if (!series || series.length === 0 || w <= 0 || h <= 0) return;

    var at = layout(w, h, series.length, opts.max);
    var downY = at.downY;

    // The measured line, cut at every gap so nothing is ever drawn across one.
    var run = [];
    function flushLine() {
        if (run.length > 1) {
            ctx.beginPath();
            for (var i = 0; i < run.length; i++) {
                if (i === 0) ctx.moveTo(run[i].x, run[i].y);
                else ctx.lineTo(run[i].x, run[i].y);
            }
            ctx.strokeStyle = run[run.length - 1].c;
            ctx.lineWidth = 1.5;
            ctx.lineJoin = "round";
            ctx.lineCap = "round";
            ctx.stroke();
        } else if (run.length === 1) {
            ctx.fillStyle = run[0].c;
            ctx.fillRect(run[0].x - 0.75, run[0].y - 0.75, 1.5, 1.5);
        }
        run = [];
    }

    // A run of down slots is ONE outage, so it is one bar along the bottom
    // rather than a row of ticks: its length is the duration.
    var downRun = null;
    function flushDown() {
        if (!downRun) return;
        ctx.fillStyle = opts.downColor;
        ctx.fillRect(downRun.x0 - 1, downY - 1.5,
                     Math.max(2, downRun.x1 - downRun.x0 + 2), 3);
        downRun = null;
    }

    for (var i = 0; i < series.length; i++) {
        var p = series[i], x = at.x(i);
        if (!p) { flushLine(); flushDown(); continue; }
        if (p.down) {
            flushLine();
            if (downRun) downRun.x1 = x; else downRun = { x0: x, x1: x };
            continue;
        }
        flushDown();
        run.push({ x: x, y: at.y(p.v), c: opts.colorFor(p.v, false) });
    }
    flushLine();
    flushDown();

    var end = newestMark(w, h, series, opts);
    if (!end) return;
    ctx.beginPath();
    ctx.arc(end.x, end.y, DOT_R, 0, Math.PI * 2);
    ctx.fillStyle = end.color;
    ctx.fill();
}

// The newest mark: the LAST SLOT DRAWN, whatever kind it is.
//
// A down sample is a measurement: a probe went out and nothing answered,
// which is a reading arriving. So it is marked, in red, like any other
// newest mark, at the down bar. Only a gap gets no mark, because nothing
// arrived to claim. The reference implementation never pulses a down
// marker, and it strands the ring back at the last measured point while
// the line's real end sits somewhere else, which reads as a rendering
// fault. [D, Plamen, 2026-09-12]
function newestMark(w, h, series, opts) {
    if (!series || series.length === 0 || w <= 0 || h <= 0) return null;
    var last = series.length - 1;
    if (!series[last]) return null;
    var at = layout(w, h, series.length, opts.max);
    return {
        x: at.x(last),
        y: series[last].down ? at.downY : at.y(series[last].v),
        color: series[last].down ? opts.downColor : opts.colorFor(series[last].v, false)
    };
}

/** Where the ring goes, in the canvas's own coordinates, or null: on the
 *  newest mark, and only while the reading is live (`opts.live`: never over
 *  stale data). */
function ringAt(w, h, series, opts) {
    if (!opts.live) return null;
    return newestMark(w, h, series, opts);
}

/** The ring at a point of its pulse (`phase` 0..1): its radius to the
 *  middle of its stroke, and its opacity. Still, when the desktop's motion
 *  is off: the claim is still made, without motion. */
function ringShape(phase, motion) {
    if (!motion) return { r: RING_R, alpha: 0.4 };
    var t = Math.max(0, Math.min(1, phase || 0));
    return { r: DOT_R + t * (RING_R - DOT_R), alpha: 0.5 * (1 - t) };
}
