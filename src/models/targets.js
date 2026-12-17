import { exists } from '../functions.js';
import { rangeStatus, gaugePosition, hasRange, stepRange, scaleRange } from './range.js';

//
// Secondary targets of a workout step: a range next to the power target that the
// rider follows by feel: heart rate or cadence. The pacing box draws any kind with a
// range the same way (see <pacing-box> in views/ride.js).
//

const noRange = Object.freeze({low: 0, high: 0});

// rpm either side of a single cadence value (Cadence="90"), so it has a band to hit
const singleCadenceBand = 3;

// rpm outside the range that still count as 'near'
const cadenceTolerance = 5;

// bpm outside the range that still count as 'near'
const heartRateTolerance = 5;

const kinds = {
    heartRate: {kind: 'heartRate', unit: 'bpm', tolerance: heartRateTolerance},
    cadence:   {kind: 'cadence',   unit: 'rpm', tolerance: cadenceTolerance},
};

// Step -> {low: Int, high: Int}, the heart rate range in bpm
function heartRateRange(step = {}) {
    if(exists(step.heartRateLow) && exists(step.heartRateHigh)) {
        const low  = Math.round(Math.min(step.heartRateLow, step.heartRateHigh));
        const high = Math.round(Math.max(step.heartRateLow, step.heartRateHigh));
        return high > 0 ? {low, high} : {...noRange};
    }
    return {...noRange};
}

// the order the one secondary slot is filled in when a step has more than one
const secondaryOrder = ['heartRate', 'cadence'];

// {heartRate?: {low, high}, cadence?: {low, high}} -> String | ''
// the kind the secondary slot shows: heart rate before cadence
function secondaryKind(ranges = {}) {
    return secondaryOrder.find(kind => hasRange(ranges[kind] ?? noRange)) ?? '';
}

// Step -> String, e.g. '112–135 bpm', '' without a secondary target
function secondaryLabel(step = {}) {
    const ranges = {heartRate: heartRateRange(step), cadence: cadenceRange(step)};
    const kind   = secondaryKind(ranges);
    return kind ? rangeLabel(ranges[kind], kinds[kind].unit) : '';
}

// Step -> {low: Int, high: Int}
// ranges are kept as written, a single value gets the ±3 rpm band
function cadenceRange(step = {}) {
    if(exists(step.cadenceLow) && exists(step.cadenceHigh)) {
        const low  = Math.round(Math.min(step.cadenceLow, step.cadenceHigh));
        const high = Math.round(Math.max(step.cadenceLow, step.cadenceHigh));
        return high > 0 ? {low, high} : {...noRange};
    }
    if(exists(step.cadence) && step.cadence > 0) {
        const value = Math.round(step.cadence);
        return {low: Math.max(0, value - singleCadenceBand), high: value + singleCadenceBand};
    }
    return {...noRange};
}

function isSecondaryMeasurement(value, kind) {
    return Number.isFinite(value) && (kind === 'heartRate' ? value > 0 : value >= 0);
}

// Number, {low, high}, String -> {zone, side}
function secondaryStatus(value, range = noRange, kind = 'cadence') {
    if(!isSecondaryMeasurement(value, kind)) return {zone: 'none', side: 'none'};
    return rangeStatus(value, range, kinds[kind]?.tolerance ?? 0);
}

// Number, {low, high}, String -> Number (0 - 100)
function secondaryPosition(value, range = noRange, kind = 'cadence') {
    return gaugePosition(value, range, kinds[kind]?.tolerance ?? 0);
}

// zones from best to worst; 'none' never beats a real status
const zoneRank = {none: 0, in: 1, near: 2, out: 3};

// {zone, side}, {zone, side} -> 'primary' | 'secondary'
// the target the pacing box follows: the worse status first, the primary on a tie
function worseTarget(primary = {zone: 'none'}, secondary = {zone: 'none'}) {
    return (zoneRank[secondary.zone] ?? 0) > (zoneRank[primary.zone] ?? 0) ? 'secondary' : 'primary';
}

// the status line: what to do first, then which measure and how far.
// "In range" only shows when every target is in range, so it is the same for all.
// Heart rate answers effort with a delay: build and back off, not push.
const statusTexts = {
    in: '● IN RANGE · hold it',
    power: {
        'near-low':  '▼ PUSH · power a bit low',
        'out-low':   '▼ PUSH · power too low',
        'near-high': '▲ EASE OFF · power a bit high',
        'out-high':  '▲ EASE OFF · power too high',
    },
    heartRate: {
        'near-low':  '▼ BUILD · heart rate a bit low',
        'out-low':   '▼ BUILD · heart rate too low',
        'near-high': '▲ BACK OFF · heart rate a bit high',
        'out-high':  '▲ BACK OFF · heart rate too high',
    },
    cadence: {
        'near-low':  '▼ SPIN UP · cadence a bit low',
        'out-low':   '▼ SPIN UP · cadence too low',
        'near-high': '▲ SPIN DOWN · cadence a bit high',
        'out-high':  '▲ SPIN DOWN · cadence too high',
    },
};

// {zone, side}, String -> String
function statusText(status = {zone: 'none'}, measure = 'power') {
    if(status.zone === 'none') return '';
    if(status.zone === 'in') return statusTexts.in;
    return statusTexts[measure]?.[`${status.zone}-${status.side}`] ?? '';
}

// the cue between the value and the gauge
const secondaryCue = {low: '↑', high: '↓'};

// {low, high}, String -> String
function rangeLabel(range = noRange, unit = '') {
    if(!hasRange(range)) return '';
    const text = range.low === range.high ? `${range.low}` : `${range.low}–${range.high}`;
    return unit ? `${text} ${unit}` : text;
}

//
// Every target of a step, by measure. A step names the measure that leads in
// `primary`; without it the first of measureOrder the step has leads. The others
// are secondary.
//   power       powerLow / powerHigh or power (fractions of FTP or watts)
//   heartRate   heartRateLow / heartRateHigh in bpm (intervals.icu JSON)
//   slope       slope in %
//   cadence     cadenceLow / cadenceHigh or cadence in rpm
//
const measureOrder = ['power', 'heartRate', 'slope', 'cadence'];

const measures = {
    power:     {key: 'power',     title: 'Power'},
    heartRate: {key: 'heartRate', title: 'Heart rate'},
    slope:     {key: 'slope',     title: 'Slope'},
    cadence:   {key: 'cadence',   title: 'Cadence'},
};

function hasPower(step = {}) {
    return (exists(step.powerLow) && exists(step.powerHigh)) || step.power > 0;
}

// Step, Int, Int -> {power?: String, heartRate?: String, slope?: String, cadence?: String}
// the text of each target the step has; single power values get the ±3 % band
function targetTexts(step = {}, ftp = 0, intensity = 100) {
    const texts = {};
    if(hasPower(step)) {
        const range = scaleRange(stepRange(step, ftp), intensity);
        texts.power = `${range.low}–${range.high} W`;
    }
    const heartRate = rangeLabel(heartRateRange(step), 'bpm');
    if(heartRate) texts.heartRate = heartRate;
    if(exists(step.slope)) texts.slope = `${Number(step.slope).toFixed(1)} %`;
    const cadence = rangeLabel(cadenceRange(step), 'rpm');
    if(cadence) texts.cadence = cadence;
    return texts;
}

// Step -> String, the measure that leads the step, '' for a step without targets
function primaryMeasure(step = {}, texts = targetTexts(step)) {
    if(exists(step.primary) && exists(texts[step.primary])) return step.primary;
    return measureOrder.find(key => exists(texts[key])) ?? '';
}

// [Step], Int -> [{key, title}]
// the columns of a workout, in the order of the hierarchy: the measures that lead a
// step first, then the secondary ones, each group in workout order
function targetColumns(steps = [], ftp = 0) {
    const seen = new Map();   // key -> {primary: Bool, first: Int}
    steps.forEach((step, i) => {
        const texts   = targetTexts(step, ftp);
        const primary = primaryMeasure(step, texts);
        for(const key of measureOrder) {
            if(!exists(texts[key])) continue;
            const entry = seen.get(key) ?? {primary: false, first: i};
            entry.primary = entry.primary || key === primary;
            seen.set(key, entry);
        }
    });
    const keys = [...seen.keys()].sort((a, b) => {
        const A = seen.get(a), B = seen.get(b);
        if(A.primary !== B.primary) return A.primary ? -1 : 1;
        if(A.first !== B.first) return A.first - B.first;
        return measureOrder.indexOf(a) - measureOrder.indexOf(b);
    });
    return keys.map(key => measures[key]);
}

export {
    noRange,
    singleCadenceBand,
    cadenceTolerance,
    heartRateTolerance,
    kinds,
    cadenceRange,
    heartRateRange,
    secondaryOrder,
    secondaryKind,
    secondaryLabel,
    isSecondaryMeasurement,
    secondaryStatus,
    secondaryPosition,
    worseTarget,
    statusTexts,
    statusText,
    secondaryCue,
    rangeLabel,
    measures,
    measureOrder,
    targetTexts,
    primaryMeasure,
    targetColumns,
};
