import { exists, xf } from './functions.js';

//
// Speed-source log (diagnostics, off by default): every second, each speed the trainer
// sends next to power, cadence, mode and slope. Shifting in ERG at a steady power shows which
// source follows the flywheel (it jumps with the gear) and which is made from power (it stays).
//
// On: open the app with ?speedlog, or localStorage.setItem('speedLog', '1').
// Off: localStorage.removeItem('speedLog').
// The CSV downloads when the ride stops; auukiSpeedLog.download() any time in the console.
//
// Sources:
//   ftms     FTMS Indoor Bike Data, Instantaneous Speed (km/h), in how many packets per second
//   fec      FE-C page 16 speed (km/h) and its virtual-speed flag (1: made from power)
//   cps      the trainer's Cycling Power service, wheel revolutions per second (read only, never
//            its control point), and the speed on a 2.096 m wheel
//   res      FTMS Resistance Level
//

const wheelCircumference = 2.096; // m, 700x25c: the cps column is relative, the scale is arbitrary

function speedLogEnabled() {
    try {
        if(new URLSearchParams(globalThis.location?.search ?? '').has('speedlog')) {
            globalThis.localStorage?.setItem('speedLog', '1');
        }
        return globalThis.localStorage?.getItem('speedLog') === '1';
    } catch(e) { return false; }
}

// {revs, time} pairs -> revs per second, wheel event time in 1/2048 s rolling over at 32 s
function wheelRate(previous, current) {
    if(!exists(previous) || !exists(current)) return null;
    const revs = current.revs - previous.revs;
    let time = current.time - previous.time;
    if(time < 0) time += 32;
    if(revs < 0 || time <= 0) return null;
    return revs / time;
}

const columns = [
    'clock', 'elapsed', 'mode', 'driven', 'powerTarget', 'slopeTarget', 'power', 'cadence',
    'ftmsSpeed', 'ftmsPackets', 'ftmsWithSpeed', 'fecSpeed', 'fecVirtual', 'cpsRevsPerS',
    'cpsKmh', 'res', 'appVirtualKmh',
];

function SpeedLog() {
    const rows = [];
    const db = {};
    let second = {};
    let wheel  = {last: null, rate: null};

    function reset() {
        second = {ftmsPackets: 0, ftmsWithSpeed: 0};
    }

    function onTrainerData(data = {}) {
        if('dataPage' in data) {
            // FE-C: page 16 has the speed
            if(data.dataPage !== 16) return;
            second.fecSpeed   = data.speed;
            second.fecVirtual = data.virtualSpeed ? 1 : 0;
            return;
        }
        second.ftmsPackets += 1;
        if('speed' in data) {
            second.ftmsWithSpeed += 1;
            second.ftmsSpeed = data.speed;
        }
        if('ResistanceLevel' in data) second.res = data.ResistanceLevel;
    }

    function onCps(data = {}) {
        if(!('cumulativeWheelRevolutions' in data)) return;
        const current = {revs: data.cumulativeWheelRevolutions, time: data.lastWheelEventTime};
        // the same event again: no new revolution, the rate holds until a newer one
        if(wheel.last && current.revs === wheel.last.revs) return;
        const rate = wheelRate(wheel.last, current);
        wheel = {last: current, rate: rate ?? wheel.rate};
    }

    const round = (x, digits = 1) => Number.isFinite(x) ? Number(x.toFixed(digits)) : '';

    function onSecond() {
        const row = {
            clock:         new Date().toISOString().slice(11, 19),
            elapsed:       db.elapsed ?? '',
            mode:          db.mode ?? '',
            driven:        db.modeOverride ?? db.mode ?? '',
            powerTarget:   db.powerTarget ?? '',
            slopeTarget:   db.slopeTarget ?? '',
            power:         db.power1s ?? '',
            cadence:       db.cadence ?? '',
            ftmsSpeed:     round(second.ftmsSpeed),
            ftmsPackets:   second.ftmsPackets,
            ftmsWithSpeed: second.ftmsWithSpeed,
            fecSpeed:      round(second.fecSpeed),
            fecVirtual:    second.fecVirtual ?? '',
            cpsRevsPerS:   round(wheel.rate, 2),
            cpsKmh:        round(Number.isFinite(wheel.rate) ? wheel.rate * wheelCircumference * 3.6 : null),
            res:           second.res ?? '',
            appVirtualKmh: round(Number.isFinite(db.speedVirtual) ? db.speedVirtual * 3.6 : null),
        };
        rows.push(row);
        console.log('speedlog', columns.map(c => row[c]).join(','));
        reset();
    }

    function csv() {
        return [columns.join(','), ...rows.map(row => columns.map(c => row[c]).join(','))].join('\n');
    }

    function download() {
        if(rows.length === 0) return;
        const blob = new Blob([csv()], {type: 'text/csv'});
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = `auuki-speedlog-${new Date().toISOString().slice(0, 19).replace(/:/g, '')}.csv`;
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    }

    function start() {
        reset();
        for(const prop of ['elapsed', 'mode', 'modeOverride', 'powerTarget', 'slopeTarget',
                           'power1s', 'cadence', 'speedVirtual']) {
            xf.sub(`db:${prop}`, value => { db[prop] = value; });
        }
        xf.sub('ble:controllable:data', onTrainerData);
        xf.sub('ble:controllable:cps',  onCps);
        xf.sub('ble:controllable:disconnected', () => { wheel = {last: null, rate: null}; });
        xf.sub('watch:stopped', download);
        setInterval(onSecond, 1000);
        console.log('speedlog', columns.join(','));
    }

    return Object.freeze({start, onTrainerData, onCps, onSecond, rows, csv, download});
}

function startSpeedLog() {
    if(!speedLogEnabled()) return null;
    const log = SpeedLog();
    log.start();
    globalThis.auukiSpeedLog = log;
    return log;
}

export { SpeedLog, startSpeedLog, speedLogEnabled, wheelRate, columns };
