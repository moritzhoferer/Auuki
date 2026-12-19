import { exists, xf } from './functions.js';

//
// Trainer log (diagnostics, off by default): one row a second with everything the trainer
// sends, next to what the app sent it and what the free-step handover did. Made to find out how
// a trainer behaves: which speed follows the flywheel, which mass it really rides, how it
// takes a switch from ERG to slope.
//
// On: open the app with ?trainerlog, or localStorage.setItem('trainerLog', '1').
// Off: localStorage.removeItem('trainerLog').
// The CSV downloads when the ride stops; auukiTrainerLog.download() any time in the console.
//
// Columns
//   fixed     clock, elapsed, mode, driven (what the trainer is driven in), targets, power,
//             cadence, the app's virtual speed
//   summary   ftmsSpeed (and in how many packets a second it came), fecSpeed + fecVirtual,
//             cpsRevsPerS / cpsKmh (wheel revolutions of the trainer's power service, on a
//             2.096 m wheel: relative, the scale is arbitrary), res (FTMS resistance level)
//   handover  phase and seconds of the lead-in, the slope a switch sent and where its wheel
//             speed came from, the trainer's protocol and the mass it rides (told, or learned
//             on FTMS, models/trainer-mass.js) and whether its speed in ERG follows its flywheel
//   raw       every value the trainer sent in that second, by source: trainer.<field> (FTMS or
//             Wahoo), fec<page>.<field> (FE-C), cps.<field> (the power service, read only)
//

const wheelCircumference = 2.096;

function trainerLogEnabled() {
    try {
        if(new URLSearchParams(globalThis.location?.search ?? '').has('trainerlog')) {
            globalThis.localStorage?.setItem('trainerLog', '1');
        }
        return globalThis.localStorage?.getItem('trainerLog') === '1';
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
    'clock', 'elapsed', 'mode', 'driven', 'powerTarget', 'slopeTarget', 'resistanceTarget',
    'power', 'cadence', 'heartRate', 'appVirtualKmh',
    'ftmsSpeed', 'ftmsPackets', 'ftmsWithSpeed', 'fecSpeed', 'fecVirtual', 'cpsRevsPerS', 'cpsKmh', 'res',
    'phase', 'phaseSeconds', 'switchSlope', 'switchSource', 'switchKmh', 'switchPower',
    'protocol', 'trainerMass', 'massKnown', 'speedIsFlywheel',
];

// the fields shown on the console line, every second
const consoleColumns = ['clock', 'elapsed', 'driven', 'powerTarget', 'slopeTarget', 'power',
                        'cadence', 'ftmsSpeed', 'fecSpeed', 'fecVirtual', 'cpsKmh', 'phase', 'switchSlope'];

const round = (x, digits = 1) => Number.isFinite(x) ? Number(x.toFixed(digits)) : '';
const cell  = (x) => x === true ? 1 : x === false ? 0 : (x ?? '');

function WheelRevs() {
    let last = null, rate = null;
    function add(data) {
        if(!('cumulativeWheelRevolutions' in data)) return;
        const current = {revs: data.cumulativeWheelRevolutions, time: data.lastWheelEventTime};
        // the same event again: no new revolution, the rate holds until a newer one
        if(last && current.revs === last.revs) return;
        rate = wheelRate(last, current) ?? rate;
        last = current;
    }
    return {add, rate: () => rate, reset: () => { last = null; rate = null; }};
}

function TrainerLog() {
    const rows   = [];
    const raws   = [];
    const seen   = new Set();
    const db     = {};
    const wheel  = {cps: WheelRevs(), trainer: WheelRevs()};
    let second   = {};
    let raw      = {};
    let handover = {phase: 'none', seconds: 0, mass: null, flywheel: null};

    function reset() {
        second = {ftmsPackets: 0, ftmsWithSpeed: 0};
        raw    = {};
    }

    function keep(prefix, data) {
        for(const [key, value] of Object.entries(data)) {
            if(!(typeof value === 'number' || typeof value === 'boolean' || value === null)) continue;
            const name = `${prefix}.${key}`;
            raw[name] = value;
            seen.add(name);
        }
    }

    function onTrainerData(data = {}) {
        if('dataPage' in data) {
            // FE-C: page 16 has the speed
            keep(`fec${data.dataPage}`, data);
            if(data.dataPage !== 16) return;
            second.fecSpeed   = data.speed;
            second.fecVirtual = data.virtualSpeed ? 1 : 0;
            return;
        }
        keep('trainer', data);
        wheel.trainer.add(data);
        second.ftmsPackets += 1;
        if('speed' in data) {
            second.ftmsWithSpeed += 1;
            second.ftmsSpeed = data.speed;
        }
        if('ResistanceLevel' in data) second.res = data.ResistanceLevel;
    }

    function onCps(data = {}) {
        keep('cps', data);
        wheel.cps.add(data);
    }

    function onSwitch(x = {}) {
        second.switchSlope  = x.slope;
        second.switchSource = x.source;
        second.switchKmh    = Number.isFinite(x.speed) ? x.speed * 3.6 : null;
        second.switchPower  = x.power;
    }

    function onSecond() {
        // the power service, else a Wahoo trainer's own wheel revolutions
        const rate = wheel.cps.rate() ?? wheel.trainer.rate();
        const mass = handover.mass;
        const row = {
            clock:            new Date().toISOString().slice(11, 19),
            elapsed:          db.elapsed,
            mode:             db.mode,
            driven:           db.modeOverride ?? db.mode,
            powerTarget:      db.powerTarget,
            slopeTarget:      db.slopeTarget,
            resistanceTarget: db.resistanceTarget,
            power:            round(db.power1s),
            cadence:          db.cadence,
            heartRate:        db.heartRate,
            appVirtualKmh:    round(Number.isFinite(db.speedVirtual) ? db.speedVirtual * 3.6 : null),
            ftmsSpeed:        round(second.ftmsSpeed),
            ftmsPackets:      second.ftmsPackets,
            ftmsWithSpeed:    second.ftmsWithSpeed,
            fecSpeed:         round(second.fecSpeed),
            fecVirtual:       second.fecVirtual,
            cpsRevsPerS:      round(rate, 2),
            cpsKmh:           round(Number.isFinite(rate) ? rate * wheelCircumference * 3.6 : null),
            res:              second.res,
            phase:            handover.phase,
            phaseSeconds:     handover.seconds,
            switchSlope:      second.switchSlope,
            switchSource:     second.switchSource,
            switchKmh:        round(second.switchKmh),
            switchPower:      round(second.switchPower),
            protocol:         mass?.protocol,
            trainerMass:      mass?.mass,
            massKnown:        mass?.known,
            speedIsFlywheel:  handover.flywheel,
        };
        rows.push(row);
        raws.push(raw);
        console.log('trainerlog', consoleColumns.map(c => cell(row[c])).join(','));
        reset();
    }

    function header() {
        return [...columns, ...[...seen].sort()];
    }

    function csv() {
        const names = header();
        const lines = rows.map((row, i) => names.map(c => cell(c in row ? row[c] : raws[i][c])).join(','));
        return [names.join(','), ...lines].join('\n');
    }

    function download() {
        if(rows.length === 0) return;
        const blob = new Blob([csv()], {type: 'text/csv'});
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = `auuki-trainerlog-${new Date().toISOString().slice(0, 19).replace(/:/g, '')}.csv`;
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    }

    function start() {
        reset();
        for(const prop of ['elapsed', 'mode', 'modeOverride', 'powerTarget', 'slopeTarget',
                           'resistanceTarget', 'power1s', 'cadence', 'heartRate', 'speedVirtual']) {
            xf.sub(`db:${prop}`, value => { db[prop] = value; });
        }
        xf.sub('ble:controllable:data', onTrainerData);
        xf.sub('ble:controllable:cps',  onCps);
        xf.sub('ble:controllable:disconnected', () => { wheel.cps.reset(); wheel.trainer.reset(); });
        xf.sub('handover:cue',    ({phase, seconds}) => { handover.phase = phase; handover.seconds = seconds; });
        xf.sub('handover:switch', onSwitch);
        xf.sub('handover:mass',   mass => { handover.mass = mass; });
        xf.sub('handover:flywheel', x => { handover.flywheel = x; });
        xf.sub('watch:stopped', download);
        setInterval(onSecond, 1000);
        console.log('trainerlog on:', consoleColumns.join(','));
    }

    return Object.freeze({start, onTrainerData, onCps, onSwitch, onSecond, rows, csv, header, download});
}

function startTrainerLog() {
    if(!trainerLogEnabled()) return null;
    const log = TrainerLog();
    log.start();
    globalThis.auukiTrainerLog = log;
    return log;
}

export { TrainerLog, startTrainerLog, trainerLogEnabled, wheelRate, columns };
