/**
 * @jest-environment jsdom
 */

import { SpeedLog, wheelRate, columns, speedLogEnabled } from '../src/speed-log.js';
import messages from '../src/ble/fec/messages.js';

describe('speed log', () => {
    test('off unless asked for', () => {
        localStorage.clear();
        expect(speedLogEnabled()).toBe(false);
        localStorage.setItem('speedLog', '1');
        expect(speedLogEnabled()).toBe(true);
        localStorage.clear();
    });

    test('wheel revolutions per second, over the 32 s rollover of the event time', () => {
        expect(wheelRate({revs: 100, time: 10}, {revs: 110, time: 11})).toBe(10);
        expect(wheelRate({revs: 100, time: 31.5}, {revs: 105, time: 0})).toBe(10);
        expect(wheelRate(null, {revs: 1, time: 1})).toBeNull();
    });

    test('one row a second: FTMS packets with and without speed, FE-C speed and flag, wheel revs', () => {
        const log = SpeedLog();
        log.onSecond();
        log.onTrainerData({power: 194, cadence: 88});
        log.onTrainerData({speed: 22.4, power: 194, ResistanceLevel: 37});
        log.onTrainerData({dataPage: 25, power: 194});
        log.onTrainerData({dataPage: 16, speed: 31.0, virtualSpeed: true});
        log.onCps({cumulativeWheelRevolutions: 1000, lastWheelEventTime: 4});
        log.onCps({cumulativeWheelRevolutions: 1003, lastWheelEventTime: 5});
        log.onSecond();
        const row = log.rows.at(-1);
        expect(row.ftmsPackets).toBe(2);
        expect(row.ftmsWithSpeed).toBe(1);
        expect(row.ftmsSpeed).toBe(22.4);
        expect(row.res).toBe(37);
        expect(row.fecSpeed).toBe(31);
        expect(row.fecVirtual).toBe(1);
        expect(row.cpsRevsPerS).toBe(3);
        expect(row.cpsKmh).toBeCloseTo(3 * 2.096 * 3.6, 1);
        expect(log.csv().split('\n')[0]).toBe(columns.join(','));
    });
});

describe('FE-C over BLE, page 16', () => {
    // sync, length, id, channel, then the page: 16, type, time, distance, speed 6.2 m/s, hr, flags
    const page = (flags) => new DataView(new Uint8Array(
        [0xA4, 9, 0x4E, 5, 16, 25, 4, 0, 0x38, 0x18, 255, flags, 0]).buffer);

    test('the speed in km/h and whether it is virtual', () => {
        expect(messages.dataPage16.decode(page(0b00110000))).toEqual({speed: 22.32, virtualSpeed: false});
        expect(messages.dataPage16.decode(page(0b00111000)).virtualSpeed).toBe(true);
    });
});

import { message as fecMessage } from '../src/ble/fec/message.js';

describe('FE-C over BLE, a page without a decoder', () => {
    test('the trainer echoes a control page (49, target power): read as nothing, no error', () => {
        const view = new DataView(new Uint8Array(
            [0xA4, 9, 0x4F, 5, 49, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0x20, 0x03, 0]).buffer);
        expect(() => fecMessage.decode(view)).not.toThrow();
        expect(fecMessage.decode(view)).toEqual({dataPage: 49});
    });
});
