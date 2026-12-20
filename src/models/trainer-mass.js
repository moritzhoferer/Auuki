//
// The mass a trainer rides on a slope (issue #44).
//
// The road of slope mode is what the app sends: the slope, rolling resistance and air drag go
// to every trainer, and FE-C and FTMS trainers apply them as sent (the air coefficient at half,
// as both define it, see physics.js). The mass goes to an FE-C trainer with the user data and to
// a Wahoo trainer with its own sim mode, but FTMS has no field for it: the trainer rides its own
// setting (a Kickr Core: the weight in the Wahoo app, 68 kg for a profile of 75). On FTMS the mass
// is the one thing not known, and every steady stretch on a slope gives it. The rider can change
// the setting between rides, so it is learned anew in each ride and not kept:
//
//   power = mass · g · (slope + crr) · v  +  wind · v³
//   mass  = (power − wind · v³) / (g · v · (slope + crr))
//
// Least squares through the origin over the steady stretches, older ones weighing less, so
// the mass follows a change of the trainer's setting. Steep stretches weigh most: there the
// mass makes most of the power, and a wrong one costs most. On the flat it makes little of it.
//

import { exists } from '../functions.js';

const g = 9.81;

// what a trainer's mass can plausibly be: rider and bike
const massLimits = {min: 40, max: 160};

// older steady seconds weigh less: about the last few minutes on a slope count
const forget = 0.995;
// steady seconds before the mass is used
const minSamples = 10;
// slope + rolling resistance (%) below which the mass makes too little of the power to tell
const minClimb = 1;
// the seconds of one steady stretch, and how much the wheel may change speed in them (m/s²):
// a flywheel speeding up takes power the road does not
const window = 6;
const maxAcceleration = 0.03;
// a rider stopping shows in power and cadence, not in a slow wheel: a light gear on a steep
// slope is slow and tells the mass best (a Kickr Core at 6 % and 10.5 km/h, 2026-12-20)
const minPower = 50;
const minCadence = 30;

const emptyFit = () => ({n: 0, xx: 0, xy: 0});
const isFit = (fit) => exists(fit) && [fit.n, fit.xx, fit.xy].every(Number.isFinite);

// [{power, speed, slope, cadence}] (the last seconds on one slope) -> {power, speed, grade} | null,
// the averages of a steady stretch, or null when it was not steady
function steadyStretch(seconds = []) {
    const last = seconds.slice(-window);
    if(last.length < window) return null;
    const slope = last[0].slope;
    const ok = last.every(s => s.slope === slope && s.speed > 0 && s.power > minPower && s.cadence >= minCadence);
    if(!ok) return null;
    if(Math.abs(last.at(-1).speed - last[0].speed) / (window - 1) > maxAcceleration) return null;
    const mean = (key) => last.reduce((a, s) => a + s[key], 0) / last.length;
    return {power: mean('power'), speed: mean('speed'), grade: slope};
}

// {power: W, speed: m/s, grade: %, crr, wind} -> {x, y}: power − air = mass · x
function massTerms({power, speed: v, grade, crr, wind}) {
    return {x: g * v * (grade / 100 + crr), y: power - wind * v ** 3};
}

// {power: W, speed: m/s, grade: %, crr, wind} -> kg | null, the mass from one reading
function massFrom(reading) {
    if(!(reading.speed > 1) || !(reading.power > 0) || !Number.isFinite(reading.grade)) return null;
    if(reading.grade + reading.crr * 100 < minClimb) return null;
    const {x, y} = massTerms(reading);
    const mass = y / x;
    return Number.isFinite(mass) ? Math.min(massLimits.max, Math.max(massLimits.min, mass)) : null;
}

// fit, {power: W, speed: m/s, grade: %, crr, wind} -> fit, one steady second added
function addSample(fit, reading = {}) {
    const {power, speed, grade} = reading;
    if(!(speed > 0) || !(power > 0) || !Number.isFinite(grade)) return fit;
    if(grade + reading.crr * 100 < minClimb) return fit;
    const base = isFit(fit) ? fit : emptyFit();
    const {x, y} = massTerms(reading);
    return {n: base.n * forget + 1, xx: base.xx * forget + x * x, xy: base.xy * forget + x * y};
}

// fit -> kg | null, once there are enough steady seconds and the mass is a plausible one
function solveMass(fit) {
    if(!isFit(fit) || fit.n < minSamples || !(fit.xx > 0)) return null;
    const mass = fit.xy / fit.xx;
    if(!(mass >= massLimits.min && mass <= massLimits.max)) return null;
    return Math.round(mass * 10) / 10;
}

// a mass kept from an earlier ride may no longer be the trainer's: drop what earlier versions saved
function forgetStoredMass(trainerId) {
    if(!trainerId) return;
    try {
        globalThis.localStorage?.removeItem(`trainerRoad:${trainerId}`);
        globalThis.localStorage?.removeItem(`trainerMass:${trainerId}`);
    } catch(e) { return; }
}

export {
    massLimits,
    minSamples,
    steadyStretch,
    massFrom,
    addSample,
    solveMass,
    forgetStoredMass,
};
