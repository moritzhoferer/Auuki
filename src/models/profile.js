import { exists, empty } from '../functions.js';
import { stepRange, scaleRange } from './range.js';
import { targetTexts, targetColumns } from './targets.js';

//
// Helpers for the ride panel: workout geometry, position and labels.
// Times are in seconds, power in watts.
//

function intervalsOf(workout = {}) {
    return workout?.intervals ?? [];
}

// Workout -> Int
function workoutDuration(workout) {
    return intervalsOf(workout).reduce((acc, interval) => acc + (interval.duration ?? 0), 0);
}

// Workout, Int, Int -> Int
// seconds done in the workout, lapTime is the remaining time in the interval
function workoutPosition(workout, intervalIndex = 0, lapTime = 0) {
    const intervals = intervalsOf(workout);
    let done = 0;

    for(let i = 0; i < Math.min(intervalIndex, intervals.length); i++) {
        done += intervals[i].duration ?? 0;
    }

    const current = intervals[intervalIndex]?.duration ?? 0;

    return done + Math.max(0, current - lapTime);
}

// Step, Int -> Number
// intensity of a step as a fraction of FTP, slope steps get a mild default
function stepIntensity(step = {}, ftp = 0) {
    if(exists(step.power) && step.power > 0) {
        if(step.power < 9) return step.power;
        return ftp > 0 ? step.power / ftp : 0;
    }
    if(exists(step.slope)) return 0.5;
    return 0.3;
}

// Workout, Int -> [{start, duration, intensity, interval}]
// interval is the index of the interval the step belongs to
function profileBlocks(workout, ftp = 0) {
    const blocks = [];
    let cursor = 0;

    intervalsOf(workout).forEach((interval, index) => {
        for(const step of interval.steps ?? []) {
            const duration = step.duration ?? 0;
            if(duration <= 0) continue;
            blocks.push({start: cursor, duration, intensity: stepIntensity(step, ftp), interval: index});
            cursor += duration;
        }
    });

    return blocks;
}

// [Number], Int -> [Number]
// trailing moving average
function smooth(values = [], window = 10) {
    const result = [];
    let sum = 0;

    for(let i = 0; i < values.length; i++) {
        sum += values[i];
        if(i >= window) sum -= values[i - window];
        result.push(sum / Math.min(i + 1, window));
    }

    return result;
}

// Step -> String
// the step's own text at its start, as written in the workout file
function stepLabel(step = {}, ftp = 0) {
    const messages = step?.messages ?? [];
    const message  = messages.find(m => (m.offset ?? 0) === 0);
    if(!exists(message) || empty(message.message ?? '')) return '';
    return ftpWatts(message.message.replace(/^[\s-]+/, '').trim(), ftp);
}

// String, Int -> String
// a share of FTP in workout text gets the rider's watts: "aim for 81% of FTP" ->
// "aim for 81% of FTP (162 W)". Without an FTP, or with the watts already there, unchanged.
function ftpWatts(text = '', ftp = 0) {
    if(!(ftp > 0)) return text;
    return text.replace(/(\d+(?:\.\d+)?)\s?%\s*(?:of\s+)?FTP\b(?!\s*\()/gi,
        (match, percent) => `${match} (${Math.round(ftp * parseFloat(percent) / 100)} W)`);
}

// Interval, Int -> String
// target range of an interval's first step for the 'up next' card,
// the same range the pacing gauge uses (single targets get the ±3 % band)
function intervalTarget(interval = {}, ftp = 0, intensity = 100) {
    const step = interval?.steps?.[0] ?? {};

    if((exists(step.powerLow) && exists(step.powerHigh)) || step.power > 0) {
        const range = scaleRange(stepRange(step, ftp), intensity);
        return `${range.low}–${range.high} W`;
    }
    if(exists(step.slope)) {
        return `${step.slope.toFixed(1)} %`;
    }
    return '';
}

// Interval, Int -> String
// the target range as % of FTP, the same range as the watts (single targets get the ±3 % band),
// '' for slope or free steps
function intervalPercent(interval = {}, ftp = 0) {
    const step = interval?.steps?.[0] ?? {};
    const hasPower = (exists(step.powerLow) && exists(step.powerHigh)) || step.power > 0;
    if(!hasPower) return '';

    // without an FTP, fraction targets still give a percentage: range them against 1.0
    const base  = ftp > 0 ? ftp : 100;
    const range = stepRange(step, base);
    const low   = Math.round(100 * range.low / base);
    const high  = Math.round(100 * range.high / base);
    return low === high ? `${low} %` : `${low}–${high} %`;
}

// Workout, Int -> [{index, start, duration, values: {power, heartRate, slope, cadence}, label}]
// one row per interval for the ready check's interval table, values by measure (see models/targets.js)
function intervalRows(workout, ftp = 0) {
    let start = 0;

    return intervalsOf(workout).map((interval, index) => {
        const duration = interval.duration ?? 0;
        const step = interval?.steps?.[0] ?? {};
        const row = {
            index,
            start,
            duration,
            values: targetTexts(step, ftp),
            label:  stepLabel(step, ftp),
        };
        start += duration;
        return row;
    });
}

// Workout, Int -> [{key, title}]
// the target columns of the ready check, primary measures first
function intervalColumns(workout, ftp = 0) {
    return targetColumns(intervalsOf(workout).map(interval => interval?.steps?.[0] ?? {}), ftp);
}

export {
    workoutDuration,
    workoutPosition,
    stepIntensity,
    profileBlocks,
    smooth,
    stepLabel,
    ftpWatts,
    intervalTarget,
    intervalPercent,
    intervalRows,
    intervalColumns,
};
