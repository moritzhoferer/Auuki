/**
 * @jest-environment jsdom
 */

import { intervalsIcu } from '../../src/workouts/intervals-icu.js';
import { zwo } from '../../src/workouts/zwo.js';

// demo values only (FTP 250), never a real export
const surges = {
    ftp: 250, target: 'POWER', duration: 1020,
    description: 'Demo surges',
    steps: [
        {text: 'Warm-up', duration: 480,
         power: {start: 120, end: 140, units: 'w', target: '30s'},
         _power: {value: 130.0, start: 120.0, end: 140.0}},
        {text: 'Surges 3x', duration: 540, reps: 3, steps: [
            {text: 'Work', duration: 60,
             power: {start: 220, end: 240, units: 'w', target: '3s'},
             _power: {value: 230.0, start: 220.0, end: 240.0}},
            {text: 'Recovery', duration: 120,
             power: {start: 110, end: 130, units: 'w', target: '30s'},
             _power: {value: 120.0, start: 110.0, end: 130.0}},
        ]},
    ],
};

describe('intervals.icu workout JSON', () => {

    test('steps, repeats, labels and power averaging', () => {
        const { meta, intervals } = intervalsIcu.readToInterval(JSON.stringify(surges), {name: 'Surges'});

        expect(meta.name).toBe('Surges');
        expect(meta.description).toBe('Demo surges');
        expect(meta.duration).toBe(1020);
        expect(meta.ftpOverride).toBe(250);
        expect(intervals.length).toBe(7);

        expect(intervals[0]).toEqual({duration: 480, steps: [{
            duration: 480, power: 130, powerLow: 120, powerHigh: 140, poweravg: 30,
            messages: [{offset: 0, message: 'Warm-up'}],
        }]});
        expect(intervals[1]).toEqual({duration: 60, steps: [{
            duration: 60, power: 230, powerLow: 220, powerHigh: 240, poweravg: 3,
            messages: [{offset: 0, message: 'Work 1/3'}],
        }]});
        expect(intervals[2].steps[0].messages).toEqual([{offset: 0, message: 'Recovery'}]);
        expect(intervals[2].steps[0].poweravg).toBe(30);
        expect(intervals[5].steps[0].messages[0].message).toBe('Work 3/3');
    });

    test('heart rate as a secondary target, in bpm from _hr', () => {
        const { intervals } = intervalsIcu.readToInterval({ftp: 250, steps: [
            {text: 'Endurance', duration: 1200,
             power: {start: 190, end: 200, units: 'w', target: '10s'},
             hr: {start: 60, end: 72, units: '%hr'},
             _power: {value: 195, start: 190, end: 200},
             _hr: {value: 123.5, start: 112, end: 135}},
        ]});
        const step = intervals[0].steps[0];
        expect(step.powerLow).toBe(190);
        expect(step.powerHigh).toBe(200);
        expect(step.heartRateLow).toBe(112);
        expect(step.heartRateHigh).toBe(135);
        expect(step.poweravg).toBe(10);
    });

    test('a single heart rate value gets a ±3 bpm band; %hr without bpm is ignored', () => {
        const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
        const { intervals } = intervalsIcu.readToInterval({steps: [
            {duration: 60, power: {value: 50, units: '%ftp'}, hr: {value: 140, units: 'bpm'}},
            {duration: 60, power: {value: 50, units: '%ftp'}, hr: {value: 70, units: '%hr'}},
        ]});
        expect(intervals[0].steps[0]).toMatchObject({heartRateLow: 137, heartRateHigh: 143});
        expect(intervals[1].steps[0].heartRateLow).toBeUndefined();
        warn.mockRestore();
    });

    test('%ftp stays a fraction of FTP, watts come from _power', () => {
        const { intervals } = intervalsIcu.readToInterval({ftp: 250, steps: [
            {duration: 60, power: {start: 88, end: 94, units: '%ftp'}, _power: {start: 220, end: 235}},
            {duration: 60, power: {value: 'Z2', units: 'power_zone'}, _power: {value: 160}},
        ]});
        expect(intervals[0].steps[0]).toMatchObject({power: 0.91, powerLow: 0.88, powerHigh: 0.94});
        expect(intervals[1].steps[0]).toMatchObject({power: 160});
        expect(intervals[1].steps[0].powerLow).toBeUndefined();
    });

    test('ramps are cut into 10 s slices', () => {
        const { intervals } = intervalsIcu.readToInterval({steps: [
            {text: 'Ramp', duration: 35, ramp: true, power: {start: 100, end: 160, units: 'w'}},
        ]});
        const steps = intervals[0].steps;
        expect(intervals[0].duration).toBe(35);
        expect(steps.map(s => s.power)).toEqual([100, 130, 160]);
        expect(steps.map(s => s.duration)).toEqual([10, 10, 15]);
        expect(steps[0].messages[0].message).toBe('Ramp');
        expect(steps[1].messages).toBeUndefined();
    });

    test('free ride, cadence ranges and unsupported steps', () => {
        const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
        const { intervals, meta } = intervalsIcu.readToInterval({steps: [
            {text: 'All out', duration: 20, maxeffort: true, power: {value: 200, units: '%ftp'}},
            {text: 'Spin', duration: 60, freeride: true, cadence: {start: 100, end: 110, units: 'rpm'}},
            {text: 'Easy', duration: 60, hr: {start: 120, end: 130, units: 'bpm'}},
            {text: 'Road', distance: 5000, power: {value: 60, units: '%ftp'}},
            {text: 'Lap', until_lap_press: true},
        ]});
        expect(intervals.length).toBe(3);
        expect(meta.duration).toBe(140);
        expect(intervals[0].steps[0]).toEqual({duration: 20, power: 0, messages: [{offset: 0, message: 'All out'}]});
        expect(intervals[1].steps[0]).toMatchObject({power: 0, cadenceLow: 100, cadenceHigh: 110});
        expect(intervals[2].steps[0]).toMatchObject({power: 0, heartRateLow: 120, heartRateHigh: 130});
        expect(warn).toHaveBeenCalledTimes(2);
        warn.mockRestore();
    });

    test('averaging: "Ns" only', () => {
        expect(intervalsIcu.readAveraging({target: '3s'})).toBe(3);
        expect(intervalsIcu.readAveraging({target: '30s'})).toBe(30);
        expect(intervalsIcu.readAveraging({target: 'lap'})).toBeUndefined();
        expect(intervalsIcu.readAveraging({})).toBeUndefined();
    });

    test('detects a workout document', () => {
        expect(intervalsIcu.isWorkoutDoc(JSON.stringify(surges))).toBe(true);
        expect(intervalsIcu.isWorkoutDoc('<workout_file></workout_file>')).toBe(false);
        expect(intervalsIcu.isWorkoutDoc('{"name": "x"}')).toBe(false);
        expect(intervalsIcu.isWorkoutDoc('{broken')).toBe(false);
        expect(intervalsIcu.nameFromFile('Endurance_2x20_easy_.json')).toBe('Endurance 2x20 easy');
    });

    test('matches the .zwo export of the same workout, plus averaging', () => {
        const fromZwo = zwo.readToInterval(`<workout_file><name>Surges</name><ftpOverride>250</ftpOverride><workout>
            <SteadyState PowerLow="0.48" PowerHigh="0.56" Duration="480"><textevent message="Warm-up"/></SteadyState>
            <SteadyState PowerLow="0.88" PowerHigh="0.96" Duration="60"/>
            <SteadyState PowerLow="0.44" PowerHigh="0.52" Duration="120"/>
        </workout></workout_file>`);
        const fromJson = intervalsIcu.readToInterval(surges);
        const pick = ({duration, power, powerLow, powerHigh}) => ({duration, power, powerLow, powerHigh});
        expect(fromJson.intervals.slice(0, 3).map(i => pick(i.steps[0])))
            .toEqual(fromZwo.intervals.map(i => pick(i.steps[0])));
    });
});

describe('intervals.icu single power values', () => {
    test('a single watt value stays single although _power has a band', () => {
        const { intervals } = intervalsIcu.readToInterval({ftp: 250, steps: [
            {duration: 150, power: {value: 110, units: 'w', target: '10s'}, _power: {value: 110, start: 107, end: 113}},
        ]});
        expect(intervals[0].steps[0]).toEqual({duration: 150, power: 110, poweravg: 10});
    });
});
