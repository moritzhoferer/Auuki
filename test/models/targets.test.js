import {
    cadenceRange, secondaryStatus, secondaryPosition,
    worseTarget, rangeLabel, targetTexts, primaryMeasure,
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
        ['out',  'near', 'power'],
        ['near', 'near', 'power'],   // tie: power
        ['in',   'none', 'power'],   // no cadence sensor
        ['none', 'in',   'secondary'],
    ])('power %s, cadence %s -> %s', (power, secondary, worse) => {
        expect(worseTarget(s(power), s(secondary))).toBe(worse);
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
