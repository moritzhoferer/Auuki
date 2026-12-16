import {
    workoutDuration, workoutPosition, stepIntensity, profileBlocks, smooth, stepLabel, ftpWatts, intervalTarget,
    intervalPercent, intervalRows, intervalColumns,
} from '../../src/models/profile.js';

const ftp = 295;

const workout = {
    intervals: [
        {duration: 1800, steps: [{duration: 1800, power: 0.559, powerLow: 0.474, powerHigh: 0.644,
                                  messages: [{offset: 0, duration: 10, message: 'Press lap'}]}]},
        {duration: 1500, steps: [{duration: 1500, power: 0.915, powerLow: 0.898, powerHigh: 0.932}]},
        {duration: 300,  steps: [{duration: 300, power: 1.0}]},
        {duration: 120,  steps: [{duration: 60, slope: 2}, {duration: 60, slope: 4}]},
    ],
};

describe('workout geometry', () => {
    test('duration is the sum of the intervals', () => {
        expect(workoutDuration(workout)).toBe(3720);
        expect(workoutDuration(undefined)).toBe(0);
    });

    test('position from interval index and remaining lap time', () => {
        expect(workoutPosition(workout, 0, 1800)).toBe(0);
        expect(workoutPosition(workout, 0, 1700)).toBe(100);
        expect(workoutPosition(workout, 1, 1500)).toBe(1800);
        expect(workoutPosition(workout, 1, 0)).toBe(3300);
        expect(workoutPosition(workout, 3, 60)).toBe(3660);
    });

    test('blocks per step with start, duration and intensity', () => {
        const blocks = profileBlocks(workout, ftp);
        expect(blocks.length).toBe(5);
        expect(blocks[0]).toEqual({start: 0, duration: 1800, intensity: 0.559, interval: 0});
        expect(blocks[1].start).toBe(1800);
        expect(blocks[4]).toEqual({start: 3660, duration: 60, intensity: 0.5, interval: 3});
    });

    test('intensity of watt and slope steps', () => {
        expect(stepIntensity({power: 295}, ftp)).toBe(1);
        expect(stepIntensity({slope: 3}, ftp)).toBe(0.5);
        expect(stepIntensity({}, ftp)).toBe(0.3);
    });
});

describe('smooth', () => {
    test('trailing moving average', () => {
        expect(smooth([10, 20, 30, 40], 2)).toEqual([10, 15, 25, 35]);
        expect(smooth([], 10)).toEqual([]);
    });
});

describe('labels and targets', () => {
    test('label is the step text at offset 0', () => {
        expect(stepLabel(workout.intervals[0].steps[0])).toBe('Press lap');
        expect(stepLabel(workout.intervals[1].steps[0])).toBe('');
        expect(stepLabel({messages: [{offset: 30, message: 'later'}]})).toBe('');
        expect(stepLabel({messages: [{offset: 0, message: '- Warm up 10m'}]})).toBe('Warm up 10m');
        expect(stepLabel(undefined)).toBe('');
    });

    test('next interval target', () => {
        expect(intervalTarget(workout.intervals[1], ftp)).toBe('265–275 W');
        expect(intervalTarget(workout.intervals[2], ftp)).toBe('286–304 W');
        expect(intervalTarget(workout.intervals[3], ftp)).toBe('2.0 %');
        expect(intervalTarget({}, ftp)).toBe('');
        // workout intensity scales the shown target, slope stays as written
        expect(intervalTarget(workout.intervals[1], ftp, 95)).toBe('252–261 W');
        expect(intervalTarget(workout.intervals[3], ftp, 95)).toBe('2.0 %');
    });
});

describe('interval table', () => {
    test('percent of FTP as the same range as the watts', () => {
        expect(intervalPercent(workout.intervals[0], ftp)).toBe('47–64 %');
        expect(intervalPercent(workout.intervals[2], ftp)).toBe('97–103 %');
        expect(intervalPercent({steps: [{power: 150}]}, 300)).toBe('49–52 %');
        expect(intervalPercent(workout.intervals[3], ftp)).toBe('');
    });

    test('one row per interval with start, target and label', () => {
        const rows = intervalRows(workout, ftp);
        expect(rows.length).toBe(4);
        expect(rows[0]).toEqual({index: 0, start: 0, duration: 1800,
            values: {power: '140–190 W'}, label: 'Press lap'});
        expect(rows[2].start).toBe(3300);
        expect(rows[3].values).toEqual({slope: '2.0 %'});
        expect(intervalRows(undefined)).toEqual([]);
    });
});

describe('interval rows with a cadence target', () => {
    test('the cadence range is the row\'s second target', () => {
        const rows = intervalRows({intervals: [
            {duration: 60, steps: [{duration: 60, power: 0.65, powerLow: 0.6, powerHigh: 0.7, cadenceLow: 100, cadenceHigh: 110}]},
            {duration: 60, steps: [{duration: 60, power: 0.72, cadence: 95}]},
            {duration: 60, steps: [{duration: 60, power: 0.5}]},
        ]}, 200);
        expect(rows.map(r => r.values.cadence)).toEqual(['100–110 rpm', '92–98 rpm', undefined]);
    });
});

describe('interval columns', () => {
    const keys = (workout) => intervalColumns(workout, 200).map(c => c.key);

    test('named after the measure, no % FTP', () => {
        expect(intervalColumns(workout, ftp).map(c => c.title)).toEqual(['Power', 'Slope']);
    });

    test('a cadence target comes after power', () => {
        expect(keys({intervals: [
            {duration: 60, steps: [{duration: 60, power: 0.5}]},
            {duration: 60, steps: [{duration: 60, power: 0.6, cadenceLow: 100, cadenceHigh: 110}]},
        ]})).toEqual(['power', 'cadence']);
    });

    test('heart rate primary, power second: Heart rate first, then Power', () => {
        expect(keys({intervals: [
            {duration: 600, steps: [{duration: 600, primary: 'heartRate', heartRateLow: 130, heartRateHigh: 145, power: 0.7}]},
            {duration: 300, steps: [{duration: 300, primary: 'heartRate', heartRateLow: 120, heartRateHigh: 130}]},
        ]})).toEqual(['heartRate', 'power']);
    });

    test('a measure that leads any step comes before the secondary ones', () => {
        expect(keys({intervals: [
            {duration: 60, steps: [{duration: 60, power: 0.6, cadenceLow: 100, cadenceHigh: 110}]},
            {duration: 60, steps: [{duration: 60, cadenceLow: 60, cadenceHigh: 70}]},       // cadence only
            {duration: 60, steps: [{duration: 60, heartRateLow: 120, heartRateHigh: 130}]}, // HR only
        ]})).toEqual(['power', 'cadence', 'heartRate']);
    });

    test('no targets, no columns', () => {
        expect(keys({intervals: [{duration: 60, steps: [{duration: 60}]}]})).toEqual([]);
    });
});

describe('FTP shares in workout text get watts', () => {
    test('a share of FTP gets the rider watts', () => {
        expect(ftpWatts('Free 1 of 3: aim for 81% of FTP', 200)).toBe('Free 1 of 3: aim for 81% of FTP (162 W)');
        expect(ftpWatts('hold 95 % FTP, then 105% ftp', 250)).toBe('hold 95 % FTP (238 W), then 105% ftp (263 W)');
    });

    test('without FTP, or with watts already there: unchanged', () => {
        expect(ftpWatts('aim for 81% of FTP', 0)).toBe('aim for 81% of FTP');
        expect(ftpWatts('aim for 81% of FTP (160 W)', 200)).toBe('aim for 81% of FTP (160 W)');
        expect(ftpWatts('90% effort', 200)).toBe('90% effort');
    });

    test('the interval rows show it', () => {
        const step = {duration: 60, messages: [{offset: 0, message: 'aim for 81% of FTP'}]};
        expect(stepLabel(step, 242)).toBe('aim for 81% of FTP (196 W)');
        expect(stepLabel(step)).toBe('aim for 81% of FTP');
    });
});
