import { exists, isObject as isObjectLike, isString, toFixed } from '../functions.js';
import { stepRange } from '../models/range.js';

const isObject = (x) => x !== null && isObjectLike(x);

//
// intervals.icu workout JSON (`workout_doc`)
//
// What intervals.icu returns for a planned workout (events with `resolve=true`)
// and what its workout dialog downloads as JSON. Not a published format: only the
// fields below are read, everything else is ignored.
//
//   doc   {steps, description, ftp, target, ...}
//   step  {text, duration, reps + steps, power, _power, hr, _hr, cadence,
//          ramp, freeride, maxeffort, distance, until_lap_press}
//   value {value?, start?, end?, units, target?}
//
// `_power` and `_hr` are the targets resolved to watts and bpm. `sportSettings`
// holds the athlete's zones and ids: never read, stored or logged here.
//
// Returns {meta, intervals}, the same shape as zwo.readToInterval, so the
// library, editor, graph and watch need no change.
//

// seconds of each slice of a ramp, as the .zwo Warmup / Ramp elements
const rampDx = 10;

// bpm either side of a single heart rate value, so it has a band to hit
const singleHeartRateBand = 3;

// Value -> Number | undefined
function number(x) {
    const value = Number(x);
    return (exists(x) && Number.isFinite(value)) ? value : undefined;
}

// Value -> {low?, high?, value?}
// a range from start / end, or a single value
function readValue(v) {
    if(!isObject(v)) return {};
    const start = number(v.start);
    const end   = number(v.end);
    const value = number(v.value);
    if(exists(start) && exists(end)) return {start, end, value: value ?? (start + end) / 2};
    if(exists(value)) return {value};
    return {};
}

// "3s" -> 3, anything else -> undefined (the default window applies)
function readAveraging(power) {
    const target = power?.target;
    if(!isString(target)) return undefined;
    const match = /^(\d+)s$/.exec(target.trim());
    return match ? parseInt(match[1]) : undefined;
}

// Step -> {value?, start?, end?} | undefined
// %ftp stays a fraction, so it follows the rider's FTP (as the .zwo export);
// any other unit (watts, zones, %mmp) is taken in watts as intervals.icu resolved it
function readPower(step = {}) {
    const power = step.power;
    if(!isObject(power)) return undefined;

    if(power.units === '%ftp') {
        const v = readValue(power);
        return scale(v, 1 / 100);
    }
    const resolved = readValue(step._power);
    // a single value ("110W") resolves with a band around it: keep it single,
    // the app puts its own band around single targets (zones stay ranges)
    const single = exists(number(power.value)) && !exists(power.start) && !exists(power.end);
    if(single && exists(resolved.value)) return {value: resolved.value};
    if(exists(resolved.value) || exists(resolved.start)) return resolved;
    if(power.units === 'w') return readValue(power);
    // no watts and no FTP to turn the value into a fraction
    return undefined;
}

function scale(v = {}, factor = 1) {
    const res = {};
    for(const key of ['value', 'start', 'end']) {
        if(exists(v[key])) res[key] = v[key] * factor;
    }
    return res;
}

// fractions keep 3 decimals (as the .zwo), watts are whole
function round(x) {
    return x < 9 ? toFixed(x, 3) : Math.round(x);
}

// Step -> {heartRateLow, heartRateHigh} | {}
function readHeartRate(step = {}) {
    if(!isObject(step.hr)) return {};
    const v = exists(step._hr) ? readValue(step._hr) :
              (step.hr.units === 'bpm' ? readValue(step.hr) : {});

    if(exists(v.start) && exists(v.end)) {
        return {
            heartRateLow:  Math.round(Math.min(v.start, v.end)),
            heartRateHigh: Math.round(Math.max(v.start, v.end)),
        };
    }
    if(exists(v.value) && v.value > 0) {
        const value = Math.round(v.value);
        return {heartRateLow: value - singleHeartRateBand, heartRateHigh: value + singleHeartRateBand};
    }
    console.warn(`intervals.icu workout: heart rate target in '${step.hr.units}' without bpm, ignored`);
    return {};
}

// Step -> {cadenceLow, cadenceHigh} | {cadence} | {}
function readCadence(step = {}) {
    const v = readValue(step.cadence);
    if(exists(v.start) && exists(v.end)) {
        return {
            cadenceLow:  Math.round(Math.min(v.start, v.end)),
            cadenceHigh: Math.round(Math.max(v.start, v.end)),
        };
    }
    if(exists(v.value) && v.value > 0) return {cadence: Math.round(v.value)};
    return {};
}

function messages(text) {
    return (isString(text) && text.trim() !== '') ? [{offset: 0, message: text.trim()}] : undefined;
}

// Step, String -> [Interval]
function readStep(step = {}, text = step.text) {
    const duration = number(step.duration);

    if(!(duration > 0)) {
        const why = exists(step.distance) ? 'distance' :
                    step.until_lap_press ? 'lap press' : 'no duration';
        console.warn(`intervals.icu workout: step '${step.text ?? ''}' (${why}) is not supported, skipped`);
        return [];
    }

    const free    = step.freeride === true || step.maxeffort === true;
    const power   = free ? undefined : readPower(step);
    const poweravg = free ? undefined : readAveraging(step.power);
    const targets = {...readCadence(step), ...readHeartRate(step)};
    const avg     = exists(poweravg) ? {poweravg} : {};
    const message = messages(text);
    const msg     = exists(message) ? {messages: message} : {};

    // a linear ramp: 10 s slices with a single power each, as the .zwo Warmup
    if(step.ramp === true && exists(power?.start) && exists(power?.end)) {
        const count = Math.max(1, Math.floor(duration / rampDx));
        const dx    = count > 1 ? (power.end - power.start) / (count - 1) : 0;
        const steps = [];
        for(let i = 0; i < count; i++) {
            const last = i === count - 1;
            steps.push({
                duration: last ? duration - rampDx * (count - 1) : rampDx,
                power: round(power.start + dx * i),
                ...avg,
                ...targets,
                ...(i === 0 ? msg : {}),
            });
        }
        return [{duration, steps}];
    }

    let p = {power: 0};
    if(exists(power?.start) && exists(power?.end)) {
        p = {
            power:     round(power.value),
            powerLow:  round(Math.min(power.start, power.end)),
            powerHigh: round(Math.max(power.start, power.end)),
        };
    } else if(exists(power?.value)) {
        p = {power: round(power.value)};
    }

    return [{duration, steps: [{duration, ...p, ...avg, ...targets, ...msg}]}];
}

// [Step] -> [Interval]
// repeat blocks are written out; the first step of each repeat is labeled
// "Work 1/3", as in the .zwo export of intervals.icu
function readSteps(steps = []) {
    const intervals = [];
    for(const step of (Array.isArray(steps) ? steps : [])) {
        if(!isObject(step)) continue;
        if(Array.isArray(step.steps)) {
            const reps = Math.max(1, parseInt(step.reps) || 1);
            for(let r = 1; r <= reps; r++) {
                step.steps.forEach((inner, i) => {
                    if(!isObject(inner)) return;
                    if(Array.isArray(inner.steps)) {
                        intervals.push(...readSteps([inner]));
                        return;
                    }
                    const text = (i === 0 && reps > 1 && inner.text) ? `${inner.text} ${r}/${reps}` : inner.text;
                    intervals.push(...readStep(inner, text));
                });
            }
            continue;
        }
        intervals.push(...readStep(step));
    }
    return intervals;
}

// String | Object -> Bool
function isWorkoutDoc(x) {
    let doc = x;
    if(isString(x)) {
        if(!/^\s*\{/.test(x)) return false;
        try { doc = JSON.parse(x); } catch(e) { return false; }
    }
    return isObject(doc) && Array.isArray(doc.steps);
}

// String, String -> String
// the file name without folder and extension
function nameFromFile(name = '') {
    return String(name).split(/[\\/]/).pop().replace(/\.json$/i, '').replace(/_/g, ' ').trim();
}

// String | Object, {name?} -> {meta, intervals}
function readToInterval(input, args = {}) {
    const doc       = isString(input) ? JSON.parse(input) : input;
    const ftp       = number(doc.ftp) > 0 ? Math.round(doc.ftp) : undefined;
    const intervals = readSteps(doc.steps);
    const duration  = intervals.reduce((acc, i) => acc + i.duration, 0);
    const name      = (isString(args.name) && args.name.trim()) ? args.name.trim() : 'Custom';

    if(exists(doc.target) && !['POWER', 'AUTO'].includes(doc.target)) {
        console.warn(`intervals.icu workout: target '${doc.target}', steps without power ride free`);
    }

    const meta = {
        author:      'intervals.icu',
        name,
        description: isString(doc.description) && doc.description ? doc.description : 'Custom',
        category:    'Custom',
        subcategory: '',
        sportType:   'bike',
        tags:        '',
        duration,
    };
    if(exists(ftp)) meta.ftpOverride = ftp;

    return {meta, intervals};
}

// watts two readings of the same target may differ by: the .zwo rounds its
// fractions to 3 decimals (about 0.1 W), the JSON is exact
const wattsTolerance = 2;

// FTP that turns fractions into watts for the comparison when neither file names one;
// both sides use the same, so it only sets the scale
const compareFtp = 250;

// {meta, intervals}, {meta, intervals} -> String, '' when they match
// The JSON may only add to the .zwo of the same workout (power averaging, heart
// rate), so its intervals must have the same count, durations and power ranges.
// Steps the JSON leads by heart rate alone have no power to compare.
function mismatch(fromJson, fromZwo) {
    const a = fromJson?.intervals ?? [];
    const b = fromZwo?.intervals ?? [];
    const ftp = fromJson?.meta?.ftpOverride ?? fromZwo?.meta?.ftpOverride ?? compareFtp;

    if(a.length !== b.length) return `${a.length} intervals, the .zwo has ${b.length}`;
    for(let i = 0; i < a.length; i++) {
        if(Math.abs((a[i].duration ?? 0) - (b[i].duration ?? 0)) > 1) {
            return `interval ${i + 1} lasts ${a[i].duration} s, in the .zwo ${b[i].duration} s`;
        }
        const step = a[i].steps?.[0] ?? {};
        const hrOnly = exists(step.heartRateLow) && !(step.power > 0) && !exists(step.powerLow);
        if(hrOnly) continue;
        const x = stepRange(step, ftp);
        const y = stepRange(b[i].steps?.[0], ftp);
        if(Math.abs(x.low - y.low) > wattsTolerance || Math.abs(x.high - y.high) > wattsTolerance) {
            return `interval ${i + 1} targets ${x.low}–${x.high} W, the .zwo ${y.low}–${y.high} W`;
        }
    }
    return '';
}

const intervalsIcu = {
    mismatch,
    isWorkoutDoc,
    nameFromFile,
    readAveraging,
    readToInterval,
};

export { intervalsIcu };
