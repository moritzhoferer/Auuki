//
// The sensor types the app can connect, in display order.
// `more` ones are rarely used and sit behind 'More sensors' until connected.
// `ble` / `ant` are the event prefixes of ble/devices.js and ant/devices.js:
// ui:<id>:switch connects or disconnects, <id>:connected / :disconnected / :connecting,
// <id>:name and <id>:batteryLevel report back.
//

const sensors = [
    {id: 'trainer',    label: 'Trainer',           icon: 'trainer',    ble: 'ble:controllable',       ant: 'ant:controllable', provides: ['power', 'cadence', 'speed', 'heartRate']},
    {id: 'hrm',        label: 'Heart rate',        icon: 'hrm',        ble: 'ble:heartRateMonitor',   ant: 'ant:hrm',          provides: ['heartRate']},
    {id: 'power',      label: 'Power meter',       icon: 'power',      ble: 'ble:powerMeter',                                  provides: ['power', 'cadence']},
    // cadence and speed sensors share the Bluetooth CSC service; `detect`: they count
    // for a value only once they send it (sensors[id].measures), so a combo sensor
    // in either slot provides both
    {id: 'cadence',    label: 'Cadence sensor',    icon: 'cadence',    ble: 'ble:speedCadenceSensor',                          provides: ['cadence', 'speed'], detect: true},
    {id: 'speed',      label: 'Speed sensor',      icon: 'speed',      ble: 'ble:speedSensor',                                 provides: ['speed', 'cadence'], detect: true},
    {id: 'smo2',       label: 'Muscle oxygen',     icon: 'smo2',       ble: 'ble:smo2',                                        provides: ['smo2', 'thb'], more: true},
    {id: 'core',       label: 'Core temperature',  icon: 'core',       ble: 'ble:coreTemp',                                    provides: ['coreBodyTemperature', 'skinTemperature', 'heartRate'], more: true},
    {id: 'controller', label: 'Controller',        icon: 'controller', ble: 'ble:openBikeControl',                             provides: ['virtualGear'], more: true},
    {id: 'di2',        label: 'Di2 buttons',       icon: 'controller', ble: 'ble:di2',                                         provides: [], more: true},
];

// data that several sensors can provide, and who provides it, best first.
// The highest connected one is used (db.sources[metric]) unless the rider picked
// another connected one (db.sources.pick[metric] = sensor id).
//   power:     a power meter measures at the cranks/pedals, like outdoors
//   cadence:   a dedicated sensor, then crank revs from a power meter; trainers often estimate it
//   speed:     a wheel sensor (free rollers, wheel-on trainers). Without one speed and
//              distance are virtual, from power (sources.virtualState)
//   heartRate: a strap, then what CORE or the trainer relay
const sharedMetrics = [
    {metric: 'power',     label: 'Power from',      priority: ['power', 'trainer']},
    {metric: 'cadence',   label: 'Cadence from',    priority: ['cadence', 'speed', 'power', 'trainer']},
    {metric: 'speed',     label: 'Speed from',      priority: ['speed', 'cadence']},
    {metric: 'heartRate', label: 'Heart rate from', priority: ['hrm', 'core', 'trainer']},
];

// the connected providers of a metric, best first
function providers(metric, sensorStatus = {}) {
    const shared = sharedMetrics.find(m => m.metric === metric);
    return (shared?.priority ?? [])
        .filter(id => isConnected(sensorStatus, id))
        .map(sensorById)
        .filter(s => !s.detect || (sensorStatus[s.id]?.measures ?? []).includes(metric));
}

// {power: 'ble:powerMeter', ...} for every shared metric with a connected provider.
// Metrics nobody connected provides are left out, so the last source stays and
// its disconnect still zeroes the value. virtualState: speed and distance come from
// a wheel sensor ('speed') or are computed from power ('power').
function resolveSources(sensorStatus = {}, pick = {}) {
    const result = {};
    for(const {metric} of sharedMetrics) {
        const connected = providers(metric, sensorStatus);
        if(connected.length === 0) continue;
        const sensor = connected.find(s => s.id === pick[metric]) ?? connected[0];
        result[metric] = sensor.ble;
    }
    result.virtualState = result.speed ? 'speed' : 'power';
    return result;
}

function sensorById(id) {
    return sensors.find(s => s.id === id);
}

// 'ble:powerMeter' -> sensor
function sensorBySource(source = '') {
    return sensors.find(s => s.ble === source || s.ant === source);
}

function emptyStatus() {
    return Object.fromEntries(sensors.map(s => [s.id, {status: 'off', name: '', battery: -1, via: '', measures: []}]));
}

function isConnected(sensorStatus = {}, id) {
    return sensorStatus[id]?.status === 'on';
}

// a free ride without a smart trainer has nothing to steer: mode and target are locked.
// Workouts keep them, the intensity still scales the targets you ride by feel.
function trainerLocked(sensorStatus = {}, rideKind = '') {
    return rideKind === 'free' && !isConnected(sensorStatus, 'trainer');
}

function connectedCount(sensorStatus = {}) {
    return sensors.filter(s => isConnected(sensorStatus, s.id)).length;
}

export {
    sensors,
    sharedMetrics,
    providers,
    resolveSources,
    sensorById,
    sensorBySource,
    emptyStatus,
    isConnected,
    trainerLocked,
    connectedCount,
};
