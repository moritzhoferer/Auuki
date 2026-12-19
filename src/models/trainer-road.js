//
// The road a trainer actually rides in slope mode, learned per trainer (issue #44).
//
// Every trainer gets the same road from the app (slope, rolling resistance, air drag, rider and
// bike weight), but protocols and firmware read it differently: an FE-C trainer applies half
// the air coefficient it is sent, FTMS has no rider weight and uses its own. So the app
// measures it. On a steady stretch of a slope (same slope, the wheel neither speeding up nor
// slowing down) the rider's power is what the trainer's road takes at that speed:
//
//   power = mass · g · (slope + crr) · v  +  wind · v³
//
// fitted by least squares over the steady seconds, older seconds weighing less, so the road
// follows a firmware update or another rider. The mass is the one the trainer applies, which
// need not be the one it is told: a Kickr Core over FTMS rode 67 kg for 83. It is fitted once
// the slopes varied enough to tell it from rolling; until then the mass told, and with one
// speed only, the rolling resistance sent as well.
//

import { exists } from '../functions.js';

const g = 9.81;

// what a trainer road can plausibly be: anything outside is a bad fit, not a trainer
const roadLimits = {
    crr:  {min: 0.001, max: 0.015},
    wind: {min: 0.05,  max: 0.8},
    mass: {min: 40,    max: 160},
};

// older steady seconds weigh less: about the last few minutes on a slope count
const forget = 0.995;
// steady seconds before the learned road is used
const minSamples = 20;
// the slopes (%) must spread this much before the mass is fitted
const minSlopeSpread = 0.5;
// the seconds of one steady stretch, and how much the wheel may change speed in them (m/s²):
// a flywheel speeding up takes power the road does not
const window = 6;
const maxAcceleration = 0.03;
// rider and bike weight may move this much before the road is learned anew
const massTolerance = 1;

// the sums of the least squares, for the terms slope · g · v, g · v and v³ against the power;
// mass is the mass the trainer is told
const terms = ['s', 'r', 'a'];
function emptyFit(mass = 0) {
    return {mass, n: 0, grade: 0, grade2: 0,
            ss: 0, sr: 0, sa: 0, rr: 0, ra: 0, aa: 0, sy: 0, ry: 0, ay: 0};
}

// [{power, speed, slope, cadence}] (the last seconds on one slope) -> {power, speed, grade} | null,
// the averages of a steady stretch, or null when it was not steady
function steadyStretch(seconds = []) {
    const last = seconds.slice(-window);
    if(last.length < window) return null;
    const slope = last[0].slope;
    const ok = last.every(s => s.slope === slope && s.speed > 3 && s.power > 50 && s.cadence >= 30);
    if(!ok) return null;
    if(Math.abs(last.at(-1).speed - last[0].speed) / (window - 1) > maxAcceleration) return null;
    const mean = (key) => last.reduce((a, s) => a + s[key], 0) / last.length;
    return {power: mean('power'), speed: mean('speed'), grade: slope};
}

const isFit = (fit) => exists(fit) && Number.isFinite(fit.n) && Number.isFinite(fit.ss);

// fit, {power: W, speed: m/s, grade: %, mass: kg} -> fit, one steady second added
function addSample(fit, {power, speed: v, grade, mass} = {}) {
    if(!(v > 0) || !(power > 0) || !Number.isFinite(grade) || !(mass > 0)) return fit;
    const base = isFit(fit) && Math.abs(fit.mass - mass) <= massTolerance ? fit : emptyFit(mass);
    const x = {s: g * (grade / 100) * v, r: g * v, a: v ** 3};
    const k = forget;
    const next = {mass, n: base.n * k + 1,
                  grade: base.grade * k + grade, grade2: base.grade2 * k + grade ** 2};
    terms.forEach((p, i) => terms.slice(i).forEach(q => { next[p + q] = base[p + q] * k + x[p] * x[q]; }));
    terms.forEach(p => { next[p + 'y'] = base[p + 'y'] * k + x[p] * power; });
    return next;
}

const inLimits = (x, {min, max}) => Number.isFinite(x) && x >= min && x <= max;
const round = (x, digits) => Number(x.toFixed(digits));
const sum = (fit, p, q) => fit[p + q] ?? fit[q + p];

// least squares for the free terms, the others fixed: [term], {term: value} -> {term: value} | null
function solve(fit, free, fixed) {
    const y = free.map(p => sum(fit, p, 'y') - Object.entries(fixed).reduce((a, [q, c]) => a + c * sum(fit, p, q), 0));
    const m = free.map(p => free.map(q => sum(fit, p, q)));
    // Gauss-Jordan, small and well scaled enough for three terms
    const n = free.length;
    const a = m.map((row, i) => [...row, y[i]]);
    for(let c = 0; c < n; c++) {
        const pivot = a.slice(c).reduce((best, row, i) => Math.abs(row[c]) > Math.abs(a[best][c]) ? c + i : best, c);
        [a[c], a[pivot]] = [a[pivot], a[c]];
        if(Math.abs(a[c][c]) < 1e-12 * Math.abs(m[c][c] || 1)) return null;
        for(let r = 0; r < n; r++) {
            if(r === c) continue;
            const f = a[r][c] / a[c][c];
            for(let k = c; k <= n; k++) a[r][k] -= f * a[c][k];
        }
    }
    return Object.fromEntries(free.map((p, i) => [p, a[i][n] / a[i][i]]));
}

// fit -> {mass, crr, wind, samples} | null: all three when the slopes and speeds varied enough,
// else the mass told, else the rolling resistance sent as well
function solveRoad(fit, crrSent = 0.004) {
    if(!isFit(fit) || fit.n < minSamples || !(fit.mass > 0)) return null;
    const samples = Math.round(fit.n);
    const spread = Math.sqrt(Math.max(0, fit.grade2 / fit.n - (fit.grade / fit.n) ** 2));
    const road = ({s, r, a}) => ({mass: s, crr: r / s, wind: a});
    const ok = (x) => x && inLimits(x.mass, roadLimits.mass) && inLimits(x.crr, roadLimits.crr) &&
                      inLimits(x.wind, roadLimits.wind);
    const tries = [
        () => spread >= minSlopeSpread ? solve(fit, ['s', 'r', 'a'], {}) : null,
        () => ({s: fit.mass, ...solve(fit, ['r', 'a'], {s: fit.mass})}),
        () => ({s: fit.mass, r: fit.mass * crrSent, ...solve(fit, ['a'], {s: fit.mass, r: fit.mass * crrSent})}),
    ];
    for(const t of tries) {
        const x = t();
        if(!x || !terms.every(p => Number.isFinite(x[p]))) continue;
        const r = road(x);
        if(ok(r)) return {mass: round(r.mass, 1), crr: round(r.crr, 4), wind: round(r.wind, 3), samples};
    }
    return null;
}

function restoreRoadFit(trainerId) {
    if(!trainerId) return null;
    try {
        const x = JSON.parse(globalThis.localStorage?.getItem(`trainerRoad:${trainerId}`) ?? 'null');
        // a fit from before the mass was learned starts again
        return isFit(x) ? x : null;
    } catch(e) { return null; }
}

function backupRoadFit(trainerId, fit) {
    if(!trainerId || !exists(fit)) return;
    try { globalThis.localStorage?.setItem(`trainerRoad:${trainerId}`, JSON.stringify(fit)); } catch(e) { return; }
}

export {
    roadLimits,
    minSamples,
    emptyFit,
    steadyStretch,
    addSample,
    solveRoad,
    restoreRoadFit,
    backupRoadFit,
};
