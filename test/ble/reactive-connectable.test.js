/**
 * @jest-environment jsdom
 */

import { xf } from '../../src/functions.js';
import Connectable from '../../src/ble/connectable.js';
import ReactiveConnectable from '../../src/ble/reactive-connectable.js';

jest.mock('../../src/ble/connectable.js', () => ({__esModule: true, default: jest.fn()}));

describe('BLE trainer handover', () => {
    let device, trainer, callbacks, connected;

    beforeEach(() => {
        jest.useFakeTimers();
        connected = true;
        trainer = {setSimulation: jest.fn().mockResolvedValue(true), setPowerTarget: jest.fn()};
        Connectable.mockImplementation(args => {
            callbacks = args;
            return {isConnected: () => connected, getId: () => 'trainer', getName: () => 'Trainer', services: {trainer}};
        });
        device = ReactiveConnectable({deviceType: 'controllable', filter: {}});
    });

    afterEach(() => {
        device.stop();
        jest.useRealTimers();
    });

    const set = (prop, value) => xf.dispatch(`db:${prop}`, {[prop]: value});

    test('trainer telemetry is published in metres per second', () => {
        const listener = jest.fn();
        window.addEventListener('ble:controllable:speed', listener, {once: true});
        callbacks.onData({speed: 36});
        expect(listener.mock.calls[0][0].detail.data).toBe(10);
    });

    test('replays a free step grade on reconnect and sends the next power target in ERG', () => {
        connected = false;
        set('modeOverride', 'sim');
        set('slopeTarget', 2.5);
        set('powerTarget', 0);
        expect(trainer.setSimulation).not.toHaveBeenCalled();
        expect(trainer.setPowerTarget).not.toHaveBeenCalled();

        connected = true;
        callbacks.onConnected();
        expect(trainer.setSimulation).toHaveBeenCalledWith({grade: 2.5});
        set('modeOverride', null);
        set('powerTarget', 150);
        expect(trainer.setPowerTarget).toHaveBeenCalledTimes(1);
        expect(trainer.setPowerTarget).toHaveBeenCalledWith({power: 150});
    });

    test('retries a busy handover and cancels a stale grade when ERG resumes', async () => {
        trainer.setSimulation.mockResolvedValue(false);
        set('modeOverride', 'sim');
        set('slopeTarget', 1.5);
        await jest.advanceTimersByTimeAsync(250);
        expect(trainer.setSimulation.mock.calls).toEqual([[{grade: 1.5}], [{grade: 1.5}]]);

        set('modeOverride', null);
        set('powerTarget', 180);
        await jest.advanceTimersByTimeAsync(1000);
        expect(trainer.setSimulation).toHaveBeenCalledTimes(2);
        expect(trainer.setPowerTarget).toHaveBeenCalledWith({power: 180});
    });
});
