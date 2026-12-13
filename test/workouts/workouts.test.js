/**
 * @jest-environment jsdom
 */

import { fileHandler } from '../../src/file.js';
import { uuid } from '../../src/storage/uuid.js';
import { zwo } from '../../src/workouts/zwo.js';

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
