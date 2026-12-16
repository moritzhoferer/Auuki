//
// Free steps in ERG (issue #44): a step without a power target (a FreeRide, or a step led by
// another measure) has nothing for ERG to hold. The trainer hands over to slope mode before
// the step, so the free step starts where the rider is, in the gear they chose:
//
//   −15 s  ERG still holds the step's power: choose your gear (shifting costs nothing)
//    −8 s  slope at which the current power at the current speed stays the same
//    −4 s  a correction, only if power is off by more than ±10 % (about one gear): from the
//          power and cadence on the known slope, the gear the rider is in, and the slope at
//          which the ERG power holds at the ERG cadence in that gear
//    −1 s  the same check again, on the corrected slope: what the trainer's road differs from
//          the app's, it takes out
//     0 s  nothing changes: the rider sets the pace with legs and gears
//
// The lead-in is app behaviour over the end of the step before, not a workout interval.
//

import { exists } from '../functions.js';
import { windResistance } from '../physics.js';

const leadIn = {
    gear:   15, // seconds before the free step: choose your gear
    steady:  8, // switch to the matched slope
    checks: [4, 1], // corrections, only when power is off
};

// more than this off the expected power is about one full gear: correct once
const correctionThreshold = 0.10;

// the road model the app sends with every slope (the trainer simulation defaults)
const road = {
    crr:       0.004, // rolling resistance
    wind:      windResistance, // kg/m, ½ · air density · CdA, as the virtual speed
    equipment: 10,    // kg, bike and kit on top of the rider's weight
    g:         9.81,
};

// the trainer's model differs from the formula (its own rider weight, rolling and air
// resistance): the correction is kept as a slope offset, so a later handover is right
// from the switch
const offsetLimits = {min: -5, max: 5};

const slopeLimits = {min: -10, max: 20};

// below this the rider is not pedalling steadily: no gear from it
const minCadence = 30;

// Step -> Bool, a step ERG cannot hold: no power target, or led by another measure
function isFreeStep(step) {
    if(!exists(step)) return false;
    if(exists(step.primary) && step.primary !== 'power') return true;
    return !(step.power > 0);
}

// Int -> String, the lead-in phase with this many seconds left before the free step
function leadInPhase(seconds) {
    if(!exists(seconds) || seconds > leadIn.gear || seconds <= 0) return 'none';
    if(seconds > leadIn.steady) return 'gear';
    return 'steady';
}

const round1 = (x) => Math.round(x * 10) / 10;
const clamp = (min, max, x) => Math.min(max, Math.max(min, x));
const clampSlope = (grade) => round1(clamp(slopeLimits.min, slopeLimits.max, grade));

// {power: W, speed: m/s, weight: kg, offset: %} -> Number | null,
// the slope (%) at which this power at this speed stays the same.
// null without speed or power: the caller falls back to a flat road.
function matchedSlope({power, speed: v, weight, offset = 0} = {}) {
    if(!(v > 1) || !(power > 0)) return null;
    const mass  = (weight ?? 75) + road.equipment;
    const air   = road.wind * v ** 3;
    const grade = ((power - air) / (v * mass * road.g) - road.crr) * 100 + offset;
    return clampSlope(grade);
}

// {power: W, grade: %, weight: kg} -> Number | null,
// the speed (m/s) at which this power holds on this slope, the inverse of matchedSlope:
// wind · v³ + mass · g · (grade + crr) · v = power, one positive root
function roadSpeed({power, grade, weight} = {}) {
    if(!(power > 0) || !Number.isFinite(grade)) return null;
    const mass = (weight ?? 75) + road.equipment;
    const f = (v) => road.wind * v ** 3 + mass * road.g * (grade / 100 + road.crr) * v - power;
    let lo = 0, hi = 30;
    if(f(hi) < 0) return null;
    for(let i = 0; i < 50; i++) {
        const mid = (lo + hi) / 2;
        if(f(mid) < 0) lo = mid; else hi = mid;
    }
    return (lo + hi) / 2;
}

// {power: W, cadence: rpm, grade: %, weight: kg} -> Number | null,
// the metres the trainer rolls per crank turn in the rider's gear, from power and cadence on
// a slope the trainer rides. Many trainers report a speed made from power in ERG, not the
// speed of the flywheel in the rider's gear: the gear comes from the slope instead.
function development({power, cadence, grade, weight} = {}) {
    if(!(cadence >= minCadence)) return null;
    const v = roadSpeed({power, grade, weight});
    return exists(v) && v > 0 ? v / (cadence / 60) : null;
}

// {power: W, cadence: rpm, development: m, weight: kg} -> Number | null,
// the slope (%) at which this power at this cadence in this gear stays the same
function gearSlope({power, cadence, development: metres, weight} = {}) {
    if(!(cadence >= minCadence) || !(metres > 0)) return null;
    return matchedSlope({power, speed: metres * cadence / 60, weight});
}

// [W] -> Number, the power the last seconds settle at. A trainer eases into a new slope over a
// few seconds: while the steps shrink, the rest of the way is extrapolated (a geometric
// approach, at most three times the last step).
function settledPower(powers = []) {
    const [a, b, c] = powers.slice(-3);
    if(!exists(c)) return powers.at(-1);
    const d1 = b - a, d2 = c - b;
    if(d1 === 0 || Math.sign(d1) !== Math.sign(d2) || Math.abs(d2) >= Math.abs(d1)) return c;
    const ratio = Math.min(d2 / d1, 0.75);
    return c + d2 * ratio / (1 - ratio);
}

// measured and expected watts -> Bool
function needsCorrection(measured, expected) {
    if(!(expected > 0) || !exists(measured)) return false;
    return Math.abs(measured - expected) / expected > correctionThreshold;
}

// {measured: W, expected: W, speed: m/s, weight: kg} -> Number | null,
// the slope change (%) that moves the measured power back to the expected one, at this speed:
// one watt more at the pedals per (speed · mass · g / 100) of slope
function slopeCorrection({measured, expected, speed: v, weight} = {}) {
    if(!(v > 1) || !(measured > 0) || !(expected > 0)) return null;
    const mass = (weight ?? 75) + road.equipment;
    return round1((expected - measured) / (v * mass * road.g) * 100);
}

// the cue in the pacing box status line
function handoverText(phase, seconds) {
    // short: one line in the narrowest pacing box
    if(phase === 'gear')   return `◆ Free in ${seconds} s · shift now`;
    if(phase === 'steady') return `◆ Free in ${seconds} s · ride steady`;
    if(phase === 'free')   return '◆ Free · your pace';
    return '';
}

// Workout -> {count, duration}, the steps ERG cannot hold
function freeSteps(workout) {
    const steps = (workout?.intervals ?? []).flatMap(i => i.steps ?? []);
    const free  = steps.filter(isFreeStep);
    return {
        count:    free.length,
        duration: free.reduce((acc, s) => acc + (s.duration ?? 0), 0),
        all:      steps.length > 0 && free.length === steps.length,
    };
}

function restoreOffset(trainerId) {
    if(!trainerId) return 0;
    try {
        const x = parseFloat(globalThis.localStorage?.getItem(`handoverOffset:${trainerId}`));
        return Number.isFinite(x) ? clamp(offsetLimits.min, offsetLimits.max, x) : 0;
    } catch(e) { return 0; }
}

function backupOffset(trainerId, x) {
    if(!trainerId) return;
    const value = clamp(offsetLimits.min, offsetLimits.max, x);
    try { globalThis.localStorage?.setItem(`handoverOffset:${trainerId}`, String(round1(value))); } catch(e) { return; }
}

export {
    leadIn,
    correctionThreshold,
    road,
    isFreeStep,
    leadInPhase,
    matchedSlope,
    clampSlope,
    needsCorrection,
    slopeCorrection,
    roadSpeed,
    development,
    settledPower,
    gearSlope,
    handoverText,
    freeSteps,
    restoreOffset,
    backupOffset,
};
