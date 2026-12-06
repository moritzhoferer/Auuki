/**
 * @jest-environment jsdom
 */

import { xf } from '../../src/functions.js';
import { RiderDevices } from '../../src/ble/rider-devices.js';

global.console = {...console, log: jest.fn(), warn: jest.fn(), error: jest.fn()};

function FakeDevice(id) {
    let connected = false;
    return {
        id,
        isConnected: () => connected,
        isReconnecting: () => false,
        getId: () => id,
        connect: () => { connected = true; },
        connectKnown: jest.fn(async () => true),
        release: jest.fn(async () => { connected = false; }),
    };
}

function Storage() {
    const items = {};
    return {
        getItem: key => items[key] ?? null,
        setItem: (key, value) => { items[key] = value; },
        saved: () => JSON.parse(items.riderSensors ?? '{}'),
    };
}

describe('Sensors follow the rider', () => {
    let hrm, trainer, storage, riders;
    const anna = {id: 'anna'};
    const ben = {id: 'ben'};

    beforeEach(() => {
        hrm = FakeDevice('strap-a');
        trainer = FakeDevice('kickr');
        storage = Storage();
        riders = RiderDevices({devices: {'ble:heartRateMonitor': hrm, 'ble:controllable': trainer}, storage});
    });

    test('logging in looks for the rider\'s own sensors only', async () => {
        storage.setItem('riderSensors', JSON.stringify({
            anna: {devices: {'ble:heartRateMonitor': 'strap-a'}, pick: {}},
            ben:  {devices: {'ble:heartRateMonitor': 'strap-b', 'ble:controllable': 'kickr'}, pick: {power: 'trainer'}},
        }));
        await riders.onRider(ben);
        expect(hrm.connectKnown).toHaveBeenCalledWith('strap-b');
        expect(trainer.connectKnown).toHaveBeenCalledWith('kickr');

        await riders.onRider(null);
        expect(hrm.release).toHaveBeenCalled();
        expect(trainer.release).toHaveBeenCalled();

        hrm.connectKnown.mockClear();
        trainer.connectKnown.mockClear();
        await riders.onRider(anna);
        expect(hrm.connectKnown).toHaveBeenCalledWith('strap-a');
        expect(trainer.connectKnown).not.toHaveBeenCalled();
    });

    test('the same rider updated (FTP synced) changes nothing', async () => {
        await riders.onRider(anna);
        await riders.onRider({...anna, ftp: 280});
        expect(hrm.release).not.toHaveBeenCalled();
    });

    test('a sensor connected before logging in becomes the rider\'s', async () => {
        hrm.connect();
        await riders.onRider(anna);
        expect(storage.saved().anna.devices).toEqual({'ble:heartRateMonitor': 'strap-a'});
        expect(hrm.release).not.toHaveBeenCalled();
        expect(hrm.connectKnown).not.toHaveBeenCalled();
    });
});

describe('Sensors follow the rider: events', () => {
    test('connect, disconnect by hand and picks are saved per rider', async () => {
        const hrm = FakeDevice('strap-a');
        const storage = Storage();
        const riders = RiderDevices({devices: {'ble:heartRateMonitor': hrm}, storage});
        riders.start();

        // db:* events carry the whole db, the handler gets db[prop]
        xf.dispatch('db:rider', {rider: {id: 'anna'}});
        await Promise.resolve();
        hrm.connect();
        xf.dispatch('ble:heartRateMonitor:connected');
        expect(storage.saved().anna.devices).toEqual({'ble:heartRateMonitor': 'strap-a'});

        xf.dispatch('db:sources', {sources: {pick: {heartRate: 'hrm'}}});
        expect(storage.saved().anna.pick).toEqual({heartRate: 'hrm'});

        xf.dispatch('ble:heartRateMonitor:forget');
        expect(storage.saved().anna.devices).toEqual({});

        const picks = jest.fn();
        xf.sub('sources:picks', picks);
        xf.dispatch('db:rider', {rider: null});
        await Promise.resolve();
        xf.dispatch('db:rider', {rider: {id: 'anna'}});
        expect(picks).toHaveBeenLastCalledWith({heartRate: 'hrm'});
    });
});
