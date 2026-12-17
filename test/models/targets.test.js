import {
    cadenceRange, secondaryStatus, secondaryPosition,
    worseTarget, statusText, rangeLabel, targetTexts, primaryMeasure,
    heartRateRange, secondaryKind, secondaryLabel,
} from '../../src/models/targets.js';

describe('cadence range of a step', () => {
    test('a range is kept as written', () => {
        expect(cadenceRange({cadenceLow: 100, cadenceHigh: 110})).toEqual({low: 100, high: 110});
        expect(cadenceRange({cadenceLow: 110, cadenceHigh: 100})).toEqual({low: 100, high: 110});
    });

    test('a single value gets a ±3 rpm band', () => {
        expect(cadenceRange({cadence: 90})).toEqual({low: 87, high: 93});
    });

    test('the range wins over the midpoint', () => {
        expect(cadenceRange({cadence: 105, cadenceLow: 100, cadenceHigh: 110})).toEqual({low: 100, high: 110});
    });

    test('no cadence, no target', () => {
        expect(cadenceRange({power: 0.8})).toEqual({low: 0, high: 0});
        expect(cadenceRange({cadence: 0})).toEqual({low: 0, high: 0});
    });
});

describe('secondary status', () => {
    const range = {low: 100, high: 110};

    test.each([
        [105, 'in',   'in'],
        [97,  'near', 'low'],
        [80,  'out',  'low'],
        [114, 'near', 'high'],
        [130, 'out',  'high'],
    ])('%i rpm is %s (%s)', (rpm, zone, side) => {
        expect(secondaryStatus(rpm, range)).toEqual({zone, side});
    });

    test('missing cadence and missing heart rate produce no status', () => {
        expect(secondaryStatus(undefined, range)).toEqual({zone: 'none', side: 'none'});
        expect(secondaryStatus(0, range, 'heartRate')).toEqual({zone: 'none', side: 'none'});
        expect(secondaryStatus(0, range, 'cadence')).toEqual({zone: 'out', side: 'low'});
    });

    test('the gauge has the range edges at 30 % and 70 %', () => {
        expect(secondaryPosition(100, range)).toBe(30);
        expect(secondaryPosition(110, range)).toBe(70);
        expect(secondaryPosition(50, range)).toBe(0);
    });
});

describe('the worse target colours the box', () => {
    const s = (zone) => ({zone});

    test.each([
        ['in',   'out',  'secondary'],
        ['near', 'out',  'secondary'],
        ['out',  'near', 'primary'],
        ['near', 'near', 'primary'],   // tie: the primary
        ['out',  'out',  'primary'],   // tie: the primary
        ['in',   'none', 'primary'],   // no secondary sensor
        ['none', 'in',   'secondary'],
    ])('primary %s, secondary %s -> %s', (primary, secondary, worse) => {
        expect(worseTarget(s(primary), s(secondary))).toBe(worse);
    });
});

describe('status line', () => {
    test.each([
        ['power',     'near', 'low',  '▼ PUSH · power a bit low'],
        ['power',     'out',  'high', '▲ EASE OFF · power too high'],
        ['heartRate', 'near', 'high', '▲ BACK OFF · heart rate a bit high'],
        ['heartRate', 'out',  'low',  '▼ BUILD · heart rate too low'],
        ['cadence',   'near', 'low',  '▼ SPIN UP · cadence a bit low'],
        ['cadence',   'out',  'high', '▲ SPIN DOWN · cadence too high'],
    ])('%s %s %s', (measure, zone, side, text) => {
        expect(statusText({zone, side}, measure)).toBe(text);
    });

    test('in range is the same for every measure, none is empty', () => {
        for(const measure of ['power', 'heartRate', 'cadence']) {
            expect(statusText({zone: 'in', side: 'none'}, measure)).toBe('● IN RANGE · hold it');
            expect(statusText({zone: 'none', side: 'none'}, measure)).toBe('');
        }
    });
});

test('range label', () => {
    expect(rangeLabel({low: 100, high: 110}, 'rpm')).toBe('100–110 rpm');
    expect(rangeLabel({low: 100, high: 110})).toBe('100–110');
    expect(rangeLabel({low: 0, high: 0}, 'rpm')).toBe('');
});

describe('targets of a step by measure', () => {
    test('texts for each measure', () => {
        expect(targetTexts({power: 0.65, powerLow: 0.6, powerHigh: 0.7, cadenceLow: 100, cadenceHigh: 110}, 200))
            .toEqual({power: '120–140 W', cadence: '100–110 rpm'});
        expect(targetTexts({heartRateLow: 145, heartRateHigh: 130})).toEqual({heartRate: '130–145 bpm'});
        expect(targetTexts({slope: 2})).toEqual({slope: '2.0 %'});
        expect(targetTexts({})).toEqual({});
    });

    test('the step names its primary, otherwise power leads', () => {
        const step = {power: 0.7, heartRateLow: 130, heartRateHigh: 145};
        expect(primaryMeasure(step)).toBe('power');
        expect(primaryMeasure({...step, primary: 'heartRate'})).toBe('heartRate');
        // a primary the step has no target for is ignored
        expect(primaryMeasure({power: 0.7, primary: 'heartRate'})).toBe('power');
        expect(primaryMeasure({cadence: 90})).toBe('cadence');
        expect(primaryMeasure({})).toBe('');
    });
});

describe('heart rate as a secondary target', () => {
    test('range in bpm, ordered; none without both ends', () => {
        expect(heartRateRange({heartRateLow: 135, heartRateHigh: 112})).toEqual({low: 112, high: 135});
        expect(heartRateRange({heartRateLow: 112})).toEqual({low: 0, high: 0});
        expect(heartRateRange()).toEqual({low: 0, high: 0});
    });

    test('heart rate takes the secondary slot before cadence', () => {
        const hr = {low: 112, high: 135}, rpm = {low: 85, high: 95}, none = {low: 0, high: 0};
        expect(secondaryKind({heartRate: hr, cadence: rpm})).toBe('heartRate');
        expect(secondaryKind({heartRate: none, cadence: rpm})).toBe('cadence');
        expect(secondaryKind({heartRate: none, cadence: none})).toBe('');
        expect(secondaryKind()).toBe('');
    });

    test('label of the secondary target', () => {
        expect(secondaryLabel({heartRateLow: 112, heartRateHigh: 135, cadenceLow: 85, cadenceHigh: 95})).toBe('112–135 bpm');
        expect(secondaryLabel({cadenceLow: 85, cadenceHigh: 95})).toBe('85–95 rpm');
        expect(secondaryLabel({power: 0.5})).toBe('');
    });

    test('status words for heart rate', () => {
        expect(secondaryStatus(140, {low: 112, high: 135}, 'heartRate')).toEqual({zone: 'near', side: 'high'});
        expect(secondaryStatus(100, {low: 112, high: 135}, 'heartRate')).toEqual({zone: 'out', side: 'low'});
        expect(secondaryStatus(0, {low: 112, high: 135}, 'heartRate').zone).toBe('none');
    });
});
