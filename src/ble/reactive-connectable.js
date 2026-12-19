import { equals, exists, isArray, xf, wait, } from '../functions.js';
import { models } from '../models/models.js';
import Connectable from './connectable.js';
import { webBle } from './web-ble.js';
import { Device, Status, ControlMode, } from './enums.js';
import { trainerLogEnabled } from '../trainer-log.js';

function ReactiveConnectable(args = {}) {
    // config
    const deviceType = args.deviceType ?? Device.generic;
    const filter = args.filter ?? webBle.filters.generic();
    const identifier = `ble:${deviceType}`;

    const connectable = Connectable({
        filter,
        onData,
        onConnecting,
        onReconnecting,
        onConnected,
        onDisconnect,
        onConnectFail,
    });
    // end config

    // state
    let mode = ControlMode.erg;
    let override = null;
    let slopeCommand = 0;
    let slopeTarget = 0;
    let powerTarget = 0;
    let resistanceTarget = 0;
    let workoutStatus;
    let watchStatus;
    // what a speed/cadence (CSC) device turned out to send: 'cadence', 'speed'
    let measures = [];

    let abortController;
    let signal;
    // end state

    function getIdentifier() {
        return identifier;
    }

    function onConnecting() {
        xf.dispatch(`${getIdentifier()}:connecting`);
    }

    function onReconnecting() {
        xf.dispatch(`${getIdentifier()}:reconnecting`);
    }

    function onConnected() {
        // before connected: the handover reads it there, to know if the trainer got the weight
        xf.dispatch(`${getIdentifier()}:protocol`, connectable.getTrainerProtocol?.());
        xf.dispatch(`${getIdentifier()}:connected`, connectable.getId());
        xf.dispatch(`${getIdentifier()}:name`, connectable.getName());
        if(!equals(deviceType, Device.controllable)) return;
        // The trainer may have reset its control mode while disconnected.
        if(override === ControlMode.sim) onSlopeTarget(slopeTarget);
        else if(workoutStatus === 'started' && watchStatus === 'started') {
            if(mode === ControlMode.erg) onPowerTarget(powerTarget);
            if(mode === ControlMode.resistance) onResistanceTarget(resistanceTarget);
            if(mode === ControlMode.sim) onSlopeTarget(slopeTarget);
        }
    }

    function onDisconnect() {
        slopeCommand++;
        measures = [];
        xf.dispatch(`${getIdentifier()}:disconnected`);
        xf.dispatch(`${getIdentifier()}:name`, '--');

        if(models.sources.isSource('power', getIdentifier())) {
            xf.dispatch(`power`, 0);
        }
        if(models.sources.isSource('cadence', getIdentifier())) {
            xf.dispatch(`cadence`, 0);
        }
        if(models.sources.isSource('speed', getIdentifier())) {
            xf.dispatch(`speed`, 0);
        }
        if(models.sources.isSource('heartRate', getIdentifier())) {
            xf.dispatch(`heartRate`, 0);
        }
        if(models.sources.isSource('smo2', getIdentifier())) {
            xf.dispatch(`smo2`, 0);
        }
        if(models.sources.isSource('thb', getIdentifier())) {
            xf.dispatch(`thb`, 0);
        }
        if(models.sources.isSource('coreBodyTemperature', getIdentifier())) {
            xf.dispatch(`coreBodyTemperature`, 0);
            xf.dispatch(`skinTemperature`, 0);
        }
    }

    function onConnectFail() {
        xf.dispatch(`${getIdentifier()}:disconnected`);
    }

    // a CSC device can have a crank sensor, a wheel sensor or both: report what it sends
    function detectMeasures(data) {
        const seen = [
            'cumulativeCrankRevolutions' in data ? 'cadence' : '',
            'cumulativeWheelRevolutions' in data ? 'speed' : '',
        ].filter(m => m && !measures.includes(m));
        if(seen.length === 0) return;
        measures = [...measures, ...seen];
        xf.dispatch(`${getIdentifier()}:measures`, measures);
    }

    const trainerLog = trainerLogEnabled();

    function onData(data) {
        detectMeasures(data);
        if(trainerLog && equals(deviceType, Device.controllable)) xf.dispatch(`${identifier}:data`, data);

        if('wheelRevsPerSecond' in data && models.sources.isSource('speed', identifier)) {
            xf.dispatch(`speed`, data.wheelRevsPerSecond * models.tyre.circumference());
        }

        if('power' in data && models.sources.isSource('power', identifier)) {
            xf.dispatch(`power`, data.power);
        }

        if('cadence' in data && models.sources.isSource('cadence', identifier)) {
            xf.dispatch(`cadence`, data.cadence);
        }

        // FE-C says whether its speed is the flywheel's or made from power
        if('virtualSpeed' in data && equals(deviceType, Device.controllable)) {
            xf.dispatch(`${identifier}:speedReal`, !data.virtualSpeed);
        }

        if('speed' in data) {
            const speed = models.speed.kmhToMps(data.speed);
            if(equals(deviceType, Device.controllable)) xf.dispatch(`${identifier}:speed`, speed);
            if(models.sources.isSource('speed', identifier)) xf.dispatch('speed', speed);
        }

        if('heartRate' in data && models.sources.isSource('heartRate', identifier)) {
            xf.dispatch(`heartRate`, data.heartRate);

            if('rrInterval' in data) {
                xf.dispatch(`rrInterval`, data.rrInterval);
            }
        }

        if('batteryLevel' in data) {
            xf.dispatch(`${getIdentifier()}:batteryLevel`, data.batteryLevel);
            console.log(`:ble :device ${connectable.getName()} ${getIdentifier()} :battery-level ${data.batteryLevel}`);
        }

        if('currentSaturatedHemoglobin' in data) {
            xf.dispatch(`smo2`, data.currentSaturatedHemoglobin);
        }

        if('totalHemoglobinSaturation' in data) {
            xf.dispatch(`thb`, data.totalHemoglobinSaturation);
        }

        if('coreBodyTemperature' in data) {
            xf.dispatch(`coreBodyTemperature`, data.coreBodyTemperature);
        }

        if('skinTemperature' in data) {
            xf.dispatch(`skinTemperature`, data.skinTemperature);
        }

        if(isArray(data) && data.length > 0) {
            xf.dispatch(`${getIdentifier()}:buttonState`, data);
        }
    }

    async function onSwitch() {
        if(connectable.isConnected()) {
            // disconnected by hand: the rider doesn't want it back automatically
            xf.dispatch(`${getIdentifier()}:forget`);
            connectable.disconnect();
        } else {
            connectable.connect({requesting: true});
        }
    }

    function onMode(x) {
        mode = x;
    }

    // free steps in ERG: the trainer rides in slope without changing the rider's mode
    function onModeOverride(x) {
        override = x;
        slopeCommand++;
    }

    function drivenMode() {
        return override ?? mode;
    }

    // ble/userData.js keeps the weight; a trainer that takes user data (FE-C) gets it again
    function onUserWeight(x) {
        if(!connectable.isConnected()) return;
        connectable.services?.trainer?.setUserData?.({});
    }

    function onPowerTarget(value) {
        powerTarget = value;
        if(!connectable.isConnected() ||
           !equals(drivenMode(), ControlMode.erg)) return;
        connectable.services.trainer.setPowerTarget({power: powerTarget});
    }

    function onResistanceTarget(value) {
        resistanceTarget = value;
        if(!connectable.isConnected() ||
           !equals(drivenMode(), ControlMode.resistance)) return;
        connectable.services.trainer.setResistanceTarget({
            resistance: resistanceTarget,
        });
    }

    async function onSlopeTarget(value) {
        slopeTarget = value;
        const command = ++slopeCommand;
        // A trainer may still be handling its last command. Retry handover grades
        // only while this grade is current, so an ERG step cannot get a late slope.
        const attempts = override === ControlMode.sim ? 8 : 1;
        for(let i = 0; i < attempts; i++) {
            const trainer = connectable.services.trainer;
            if(command !== slopeCommand || !connectable.isConnected() ||
               !trainer || !equals(drivenMode(), ControlMode.sim)) return;
            if(await trainer.setSimulation({grade: value}) !== false) return;
            if(i + 1 < attempts) await wait(250);
        }
    }

    function onTrainerReset() {
        if(!connectable.isConnected() ||
           !exists(connectable.services?.trainer?.reset)) return;
        connectable.services.trainer.reset();
    }

    function start() {
        abortController = new AbortController();
        signal = { signal: abortController.signal };

        xf.sub(`ui:${getIdentifier()}:switch`, onSwitch, signal);

        if(equals(deviceType, Device.controllable)) {
            xf.sub('db:mode',             onMode, signal);
            xf.sub('db:modeOverride',     onModeOverride, signal);
            xf.sub('db:workoutStatus',    x => { workoutStatus = x; }, signal);
            xf.sub('db:watchStatus',      x => { watchStatus = x; }, signal);
            xf.sub('db:weight',           onUserWeight, signal);
            xf.sub('db:powerTarget',      onPowerTarget, signal);
            xf.sub('db:resistanceTarget', onResistanceTarget, signal);
            xf.sub('db:slopeTarget',      onSlopeTarget, signal);
            xf.sub('ui:trainer:reset',    onTrainerReset, signal);
        }
    }

    function stop() {
        slopeCommand++;
        abortController.abort();
    }

    start();

    return Object.freeze({
        getIdentifier,
        start,
        stop,
        ...connectable
    });
}

export default ReactiveConnectable;

