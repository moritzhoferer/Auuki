/**
 * @jest-environment jsdom
 */
import { db } from '../../src/db.js';
import { xf } from '../../src/functions.js';
import { models } from '../../src/models/models.js';
import indexedDB from 'fake-indexeddb';

test('startup resolves saved wheel speed against current connections and keeps the rider pick', async () => {
    const pick = {speed: 'cadence'};
    models.sources.backup({...db.sources, pick, virtualState: 'speed'});
    window.indexedDB = indexedDB;
    const ready = new Promise(resolve => xf.sub('app:ready', resolve, {once: true}));
    xf.dispatch('app:start');
    await ready;
    expect(db.sources).toMatchObject({pick, virtualState: 'power'});
});

test('target measurement availability follows samples, timeouts and source changes', () => {
    jest.useFakeTimers();
    try {
        xf.dispatch('ble:controllable:connected');
        expect(db.targetMeasurements.cadence).toBeUndefined();
        xf.dispatch('cadence', 0);
        expect(db.targetMeasurements.cadence).toBe('ble:controllable');

        xf.dispatch('ble:speedCadenceSensor:connected');
        xf.dispatch('ble:speedCadenceSensor:measures', ['cadence']);
        expect(db.targetMeasurements.cadence).toBeUndefined();
        xf.dispatch('cadence', 93);
        expect(db.targetMeasurements.cadence).toBe('ble:speedCadenceSensor');
        jest.advanceTimersByTime(5000);
        expect(db.targetMeasurements.cadence).toBeUndefined();

        xf.dispatch('ble:heartRateMonitor:connected');
        xf.dispatch('heartRate', 0);
        expect(db.targetMeasurements.heartRate).toBeUndefined();
        xf.dispatch('heartRate', 120);
        expect(db.targetMeasurements.heartRate).toBe('ble:heartRateMonitor');
        xf.dispatch('ble:heartRateMonitor:disconnected');
        expect(db.targetMeasurements.heartRate).toBeUndefined();
    } finally {
        xf.dispatch('ble:speedCadenceSensor:disconnected');
        xf.dispatch('ble:controllable:disconnected');
        jest.useRealTimers();
    }
});
