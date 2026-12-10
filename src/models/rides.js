import { avg, equals } from '../functions.js';
import { idb } from '../storage/idb.js';
import { uuid } from '../storage/uuid.js';
import { fileHandler } from '../file.js';
import { fit } from '../fit/fit.js';
import { server } from './server.js';
import { workoutDuration } from './profile.js';
import { fitDeviceIdentity } from './fit-device.js';

//
// A finished ride: encoded as FIT and kept on the server, per rider.
// When the server can't be reached the ride waits in IndexedDB ('activity' store)
// and is sent with the next sync.
//

const store = 'activity';

function encode(db) {
    return fileHandler.toBlob(fit.localActivity.encode({
        records: db.records,
        laps: db.laps,
        events: db.events,
        ftp: db.ftp,
        device: fitDeviceIdentity(db.fitDevice),
    }));
}

function summarize(db, elapsed = db.elapsed) {
    const records = db.records.filter(r => r.timestamp);
    return {
        name: db.rideKind === 'free' ? 'Free ride' : (db.workout?.meta?.name || 'Ride'),
        timestamp: records[0]?.timestamp ?? Date.now(),
        duration: elapsed ?? 0,
        distance: Math.round(db.distance ?? 0),
        power: Math.round(db.powerAvg ?? 0),
        heartRate: Math.round(avg(records.filter(r => r.heart_rate > 0), 'heart_rate') || 0),
        // the recorded seconds, as the FIT file's avg_cadence: the live average also takes
        // every reading before the start and while paused
        cadence: Math.round(avg(records, 'cadence') || 0),
        kcal: Math.round(db.kcal ?? 0),
        ftp: db.ftp,
        ...plannedLink(db),
    };
}

// a planned workout from Intervals.icu: which one, and how long it was meant to be,
// so the plan can show it as done
function plannedLink(db) {
    const workout = db.workout;
    if(db.rideKind !== 'workout' || !workout?.meta?.planned || workout.intervals_id == null) return {};
    return {
        plannedId: String(workout.intervals_id),
        plannedDuration: Math.round(workoutDuration(workout)),
    };
}

// -> {ride, pending} | null when neither the server nor this device kept it
// elapsed: the moving time, read before the watch stops (stopping resets it)
// rideId: the recording's ID, the same on every attempt, so a retry is never stored twice
async function save(db, riderId, elapsed = db.elapsed, rideId = uuid()) {
    const blob = encode(db);
    const summary = summarize(db, elapsed);
    const result = await server.addRide(blob, summary, riderId, rideId);

    if(result.ok) return {ride: result.data, pending: false};

    return keepLocal(blob, summary, riderId, rideId);
}

// keep a ride on this device only, sent with riderId's next sync
// -> {ride, pending: true} | null
async function keep(db, riderId, elapsed = db.elapsed, rideId = uuid()) {
    return keepLocal(encode(db), summarize(db, elapsed), riderId, rideId);
}

// the waiting ride is stored under the recording's ID, flush sends it with that ID
async function keepLocal(blob, summary, riderId, id) {
    const ride = {...summary, id, pending: true, uploads: {garmin: 'none', intervals: 'none'}};
    await idb.put(store, {id, riderId, blob, summary: ride});
    // idb.put resolves even when the write failed (quota, aborted transaction):
    // only a record read back from a later transaction is really kept
    const kept = await idb.get(store, id);
    return equals(kept?.id, id) ? {ride, pending: true} : null;
}

async function pending(riderId) {
    const records = await idb.getAll(store) ?? [];
    return records.filter(r => r.riderId === riderId && r.blob);
}

// send waiting rides to the server, -> number still waiting
async function flush(riderId) {
    let waiting = 0;
    for(const record of await pending(riderId)) {
        const { pending: _, id: __, uploads: ___, ...summary } = record.summary;
        const result = await server.addRide(record.blob, summary, record.riderId, record.id);
        if(result.ok) {
            await idb.remove(store, record.id);
        } else {
            waiting += 1;
        }
    }
    return waiting;
}

async function pendingSummaries(riderId) {
    return (await pending(riderId)).map(r => r.summary);
}

async function download(ride) {
    const name = `auuki-${new Date(ride.timestamp).toISOString().slice(0, 10)}.fit`;
    const result = await server.rideFile(ride.id);
    if(result.ok) {
        fileHandler.download()(result.data, name, fileHandler.Type.OctetStream);
    }
    return result.ok;
}

export const rides = Object.freeze({
    encode,
    summarize,
    save,
    keep,
    flush,
    pendingSummaries,
    download,
});
