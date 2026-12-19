/**
 * @jest-environment jsdom
 */

import { TrainerLog, wheelRate, columns, trainerLogEnabled } from '../src/trainer-log.js';
import messages from '../src/ble/fec/messages.js';

describe('trainer log', () => {
    test('off unless asked for', () => {
        localStorage.clear();
        expect(trainerLogEnabled()).toBe(false);
        localStorage.setItem('trainerLog', '1');
        expect(trainerLogEnabled()).toBe(true);
        localStorage.clear();
    });

    test('wheel revolutions per second, over the 32 s rollover of the event time', () => {
        expect(wheelRate({revs: 100, time: 10}, {revs: 110, time: 11})).toBe(10);
        expect(wheelRate({revs: 100, time: 31.5}, {revs: 105, time: 0})).toBe(10);
        expect(wheelRate(null, {revs: 1, time: 1})).toBeNull();
    });

    test('one row a second: FTMS packets with and without speed, FE-C speed and flag, wheel revs', () => {
        const log = TrainerLog();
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
        expect(log.csv().split('\n')[0].startsWith(columns.join(','))).toBe(true);
    });

    test('every value the trainer sends, by source, and what the handover did', () => {
        const log = TrainerLog();
        log.onTrainerData({speed: 22.4, power: 130, ResistanceLevel: 37, AverageSpeed: 21});
        log.onTrainerData({dataPage: 25, power: 130, cadence: 88, targetPowerLimits: 1, trainerStatus: 0});
        log.onCps({power: 131, accumulatedTorque: 12.5});
        log.onSwitch({slope: 1.7, source: 'trainer-flywheel', speed: 21.4 / 3.6, power: 130});
        log.onSecond();
        log.onSecond();
        const [names, first, second] = log.csv().split('\n').map(l => l.split(','));
        const at = (row, name) => row[names.indexOf(name)];
        expect(at(first, 'trainer.AverageSpeed')).toBe('21');
        expect(at(first, 'fec25.targetPowerLimits')).toBe('1');
        expect(at(first, 'cps.accumulatedTorque')).toBe('12.5');
        expect(at(first, 'switchSlope')).toBe('1.7');
        expect(at(first, 'switchSource')).toBe('trainer-flywheel');
        expect(at(first, 'switchKmh')).toBe('21.4');
        // values are per second: nothing new, nothing shown
        expect(at(second, 'trainer.AverageSpeed')).toBe('');
        expect(at(second, 'switchSlope')).toBe('');
    });
});

describe('FE-C over BLE, page 16', () => {
    // sync, length, id, channel, then the page: 16, type, time, distance, speed 6.2 m/s, hr, flags
    const page = (flags) => new DataView(new Uint8Array(
        [0xA4, 9, 0x4E, 5, 16, 25, 4, 0, 0x38, 0x18, 255, flags, 0]).buffer);

    test('the speed in km/h and whether it is virtual', () => {
        expect(messages.dataPage16.decode(page(0b00110000))).toEqual({speed: 22.32, virtualSpeed: false,
            fecElapsed: 1, fecDistance: 0, fecHeartRate: null, feState: 3});
        expect(messages.dataPage16.decode(page(0b00111000)).virtualSpeed).toBe(true);
    });
});

import { message as fecMessage } from '../src/ble/fec/message.js';

describe('FE-C over BLE, page 25', () => {
    test('power, cadence, and what the trainer says about the ERG target and itself', () => {
        // event 7, 88 rpm, accumulated 1000 W, 130 W, status: power calibration required,
        // speed too low for the target, in use
        const view = new DataView(new Uint8Array(
            [0xA4, 9, 0x4E, 5, 25, 7, 88, 0xE8, 0x03, 130, 0x10, 0x31, 0]).buffer);
        expect(messages.dataPage25.decode(view)).toEqual({dataPage: 25, cadence: 88, power: 130,
            fecEventCount: 7, fecAccumulatedPower: 1000, trainerStatus: 1, targetPowerLimits: 1, feState: 3});
    });
});

describe('FE-C over BLE, a page without a decoder', () => {
    test('the trainer echoes a control page (49, target power): read as nothing, no error', () => {
        const view = new DataView(new Uint8Array(
            [0xA4, 9, 0x4F, 5, 49, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0x20, 0x03, 0]).buffer);
        expect(() => fecMessage.decode(view)).not.toThrow();
        expect(fecMessage.decode(view)).toEqual({dataPage: 49});
    });
});

import { userData } from '../src/ble/userData.js';
import { xf } from '../src/functions.js';
import { windResistance, windResistanceSent } from '../src/physics.js';

describe('the trainer gets the app road', () => {
    test('FE-C and FTMS take ρ · CdA and apply half of it: 0.51 kg/m for the same 0.26 kg/m road', () => {
        expect(windResistanceSent).toBe(0.51);
        expect(Math.abs(windResistanceSent / 2 - windResistance)).toBeLessThan(0.01);
        const view = messages.dataPage50.encode(new DataView(new ArrayBuffer(13)), 4, {});
        expect(view.getUint8(4 + 5)).toBe(51);   // 0.51 at 0.01 kg/m
    });

    test('the rider weight from the profile goes to the trainer', () => {
        xf.dispatch('db:weight', {weight: 68.5});
        expect(userData.userWeight()).toBe(68.5);
        xf.dispatch('db:weight', {weight: 0});
        expect(userData.userWeight()).toBe(68.5);
    });
});
