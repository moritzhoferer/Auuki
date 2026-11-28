import { resolveSources, providers, emptyStatus } from '../../src/models/sensors.js';

function status(...ids) {
    const s = emptyStatus();
    ids.forEach(id => s[id] = {...s[id], status: 'on'});
    return s;
}

describe('resolveSources', () => {
    test('nothing connected leaves every source as it is', () => {
        expect(resolveSources(status())).toEqual({});
    });

    test('a power meter alone provides power and cadence', () => {
        expect(resolveSources(status('power'))).toEqual({
            power: 'ble:powerMeter',
            cadence: 'ble:powerMeter',
        });
    });

    test('a trainer alone provides power, cadence and heart rate', () => {
        expect(resolveSources(status('trainer'))).toEqual({
            power: 'ble:controllable',
            cadence: 'ble:controllable',
            heartRate: 'ble:controllable',
        });
    });

    test('power meter beats the trainer for power', () => {
        expect(resolveSources(status('trainer', 'power')).power).toBe('ble:powerMeter');
    });

    test('cadence sensor beats power meter beats trainer', () => {
        expect(resolveSources(status('trainer', 'power', 'cadence')).cadence).toBe('ble:speedCadenceSensor');
        expect(resolveSources(status('trainer', 'power')).cadence).toBe('ble:powerMeter');
    });

    test('strap beats CORE beats trainer for heart rate', () => {
        expect(resolveSources(status('trainer', 'core', 'hrm')).heartRate).toBe('ble:heartRateMonitor');
        expect(resolveSources(status('trainer', 'core')).heartRate).toBe('ble:coreTemp');
    });

    test('connecting sensors are not used yet', () => {
        const s = status('trainer');
        s.power = {...s.power, status: 'connecting'};
        expect(resolveSources(s).power).toBe('ble:controllable');
    });

    test('a pick wins while it is connected', () => {
        expect(resolveSources(status('trainer', 'power'), {power: 'trainer'}).power).toBe('ble:controllable');
    });

    test('a pick that is not connected falls back to the priority', () => {
        expect(resolveSources(status('trainer', 'power'), {cadence: 'cadence'}).cadence).toBe('ble:powerMeter');
    });
});

describe('providers', () => {
    test('connected providers, best first', () => {
        expect(providers('power', status('trainer', 'power')).map(s => s.id)).toEqual(['power', 'trainer']);
        expect(providers('speed', status('trainer'))).toEqual([]);
    });
});
