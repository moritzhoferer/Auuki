//
// The road a trainer actually rides in slope mode, learned per trainer (issue #44).
//
// Every trainer gets the same road from the app (slope, rolling resistance, air drag, rider and
// bike weight), but protocols and firmware read it differently: an FE-C trainer applies half
// the air coefficient it is sent, FTMS leaves the formula open, some ignore the weight. So the
// app measures it. On a steady stretch of a slope (same slope, the wheel neither speeding up
// nor slowing down) the rider's power is what the trainer's road takes at that speed:
//
//   power = mass · g · slope · v  +  B · v  +  C · v³
//
// The mass is what the trainer is told (rider and bike). B (rolling, = mass · g · crr) and C
// (air, kg/m) are fitted by least squares over the steady seconds, older seconds weighing less,
// so the road follows a firmware update or another rider. Measured on an FE-C trainer it
// reproduced the rider's power within 6 W, where the textbook road was 86 W off.
//

import { exists } from '../functions.js';

const g = 9.81;

// what a trainer road can plausibly be: anything outside is a bad fit, not a trainer
const roadLimits = {
    crr:  {min: 0.001, max: 0.015},
    wind: {min: 0.05,  max: 0.8},
};

// older steady seconds weigh less: about the last few minutes on a slope count
const forget = 0.995;
// steady seconds before the learned road is used
const minSamples = 20;
// the seconds of one steady stretch, and how much the wheel may change speed in them (m/s²):
// a flywheel speeding up takes power the road does not
const window = 6;
const maxAcceleration = 0.03;
// rider and bike weight may move this much before the road is learned anew
const massTolerance = 1;

function emptyFit(mass = 0) {
    return {mass, n: 0, vv: 0, vv3: 0, v3v3: 0, vy: 0, v3y: 0};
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

// fit, {power: W, speed: m/s, grade: %, mass: kg} -> fit, one steady second added
function addSample(fit, {power, speed: v, grade, mass} = {}) {
    if(!(v > 0) || !(power > 0) || !Number.isFinite(grade) || !(mass > 0)) return fit;
    const base = exists(fit) && Math.abs(fit.mass - mass) <= massTolerance ? fit : emptyFit(mass);
    const y  = power - mass * g * (grade / 100) * v;
    const v3 = v ** 3;
    const k  = forget;
    return {
        mass,
        n:    base.n * k + 1,
        vv:   base.vv * k + v * v,
        vv3:  base.vv3 * k + v * v3,
        v3v3: base.v3v3 * k + v3 * v3,
        vy:   base.vy * k + v * y,
        v3y:  base.v3y * k + v3 * y,
    };
}

const inLimits = (x, {min, max}) => Number.isFinite(x) && x >= min && x <= max;

// fit -> {crr, wind, samples} | null. Both from the fit when the speeds varied enough to tell
// rolling from air; else the air alone at the sent rolling resistance.
function solveRoad(fit, crrSent = 0.004) {
    if(!exists(fit) || fit.n < minSamples || !(fit.mass > 0)) return null;
    const samples = Math.round(fit.n);
    const det = fit.vv * fit.v3v3 - fit.vv3 ** 2;
    if(det / (fit.vv * fit.v3v3) > 0.01) {
        const B = (fit.vy * fit.v3v3 - fit.v3y * fit.vv3) / det;
        const C = (fit.vv * fit.v3y - fit.vv3 * fit.vy) / det;
        const crr = B / (fit.mass * g);
        if(inLimits(crr, roadLimits.crr) && inLimits(C, roadLimits.wind)) {
            return {crr: round(crr, 4), wind: round(C, 3), samples};
        }
    }
    const B0 = fit.mass * g * crrSent;
    const C  = (fit.v3y - B0 * fit.vv3) / fit.v3v3;
    if(!inLimits(C, roadLimits.wind)) return null;
    return {crr: crrSent, wind: round(C, 3), samples};
}

const round = (x, digits) => Number(x.toFixed(digits));

function restoreRoadFit(trainerId) {
    if(!trainerId) return null;
    try {
        const x = JSON.parse(globalThis.localStorage?.getItem(`trainerRoad:${trainerId}`) ?? 'null');
        return x && Number.isFinite(x.n) ? x : null;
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
