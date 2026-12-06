import { print, } from '../functions.js';
import ReactiveConnectable from './reactive-connectable.js';
import { webBle, } from './web-ble.js';
import { Device, } from './enums.js';
import { RiderDevices } from './rider-devices.js';

const controllable = ReactiveConnectable({
    deviceType: Device.controllable,
    filter: webBle.filters.controllable(),
});

const speedCadenceSensor = ReactiveConnectable({
    deviceType: Device.speedCadenceSensor,
    filter: webBle.filters.speedCadenceSensor(),
});

// same Bluetooth service (CSC) as the cadence sensor: a second slot for a wheel sensor
const speedSensor = ReactiveConnectable({
    deviceType: Device.speedSensor,
    filter: webBle.filters.speedCadenceSensor(),
});

const heartRateMonitor = ReactiveConnectable({
    deviceType: Device.heartRateMonitor,
    filter: webBle.filters.heartRateMonitor(),
});

const powerMeter = ReactiveConnectable({
    deviceType: Device.powerMeter,
    filter: webBle.filters.powerMeter(),
});

const moxy = ReactiveConnectable({
    deviceType: Device.smo2,
    filter: webBle.filters.smo2(),
});

const coreTemp = ReactiveConnectable({
    deviceType: Device.coreTemp,
    filter: webBle.filters.coreTemp(),
});

const openBikeControl = ReactiveConnectable({
    deviceType: Device.openBikeControl,
    filter: webBle.filters.openBikeControl(),
});

const di2 = ReactiveConnectable({
    deviceType: Device.di2,
    filter: webBle.filters.di2(),
});

// by event prefix, as in models/sensors.js
const devices = Object.fromEntries([
    controllable, speedCadenceSensor, speedSensor, heartRateMonitor, powerMeter,
    moxy, coreTemp, openBikeControl, di2,
].map(device => [device.getIdentifier(), device]));

RiderDevices({devices}).start();

export { devices };

