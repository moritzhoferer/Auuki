/**
 * @jest-environment jsdom
 */

const mockStore = new Map();
let mockFailWrites = false;

jest.mock('../../src/storage/idb.js', () => ({
    idb: {
        // like idb.js: a failed write still resolves
        put: jest.fn(async (_, item) => { if(!mockFailWrites) mockStore.set(item.id, item); return mockFailWrites ? [] : item.id; }),
        get: jest.fn(async (_, id) => mockStore.get(id)),
        getAll: jest.fn(async () => [...mockStore.values()]),
        remove: jest.fn(async (_, id) => mockStore.delete(id)),
    },
}));
jest.mock('../../src/models/server.js', () => ({
    server: { addRide: jest.fn(async () => ({ok: false, error: 'SERVER_UNREACHABLE'})) },
}));
jest.mock('../../src/file.js', () => ({ fileHandler: { toBlob: (x) => x } }));
jest.mock('../../src/fit/fit.js', () => ({ fit: { localActivity: { encode: () => 'fit' } } }));

import { rides } from '../../src/models/rides.js';

const db = {records: [{timestamp: 1000, heart_rate: 120}], laps: [], events: [], ftp: 250,
    rideKind: 'free', distance: 1000, powerAvg: 200, cadenceAvg: 90, kcal: 100};

beforeEach(() => { mockStore.clear(); mockFailWrites = false; });

describe('rides.save without the server', () => {
    test('keeps the ride on this device for the rider', async () => {
        const saved = await rides.save(db, 'a', 60);
        expect(saved.pending).toBe(true);
        expect(await rides.pendingSummaries('a')).toEqual([saved.ride]);
        expect(await rides.pendingSummaries('b')).toEqual([]);
    });

    test('says so when this device could not keep it either', async () => {
        mockFailWrites = true;
        expect(await rides.save(db, 'a', 60)).toBeNull();
    });
});

describe('rides.keep', () => {
    test('puts a ride aside for another rider', async () => {
        const kept = await rides.keep(db, 'b', 60);
        expect(kept.ride.duration).toBe(60);
        expect((await rides.pendingSummaries('b')).length).toBe(1);
    });
});

test('first upload and queued retry both specify the recording owner and its ID', async () => {
    const {server} = require('../../src/models/server.js');
    await rides.save(db, 'a', 60, 'ride-1');
    expect(server.addRide).toHaveBeenLastCalledWith('fit', expect.any(Object), 'a', 'ride-1');
    server.addRide.mockClear();
    expect(await rides.flush('a')).toBe(1);
    // the same ID as the first attempt: the server stores the recording once
    expect(server.addRide).toHaveBeenCalledWith('fit', expect.any(Object), 'a', 'ride-1');
    expect(await rides.pendingSummaries('a')).toHaveLength(1);
});

test('average cadence comes from the recorded seconds, not the live average', async () => {
    // a crank spike pushed the live average far off; the records are what the FIT file holds
    const records = [{timestamp: 1000, cadence: 0}, {timestamp: 2000, cadence: 90}, {timestamp: 3000, cadence: 90}];
    const kept = await rides.keep({...db, records, cadenceAvg: 6907}, 'a', 3);
    expect(kept.ride.cadence).toBe(60);
});

describe('rides.summarize', () => {
    test('links a planned workout from Intervals.icu', () => {
        const workout = {intervals_id: 98765, meta: {name: 'Easy spin', planned: true},
            intervals: [{duration: 600}, {duration: 3000}]};
        const summary = rides.summarize({...db, rideKind: 'workout', workout}, 3500);
        expect(summary.plannedId).toBe('98765');
        expect(summary.plannedDuration).toBe(3600);
    });

    test('leaves library workouts and free rides unlinked', () => {
        const workout = {meta: {name: 'Sweet spot'}, intervals: [{duration: 600}]};
        expect(rides.summarize({...db, rideKind: 'workout', workout})).not.toHaveProperty('plannedId');
        expect(rides.summarize(db)).not.toHaveProperty('plannedId');
    });
});
