/**
 * @jest-environment jsdom
 */

import { fileHandler } from '../../src/file.js';
import { uuid } from '../../src/storage/uuid.js';
import { zwo } from '../../src/workouts/zwo.js';
import { leadIn, isFreeStep } from '../../src/models/handover.js';
import { workouts } from '../../src/workouts/workouts.js';

import { idb } from '../../src/storage/idb.js';
import indexedDB from 'fake-indexeddb';

window.indexedDB = indexedDB;

describe('Workouts', () => {

    global.console = {
        log: jest.fn(),
        error: console.error,
        warn: console.warn,
    };

    test('placeholder', async () => {
        expect(1).toBe(1);
    });
});

describe('Cadence Drills in the collection', () => {
    test('parses with cadence ranges, a single cadence and steps without one', () => {
        const { workouts: files } = require('../../src/workouts/workouts.js');
        const { zwo: parser } = require('../../src/workouts/zwo.js');
        const { cadenceRange } = require('../../src/models/targets.js');
        const file = files.find(w => w.includes('<name>Cadence Drills</name>'));
        const workout = parser.readToInterval(file);
        const ranges = workout.intervals.map(i => cadenceRange(i.steps[0]));
        expect(workout.meta.name).toBe('Cadence Drills');
        expect(ranges).toContainEqual({low: 100, high: 110});
        expect(ranges).toContainEqual({low: 60, high: 70});
        expect(ranges).toContainEqual({low: 92, high: 98});
        expect(ranges).toContainEqual({low: 0, high: 0});
        expect(workout.intervals.reduce((acc, i) => acc + i.duration, 0)).toBe(2520);
    });
});

describe('FTP Test 20 min in the collection', () => {
    test('free test blocks have no power target, the rest has', () => {
        const { workouts: files } = require('../../src/workouts/workouts.js');
        const { zwo: parser } = require('../../src/workouts/zwo.js');
        const { targetTexts, primaryMeasure } = require('../../src/models/targets.js');
        const workout = parser.readToInterval(files.find(w => w.includes('<name>FTP Test 20 min</name>')));
        const lead = workout.intervals.map(i => primaryMeasure(i.steps[0], targetTexts(i.steps[0], 250)));
        const free = workout.intervals.filter((_, i) => lead[i] === '');
        expect(free.map(i => i.duration)).toEqual([300, 1200]);
        expect(free.map(i => i.steps[0].messages[0].message)).toEqual([
            '5 min all-out, by feel', '20 min test: hardest pace you can hold evenly']);
        expect(workout.intervals.reduce((acc, i) => acc + i.duration, 0)).toBe(4500);
    });
});

test('Free Ride Transition Check gives ERG three complete handovers', () => {
    const file = workouts.find(w => w.includes('<name>Free Ride Transition Check</name>'));
    const { intervals } = zwo.readToInterval(file);
    const steps = intervals.flatMap(interval => interval.steps);
    const freeSteps = steps.map((step, index) => isFreeStep(step) ? index : -1).filter(index => index >= 0);

    // no warm-up or cool-down: three rounds of one ERG minute, each in another gear, and one free minute
    expect(steps.reduce((total, step) => total + step.duration, 0)).toBe(6 * 60);
    expect(steps.map(step => isFreeStep(step))).toEqual([false, true, false, true, false, true]);
    expect(freeSteps.map(index => steps[index].duration)).toEqual([60, 60, 60]);
    for(const index of freeSteps) {
        expect(steps[index].slope).toBeUndefined();
        expect(steps[index - 1].power).toBe(0.65);
        expect(steps[index - 1].duration).toBeGreaterThanOrEqual(leadIn.gear);
        expect(isFreeStep(steps[index + 1])).toBe(false);
        expect(steps[index - 1].messages[0].message).toMatch(/gear on the rear/);
        expect(steps[index].messages[0].message).toMatch(/keep gear and cadence/);
    }
    expect(file).toContain('<category>Development</category>');
});
