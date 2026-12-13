//
// Free steps in ERG (issue #44): a step without a power target (a FreeRide, or a step led by
// another measure) has nothing for ERG to hold. The trainer hands over to slope mode before
// the step, so the free step starts where the rider is, in the gear they chose:
//
//   −15 s  ERG still holds the step's power: choose your gear (shifting costs nothing)
//    −8 s  slope at which the current power at the current speed stays the same
//    −4 s  one correction, only if power is off by more than ±10 % (about one gear)
//     0 s  nothing changes: the rider sets the pace with legs and gears
//
// The lead-in is app behaviour over the end of the step before, not a workout interval.
//

import { exists } from '../functions.js';
import { windResistance } from '../physics.js';

const leadIn = {
    gear:   15, // seconds before the free step: choose your gear
    steady:  8, // switch to the matched slope
    check:   4, // one correction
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
    handoverText,
    freeSteps,
    restoreOffset,
    backupOffset,
};
