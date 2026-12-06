import { xf, equals, } from '../functions.js';

//
// Every Bluetooth sensor belongs to a rider. The sensors a rider connected come back
// on their own when that rider logs in again on this browser: each one connects as
// soon as it is in range. Two riders on one laptop keep their own heart rate straps,
// trainers, power meters and Di2. Which sensor provides power, cadence, ... (the
// rider's picks) follows the rider too.
//
// Stored in this browser only: a Web Bluetooth device id means something only to the
// browser profile that allowed the device.
//
// localStorage riderSensors: {<rider id>: {devices: {'ble:heartRateMonitor': <device id>}, pick: {power: 'trainer'}}}
//

const key = 'riderSensors';

function load(storage) {
    try {
        return JSON.parse(storage.getItem(key)) ?? {};
    } catch(_) {
        return {};
    }
}

function get(storage, riderId) {
    const saved = load(storage)[riderId] ?? {};
    return {devices: {...saved.devices}, pick: {...saved.pick}};
}

function update(storage, riderId, change) {
    const all = load(storage);
    all[riderId] = change(get(storage, riderId));
    storage.setItem(key, JSON.stringify(all));
}

// devices: {'ble:heartRateMonitor': ReactiveConnectable, ...}
function RiderDevices({devices, storage = window.localStorage}) {
    let riderId = null;

    function isLooking(device) {
        return device.isConnected() || device.isReconnecting();
    }

    async function onRider(rider) {
        const id = rider?.id ?? null;
        if(equals(id, riderId)) return; // the same rider, updated (FTP, weight)
        const previous = riderId;
        riderId = id;

        if(id === null) {
            // logged out or switching: the next rider brings their own sensors
            await Promise.all(Object.values(devices).map(device => device.release()));
            return;
        }

        const saved = get(storage, id);
        xf.dispatch('sources:picks', saved.pick);

        for(const [source, device] of Object.entries(devices)) {
            // connected before logging in: it is this rider's now
            if(previous === null && device.isConnected()) {
                remember(source);
                continue;
            }
            const deviceId = saved.devices[source];
            if(deviceId && !isLooking(device)) device.connectKnown(deviceId);
        }
    }

    function remember(source) {
        const deviceId = devices[source].getId();
        if(riderId === null || !deviceId) return;
        update(storage, riderId, saved => ({...saved, devices: {...saved.devices, [source]: deviceId}}));
    }

    function forget(source) {
        if(riderId === null) return;
        update(storage, riderId, saved => {
            const {[source]: _, ...rest} = saved.devices;
            return {...saved, devices: rest};
        });
    }

    function onSources(sources) {
        if(riderId === null) return;
        const pick = sources?.pick ?? {};
        if(equals(JSON.stringify(pick), JSON.stringify(get(storage, riderId).pick))) return;
        update(storage, riderId, saved => ({...saved, pick}));
    }

    function start() {
        for(const source of Object.keys(devices)) {
            xf.sub(`${source}:connected`, () => remember(source));
            xf.sub(`${source}:forget`, () => forget(source));
        }
        xf.sub('db:sources', onSources);
        xf.sub('db:rider', onRider);
    }

    return Object.freeze({start, onRider});
}

export { RiderDevices };
