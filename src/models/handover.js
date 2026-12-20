//
// Free steps in ERG (issue #44): a step without a power target (a FreeRide, or a step led by
// another measure) has nothing for ERG to hold. The trainer hands over to slope mode before
// the step, so the free step starts where the rider is, in the gear they ride:
//
//   −10 s  ERG still holds the step's power: the free step is coming, keep your gear
//    −5 s  straight to the slope at which the ERG power holds at the wheel speed: the
//          resistance stays the same, nothing to spin out into, no ramp after it
//     0 s  nothing changes: the rider sets the pace with legs and gears
//
// The wheel speed is the trainer's flywheel speed when the trainer says it is real (FE-C,
// virtual-speed flag off: it follows every shift in ERG). Otherwise cadence × the rider's gear
// (metres per crank turn), not the speed the trainer reports in ERG: many trainers make that
// one from power, and on it the "matched" slope is always a flat road. The gear is learned whenever the trainer rides a slope
// (power, cadence and slope settled: the speed of the road is the wheel's speed) and kept
// per trainer for the next ride. A wheel speed sensor, when connected, is the wheel speed.
//
// The road is the one the app sends (slope, rolling resistance, air drag), with the mass the
// trainer rides: the rider and bike it is told over FE-C or Wahoo's own protocol, its own
// setting over FTMS, learned on a slope (models/trainer-mass.js). Until it is learned, the
// trainer switches at the cue, −10 s, and at −5 s the power on the slope gives its mass: the
// slope that holds the ERG power on it lands before the free step.
//
// Only without any gear (a new trainer, no cadence) does the trainer start on the matched
// slope at its own speed and correct once at −3 or −1 s from power and cadence.
//
// The lead-in is app behaviour over the end of the step before, not a workout interval.
//

import { exists } from '../functions.js';
import { windResistance } from '../physics.js';
import { massFrom } from './trainer-mass.js';

const leadIn = {
    gear:   10, // seconds before the free step: the cue, keep your gear
    steady:  5, // switch to the matched slope
    checks: [3, 1], // corrections, only without a wheel speed and only when power is off
    // the trainer's mass not known yet: switch at the cue and measure it once settled
    // (the power then gives the mass exactly: off by more than 5 % is worth the step)
    unknown: {switch: 10, checks: [5, 1], threshold: 0.05},
    settle:  4, // seconds a trainer needs on a new slope before its power says anything
};

// more than this off the expected power is about one full gear: correct once
const correctionThreshold = 0.10;

// the road model the app sends with every slope (the trainer simulation defaults)
const road = {
    crr:       0.004, // rolling resistance
    wind:      windResistance, // kg/m, ½ · air density · CdA the trainer applies, as the virtual speed
    equipment: 8,     // kg, the bike weight the trainer gets (ble/userData.js)
    g:         9.81,
};

// metres per crank turn a road bike can have: 34-34 on a 2.1 m wheel to 53-11
const gearLimits = {min: 1.5, max: 11};

// seconds a trainer needs to settle on a new slope, and the seconds after it that make a gear
const gearSettle = 3;
const gearSamples = 4;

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

// the road the trainer is sent; {..., mass} with the mass it rides when that is not the one told
const sentRoad = {crr: road.crr, wind: road.wind};

// the mass the trainer applies on a slope: its own, else the rider and bike it is told
const roadMass = (trainer, weight) => trainer?.mass > 0 ? trainer.mass : (weight ?? 75) + road.equipment;

// {power: W, speed: m/s, weight: kg, trainer: {crr, wind, mass}} -> Number | null,
// the slope (%) at which this power at this speed stays the same on the trainer's road.
// null without speed or power: the caller falls back to a flat road.
function matchedSlope({power, speed: v, weight, trainer = sentRoad} = {}) {
    if(!(v > 1) || !(power > 0)) return null;
    const mass  = roadMass(trainer, weight);
    const air   = trainer.wind * v ** 3;
    const grade = ((power - air) / (v * mass * road.g) - trainer.crr) * 100;
    return clampSlope(grade);
}

// {power: W, grade: %, weight: kg, trainer: {crr, wind}} -> Number | null,
// the speed (m/s) at which this power holds on this slope, the inverse of matchedSlope:
// wind · v³ + mass · g · (grade + crr) · v = power, one positive root
function roadSpeed({power, grade, weight, trainer = sentRoad} = {}) {
    if(!(power > 0) || !Number.isFinite(grade)) return null;
    const mass = roadMass(trainer, weight);
    const f = (v) => trainer.wind * v ** 3 + mass * road.g * (grade / 100 + trainer.crr) * v - power;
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
function development({power, cadence, grade, weight, trainer} = {}) {
    if(!(cadence >= minCadence)) return null;
    const v = roadSpeed({power, grade, weight, trainer});
    return exists(v) && v > 0 ? v / (cadence / 60) : null;
}

// {power: W, cadence: rpm, development: m, weight: kg} -> Number | null,
// the slope (%) at which this power at this cadence in this gear stays the same
function gearSlope({power, cadence, development: metres, weight, trainer} = {}) {
    if(!(cadence >= minCadence) || !(metres > 0)) return null;
    return matchedSlope({power, speed: metres * cadence / 60, weight, trainer});
}

// {gear: m, cadence: rpm} -> Number | null, the wheel speed (m/s) in this gear at this cadence
function wheelSpeed({gear, cadence} = {}) {
    if(!(cadence >= minCadence) || !isGear(gear)) return null;
    return gear * cadence / 60;
}

const isGear = (metres) => metres >= gearLimits.min && metres <= gearLimits.max;

// [{power, cadence, slope}] -> Number | null, the gear (metres per crank turn) the rider rides,
// from the seconds on one slope once the trainer settled on it: the median, a shift or a
// surge in between moves it little
function learnedGear(samples = [], weight, trainer) {
    const settled = samples.slice(gearSettle);
    if(settled.length < gearSamples) return null;
    const gears = settled.slice(-gearSamples)
        .map(({power, cadence, slope}) => development({power, cadence, grade: slope, weight, trainer}));
    if(!gears.every(isGear)) return null;
    const sorted = [...gears].sort((a, b) => a - b);
    const mid = sorted.length / 2;
    const gear = sorted.length % 2 ? sorted[Math.floor(mid)] : (sorted[mid - 1] + sorted[mid]) / 2;
    // the rider shifted or surged within the seconds: no gear from them
    if(sorted.at(-1) / sorted[0] > 1.08) return null;
    return Math.round(gear * 100) / 100;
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

// measured and expected watts, the share off that is worth a correction -> Bool
function needsCorrection(measured, expected, threshold = correctionThreshold) {
    if(!(expected > 0) || !exists(measured)) return false;
    return Math.abs(measured - expected) / expected > threshold;
}

// {measured: W, expected: W, speed: m/s, weight: kg, trainer} -> Number | null,
// the slope change (%) that moves the measured power back to the expected one, at this speed:
// one watt more at the pedals per (speed · mass · g / 100) of slope
function slopeCorrection({measured, expected, speed: v, weight, trainer} = {}) {
    if(!(v > 1) || !(measured > 0) || !(expected > 0)) return null;
    const mass = roadMass(trainer, weight);
    return round1((expected - measured) / (v * mass * road.g) * 100);
}

// {measured: W, speed: m/s, grade: %, expected: W, ergSpeed: m/s} -> {slope, mass} | null,
// while the trainer's mass is not known: the power on the slope at the wheel speed gives the
// mass it rides (all else of the road is what it is sent), then the slope at which the ERG
// power holds at the ERG wheel speed on it. null on a slope too flat to tell the mass.
function massCorrection({measured, speed, grade, expected, ergSpeed} = {}) {
    if(!(ergSpeed > 1) || !(expected > 0)) return null;
    const mass = massFrom({power: measured, speed, grade, crr: road.crr, wind: road.wind});
    if(!exists(mass)) return null;
    const slope = matchedSlope({power: expected, speed: ergSpeed, trainer: {...sentRoad, mass}});
    return exists(slope) ? {slope, mass} : null;
}

// the cue in the pacing box status line
function handoverText(phase, seconds) {
    // short: one line in the narrowest pacing box
    if(phase === 'gear')   return `◆ Free in ${seconds} s · keep your gear`;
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

// Before a workout with free steps, on a trainer that cannot be told the rider's mass (FTMS): a
// short block that learns the mass the trainer rides, so the workout's first free step switches
// like the later ones. ERG at an easy power with the handover at its end, then free in that gear:
// the steady seconds on the slope give the mass.
const calibration = {erg: 45, free: 45, power: 0.5};

// {workout, rideKind, mode, protocol, trainer: Bool} -> Bool, whether to offer the calibration
function offersCalibration({workout, rideKind, mode, protocol, trainer} = {}) {
    if(rideKind !== 'workout' || mode !== 'erg' || protocol !== 'ftms' || !trainer) return false;
    const {count, all} = freeSteps(workout);
    return count > 0 && !all;
}

// Workout -> Workout, with the calibration in front (once): two intervals, so the ride view
// counts each part down and shows the free part as the next one
function withCalibration(workout) {
    if(!exists(workout) || workout.calibration) return workout;
    const erg = {duration: calibration.erg, power: calibration.power,
                 messages: [{offset: 0, message: 'Calibration: ride easy and steady, then keep that gear'}]};
    const free = {duration: calibration.free,
                  messages: [{offset: 0, message: 'Calibration: keep gear and cadence, ride steady'}]};
    const block = [{duration: erg.duration, steps: [erg]}, {duration: free.duration, steps: [free]}];
    return {...workout, calibration: true, intervals: [...block, ...(workout.intervals ?? [])]};
}

// ERG holds a power whatever the gear: a speed made from power follows the power, the
// flywheel's follows the gear. FE-C says which it is; FTMS cannot, so it is learned. On any
// road a speed made from power rises with the power, by at least the cube root (all air) and
// at most in step (all rolling):
//
//   (P₂/P₁)^⅓  ≤  v₂/v₁  ≤  P₂/P₁
//
// Two steady stretches outside that, with a margin for noise, are the flywheel's: the same
// power at another speed, more power at the same speed, more power at less speed.
const flywheel = {
    window:      6,    // seconds of one steady stretch in ERG
    powerSpread: 0.05, // power within a stretch
    speedSpread: 0.03, // speed within a stretch
    margin:      0.06, // around the speeds a power can give
    keep:        30,   // stretches kept
};

// [{power, speed}] (the last seconds in ERG) -> {power, speed} | null, a steady stretch
function ergStretch(seconds = []) {
    const last = seconds.slice(-flywheel.window);
    if(last.length < flywheel.window) return null;
    if(!last.every(s => s.power > 50 && s.speed > 1)) return null;
    const spread = (key) => Math.max(...last.map(s => s[key])) / Math.min(...last.map(s => s[key])) - 1;
    if(spread('power') > flywheel.powerSpread || spread('speed') > flywheel.speedSpread) return null;
    const mean = (key) => last.reduce((a, s) => a + s[key], 0) / last.length;
    return {power: mean('power'), speed: mean('speed')};
}

// {power, speed}, {power, speed} -> Bool, no road gives these two speeds for these two powers
function notFromPower(a, b) {
    const [low, high] = a.power <= b.power ? [a, b] : [b, a];
    const power = high.power / low.power;
    const speed = high.speed / low.speed;
    return speed < Math.cbrt(power) / (1 + flywheel.margin) || speed > power * (1 + flywheel.margin);
}

// [{power, speed}] -> Bool, the trainer's speed follows its flywheel, not its power
function speedFollowsFlywheel(stretches = []) {
    return stretches.some((a, i) => stretches.slice(i + 1).some(b => notFromPower(a, b)));
}

function restoreFlywheel(trainerId) {
    if(!trainerId) return false;
    try { return globalThis.localStorage?.getItem(`handoverFlywheel:${trainerId}`) === '1'; } catch(e) { return false; }
}

function backupFlywheel(trainerId) {
    if(!trainerId) return;
    try { globalThis.localStorage?.setItem(`handoverFlywheel:${trainerId}`, '1'); } catch(e) { return; }
}

// the rider's last gear on this trainer, for the first handover of the next ride
function restoreGear(trainerId) {
    if(!trainerId) return null;
    try {
        const x = parseFloat(globalThis.localStorage?.getItem(`handoverGear:${trainerId}`));
        return isGear(x) ? x : null;
    } catch(e) { return null; }
}

function backupGear(trainerId, metres) {
    if(!trainerId || !isGear(metres)) return;
    try { globalThis.localStorage?.setItem(`handoverGear:${trainerId}`, String(metres)); } catch(e) { return; }
}

export {
    leadIn,
    correctionThreshold,
    road,
    sentRoad,
    isFreeStep,
    leadInPhase,
    matchedSlope,
    clampSlope,
    needsCorrection,
    slopeCorrection,
    massCorrection,
    roadSpeed,
    development,
    settledPower,
    gearSlope,
    handoverText,
    freeSteps,
    calibration,
    offersCalibration,
    withCalibration,
    wheelSpeed,
    learnedGear,
    restoreGear,
    backupGear,
    flywheel,
    ergStretch,
    speedFollowsFlywheel,
    restoreFlywheel,
    backupFlywheel,
};
