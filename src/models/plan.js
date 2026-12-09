import { isToday } from '../utils.js';
import { workoutDuration } from './profile.js';

//
// How much of a planned workout was ridden, from the saved rides.
//
// A ride belongs to a plan when it was started from it (plannedId, the Intervals.icu
// event). Rides saved before that link existed count when they have the plan's name
// and are from the plan's day. Free rides never tick off a plan.
//
// Time ridden / planned time:  >= 80% done,  50-79% partly done,  below: still to do.
// The bands follow the usual compliance colours of training platforms.
//

const DONE = 0.8;
const PARTLY = 0.5;

function sameDay(a, b) {
    const x = new Date(a);
    const y = new Date(b);
    return x.getFullYear() === y.getFullYear() &&
           x.getMonth() === y.getMonth() &&
           x.getDate() === y.getDate();
}

function belongsTo(plan, ride) {
    if(ride.plannedId) return plan.intervals_id != null && ride.plannedId === String(plan.intervals_id);
    const day = plan.meta?.startDateLocal;
    return Boolean(day) && ride.name === plan.meta?.name && sameDay(ride.timestamp, day);
}

// Workout, [Ride] -> {ride, ratio, status: 'done' | 'partly'} | null
function completion(plan, rides = []) {
    let best = null;
    for(const ride of rides) {
        if(!ride || !belongsTo(plan, ride)) continue;
        const planned = ride.plannedDuration || workoutDuration(plan) || plan.meta?.duration || 0;
        if(planned <= 0) continue;
        const ratio = (ride.duration ?? 0) / planned;
        if(!best || ratio > best.ratio) best = {ride, ratio, planned};
    }
    if(!best || best.ratio < PARTLY) return null;
    return {...best, status: best.ratio >= DONE ? 'done' : 'partly'};
}

// the plan for today on the start screen: the first one still to do, else the first one
// [Workout], [Ride] -> {plan, done} | null
function todaysPlan(planned = [], rides = []) {
    const today = planned.filter(w => isToday(w.meta?.startDateLocal));
    if(today.length === 0) return null;
    const open = today.find(w => !completion(w, rides));
    const plan = open ?? today[0];
    return {plan, done: open ? null : completion(plan, rides)};
}

export {
    completion,
    todaysPlan,
    DONE,
    PARTLY,
};
