import { availableFields } from '../../src/models/fields.js';
import { resolveSources, providers, emptyStatus } from '../../src/models/sensors.js';

function status(...ids) {
    const s = emptyStatus();
    ids.forEach(id => s[id] = {...s[id], status: 'on'});
    return s;
}

// a connected cadence/speed (CSC) sensor that has sent `measures`
function csc(s, id, ...measures) {
    s[id] = {...s[id], status: 'on', measures};
    return s;
}

describe('resolveSources', () => {
    test('nothing connected leaves every source as it is, speed is virtual', () => {
        expect(resolveSources(status())).toEqual({virtualState: 'power'});
    });

    test('a power meter alone provides power and cadence', () => {
        expect(resolveSources(status('power'))).toEqual({
            virtualState: 'power',
            power: 'ble:powerMeter',
            cadence: 'ble:powerMeter',
        });
    });

    test('a trainer alone provides power, cadence and heart rate', () => {
        expect(resolveSources(status('trainer'))).toEqual({
            virtualState: 'power',
            power: 'ble:controllable',
            cadence: 'ble:controllable',
            heartRate: 'ble:controllable',
        });
    });

    test('power meter beats the trainer for power', () => {
        expect(resolveSources(status('trainer', 'power')).power).toBe('ble:powerMeter');
    });

    test('cadence sensor beats power meter beats trainer', () => {
        expect(resolveSources(csc(status('trainer', 'power'), 'cadence', 'cadence')).cadence).toBe('ble:speedCadenceSensor');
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

describe('cadence and speed sensors', () => {
    test('count only once they send data', () => {
        const s = status('power', 'cadence', 'speed');
        expect(resolveSources(s)).toEqual({virtualState: 'power', power: 'ble:powerMeter', cadence: 'ble:powerMeter'});
    });

    test('a wheel sensor on rollers provides real speed', () => {
        const s = csc(status('power'), 'speed', 'speed');
        expect(resolveSources(s)).toMatchObject({virtualState: 'speed', speed: 'ble:speedSensor', cadence: 'ble:powerMeter'});
    });

    test('a crank pod in the cadence slot does not make speed real', () => {
        const s = csc(status('power'), 'cadence', 'cadence');
        expect(resolveSources(s)).toMatchObject({virtualState: 'power', cadence: 'ble:speedCadenceSensor'});
        expect(resolveSources(s).speed).toBeUndefined();
    });

    test('a combo sensor in either slot provides both', () => {
        expect(resolveSources(csc(status(), 'cadence', 'cadence', 'speed'))).toMatchObject({
            virtualState: 'speed', speed: 'ble:speedCadenceSensor', cadence: 'ble:speedCadenceSensor',
        });
        expect(resolveSources(csc(status(), 'speed', 'speed', 'cadence'))).toMatchObject({
            virtualState: 'speed', speed: 'ble:speedSensor', cadence: 'ble:speedSensor',
        });
    });

    test('separate pods: crank for cadence, wheel for speed', () => {
        const s = csc(csc(status('trainer'), 'cadence', 'cadence'), 'speed', 'speed');
        expect(resolveSources(s)).toMatchObject({cadence: 'ble:speedCadenceSensor', speed: 'ble:speedSensor'});
    });
});

describe('providers', () => {
    test('connected providers, best first', () => {
        expect(providers('power', status('trainer', 'power')).map(s => s.id)).toEqual(['power', 'trainer']);
        expect(providers('speed', status('trainer'))).toEqual([]);
    });
});

test('cadence tile appears when the speed slot reports crank data', () => {
    const s = csc(status(), 'speed', 'speed');
    expect(availableFields(['cadence'], s)).toHaveLength(0);
    csc(s, 'speed', 'speed', 'cadence');
    expect(availableFields(['cadence'], s)).toHaveLength(1);
});
