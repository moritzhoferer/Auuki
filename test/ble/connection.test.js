/**
 * @jest-environment jsdom
 */

import { Characteristic } from '../../src/ble/characteristic.js';
import Connectable from '../../src/ble/connectable.js';
import { uuids } from '../../src/ble/web-ble.js';

global.console = {...console, log: jest.fn(), warn: jest.fn(), error: jest.fn()};

const frame = (...bytes) => new DataView(new Uint8Array(bytes).buffer);

// a GATT characteristic that can send a value as soon as notifications start
// (Di2 sends its current button state right away) and can refuse to start
function FakeCharacteristic(uuid, {sendOnStart, failStarts = 0} = {}) {
    const target = new EventTarget();
    target.uuid = uuid;
    target.properties = {notify: true};
    target.starts = 0;
    target.send = (value) => {
        const e = new Event('characteristicvaluechanged');
        Object.defineProperty(e, 'target', {value: {value}});
        target.dispatchEvent(e);
    };
    target.startNotifications = async () => {
        target.starts += 1;
        if(target.starts <= failStarts) throw new Error('GATT operation failed');
        if(sendOnStart) target.send(sendOnStart);
    };
    target.stopNotifications = async () => {};
    return target;
}

// a Di2 junction box: one service with the buttons characteristic
function FakeDi2(characteristic) {
    const device = new EventTarget();
    const service = {uuid: uuids.di2, getCharacteristics: async () => [characteristic]};
    device.id = 'di2';
    device.name = 'RDR8150';
    device.gatt = {
        connected: false,
        connect: async () => {
            device.gatt.connected = true;
            return {getPrimaryServices: async () => [service]};
        },
        disconnect: () => { device.gatt.connected = false; },
    };
    device.drop = () => {
        device.gatt.connected = false;
        device.dispatchEvent(new Event('gattserverdisconnected'));
    };
    return device;
}

const settle = () => new Promise(resolve => setTimeout(resolve, 0));

describe('Characteristic notifications', () => {
    test('a value sent right when notifications start is not missed', async () => {
        const gatt = FakeCharacteristic('x', {sendOnStart: frame(1)});
        const handler = jest.fn();
        await Characteristic({characteristic: gatt, name: 'test'}).startNotifications(handler);
        expect(handler).toHaveBeenCalledTimes(1);
    });

    test('a failed start leaves no listener behind', async () => {
        const gatt = FakeCharacteristic('x', {failStarts: 1});
        const handler = jest.fn();
        expect(await Characteristic({characteristic: gatt, name: 'test'}).startNotifications(handler)).toBe(false);
        gatt.send(frame(1));
        expect(handler).not.toHaveBeenCalled();
    });
});

describe('Di2 connection', () => {
    test('without button notifications the connection fails instead of showing connected', async () => {
        jest.useFakeTimers();
        const gatt = FakeCharacteristic(uuids.di2Buttons, {failStarts: 99});
        const device = FakeDi2(gatt);
        const onConnected = jest.fn();
        const onConnectFail = jest.fn();
        const di2 = Connectable({device, onConnected, onConnectFail});

        const connecting = di2.connect();
        await jest.runAllTimersAsync();   // the notification retries
        await connecting;
        jest.useRealTimers();

        expect(onConnected).not.toHaveBeenCalled();
        expect(onConnectFail).toHaveBeenCalledTimes(1);
        expect(di2.isConnected()).toBe(false);
        expect(device.gatt.connected).toBe(false);
    });

    test('after a dropout: not connected at once, and one value per press after reconnecting', async () => {
        const gatt = FakeCharacteristic(uuids.di2Buttons);
        const device = FakeDi2(gatt);
        const onData = jest.fn();
        const onDisconnect = jest.fn();
        const onConnected = jest.fn();
        const di2 = Connectable({device, onData, onDisconnect, onConnected});

        await di2.connect();
        expect(di2.isConnected()).toBe(true);

        device.drop();
        expect(di2.isConnected()).toBe(false);
        expect(onDisconnect).toHaveBeenCalledTimes(1);
        await settle();                    // reconnects to the same device
        await settle();
        expect(onConnected).toHaveBeenCalledTimes(2);
        expect(di2.isConnected()).toBe(true);

        onData.mockClear();
        gatt.send(frame(0x28, 0xf0, 0x11, 0xf0, 0xf0));
        expect(onData).toHaveBeenCalledTimes(1);

        // a second dropout is handled once, not once per earlier connection
        device.drop();
        expect(onDisconnect).toHaveBeenCalledTimes(2);
    });
});

// a sensor that went to sleep: the next `misses` connects fail until it wakes up
function Sleepy(device, misses) {
    const connect = device.gatt.connect;
    device.gatt.connect = async () => {
        if(misses > 0) { misses -= 1; throw new Error('NetworkError: device unreachable'); }
        return connect();
    };
    return device;
}

describe('Reconnect after a dropout', () => {
    afterEach(() => {
        jest.useRealTimers();
        delete navigator.bluetooth;
    });

    test('keeps looking until a sleeping sensor is back', async () => {
        jest.useFakeTimers();
        const device = FakeDi2(FakeCharacteristic(uuids.di2Buttons));
        const onConnected = jest.fn();
        const onConnectFail = jest.fn();
        const onReconnecting = jest.fn();
        const sensor = Connectable({device, onConnected, onConnectFail, onReconnecting, reconnectDelay: 5000});

        await sensor.connect();
        Sleepy(device, 3);
        device.drop();
        await jest.advanceTimersByTimeAsync(0);
        expect(sensor.isReconnecting()).toBe(true);
        expect(sensor.isConnected()).toBe(false);

        await jest.advanceTimersByTimeAsync(3 * 5000);
        expect(onReconnecting).toHaveBeenCalledTimes(4);
        expect(onConnectFail).not.toHaveBeenCalled();
        expect(onConnected).toHaveBeenCalledTimes(2);
        expect(sensor.isConnected()).toBe(true);
        expect(sensor.isReconnecting()).toBe(false);
    });

    test('a watch that times out is started again', async () => {
        jest.useFakeTimers();
        const device = FakeDi2(FakeCharacteristic(uuids.di2Buttons));
        device.watchAdvertisements = jest.fn(async () => {});
        navigator.bluetooth = {getDevices: async () => [device]};
        const onConnected = jest.fn();
        const sensor = Connectable({device, onConnected, reconnectDelay: 5000});

        await sensor.connect();
        device.drop();
        await jest.advanceTimersByTimeAsync(60 * 1000 + 5000);  // first watch times out
        expect(device.watchAdvertisements).toHaveBeenCalledTimes(2);

        const e = new Event('advertisementreceived');
        Object.defineProperty(e, 'device', {value: device});
        device.dispatchEvent(e);
        await jest.advanceTimersByTimeAsync(0);
        expect(onConnected).toHaveBeenCalledTimes(2);
        expect(sensor.isReconnecting()).toBe(false);
    });

    test('a late GATT connection releases the old sensor after a manual replacement', async () => {
        const oldDevice = FakeDi2(FakeCharacteristic(uuids.di2Buttons));
        const replacement = FakeDi2(FakeCharacteristic(uuids.di2Buttons));
        replacement.id = 'replacement';
        navigator.bluetooth = {requestDevice: async () => replacement};
        const sensor = Connectable({device: oldDevice});
        await sensor.connect();

        let finish;
        const connect = oldDevice.gatt.connect;
        oldDevice.gatt.connect = () => new Promise(resolve => { finish = () => resolve(connect()); });
        oldDevice.drop();
        await sensor.connect({requesting: true});
        finish();
        await settle();

        expect(oldDevice.gatt.connected).toBe(false);
        expect(replacement.gatt.connected).toBe(true);
        expect(sensor.getId()).toBe('replacement');
    });

    test('a rejected advertisement watch cleans up before the next retry', async () => {
        jest.useFakeTimers();
        const device = FakeDi2(FakeCharacteristic(uuids.di2Buttons));
        device.watchAdvertisements = jest.fn().mockRejectedValueOnce(new Error('busy'))
            .mockResolvedValue(undefined);
        navigator.bluetooth = {getDevices: async () => [device]};
        const sensor = Connectable({device});
        await sensor.connect();
        device.drop();
        await jest.advanceTimersByTimeAsync(0);
        expect(device.watchAdvertisements.mock.calls[0][0].signal.aborted).toBe(true);
        expect(jest.getTimerCount()).toBe(1);
        await jest.advanceTimersByTimeAsync(5000);
        expect(device.watchAdvertisements).toHaveBeenCalledTimes(2);
    });

    test('connecting by hand stops looking', async () => {
        jest.useFakeTimers();
        const device = FakeDi2(FakeCharacteristic(uuids.di2Buttons));
        navigator.bluetooth = {requestDevice: jest.fn(async () => { throw new Error('NotFoundError: cancelled'); })};
        const onConnectFail = jest.fn();
        const sensor = Connectable({device, onConnectFail, reconnectDelay: 5000});

        await sensor.connect();
        Sleepy(device, 99);
        const connect = jest.spyOn(device.gatt, 'connect');
        device.drop();
        await jest.advanceTimersByTimeAsync(0);
        expect(sensor.isReconnecting()).toBe(true);

        await sensor.connect({requesting: true});   // the rider cancels the chooser
        expect(sensor.isReconnecting()).toBe(false);
        expect(onConnectFail).toHaveBeenCalledTimes(1);

        const tries = connect.mock.calls.length;
        await jest.advanceTimersByTimeAsync(60 * 1000);
        expect(connect.mock.calls.length).toBe(tries);
    });
});

describe('A sensor allowed on an earlier visit', () => {
    afterEach(() => {
        jest.useRealTimers();
        delete navigator.bluetooth;
    });

    function advertise(device) {
        const e = new Event('advertisementreceived');
        Object.defineProperty(e, 'device', {value: device});
        device.dispatchEvent(e);
    }

    test('connects once it is in range', async () => {
        jest.useFakeTimers();
        const device = FakeDi2(FakeCharacteristic(uuids.di2Buttons));
        device.watchAdvertisements = jest.fn(async () => {});
        navigator.bluetooth = {getDevices: async () => [device]};
        const onConnected = jest.fn();
        const sensor = Connectable({onConnected});

        expect(await sensor.connectKnown('di2')).toBe(true);
        await jest.advanceTimersByTimeAsync(0);
        expect(sensor.isReconnecting()).toBe(true);
        expect(device.watchAdvertisements).toHaveBeenCalledTimes(1);

        advertise(device);
        await jest.advanceTimersByTimeAsync(0);
        expect(onConnected).toHaveBeenCalledTimes(1);
        expect(sensor.getId()).toBe('di2');
    });

    test('a device the browser forgot is not looked for', async () => {
        navigator.bluetooth = {getDevices: async () => []};
        const sensor = Connectable();
        expect(await sensor.connectKnown('di2')).toBe(false);
        expect(sensor.isReconnecting()).toBe(false);
    });

    test('release stops looking and reports the sensor off', async () => {
        jest.useFakeTimers();
        const device = FakeDi2(FakeCharacteristic(uuids.di2Buttons));
        device.watchAdvertisements = jest.fn(async () => {});
        navigator.bluetooth = {getDevices: async () => [device]};
        const onConnectFail = jest.fn();
        const onConnected = jest.fn();
        const sensor = Connectable({onConnected, onConnectFail});

        await sensor.connectKnown('di2');
        await jest.advanceTimersByTimeAsync(0);
        await sensor.release();
        expect(sensor.isReconnecting()).toBe(false);
        expect(onConnectFail).toHaveBeenCalled();

        advertise(device);
        await jest.advanceTimersByTimeAsync(120 * 1000);
        expect(onConnected).not.toHaveBeenCalled();
        expect(device.gatt.connected).toBe(false);
    });

    test('release disconnects a connected sensor', async () => {
        const device = FakeDi2(FakeCharacteristic(uuids.di2Buttons));
        const onDisconnect = jest.fn();
        const sensor = Connectable({device, onDisconnect});
        await sensor.connect();
        await sensor.release();
        expect(device.gatt.connected).toBe(false);
        expect(sensor.isConnected()).toBe(false);
        expect(onDisconnect).toHaveBeenCalledTimes(1);
    });
});
