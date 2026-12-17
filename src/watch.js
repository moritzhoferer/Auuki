import { equals, exists, empty, xf } from './functions.js';
import { models } from './models/models.js';
import { EventType } from './activity/enums.js';
import { cadenceRange, heartRateRange } from './models/targets.js';
import { Handover } from './handover.js';
import { isFreeStep } from './models/handover.js';
import { stepRange, scaleRange, scaleWatts, clampIntensity, intensityLimits,
         autoStartWatts, autoStartDefault, autoStartSeconds, nextAutoStartCharge, } from './models/range.js';

// screens where pedalling (or a controller's resume) may start the chosen ride
const autoStartScreens = ['ready', 'ride'];


const timer = new Worker(new URL('./timer.js', import.meta.url), {type: 'module'});

class Watch {
    constructor(args) {
        this.elapsed          = 0;
        this.lapTime          = 0;
        this.stepTime         = 0;

        this.intervalIndex    = 0;
        this.stepIndex        = 0;
        this.intervalDuration = 0;
        this.stepDuration     = 0;

        this.state            = 'stopped';
        this.stateWorkout     = 'stopped';

        // Distance
        this.intervalType      = 'duration';
        // end Distance

        this.intervals         = [];
        this.textEvents        = [];
        this.textEvent         = '';
        this.workoutType       = "workout";
        this.autoStartCharge   = 0;
        this.autoPauseCounter  = 0;
        this.hasBeenAutoPaused = false;
        this.autoPause         = true;
        this.autoStart         = true;
        this.screen            = '';
        this.workout           = undefined;
        this.rideKind          = 'workout';
        this.ftp               = 0;
        this.intensity         = 100;
        this.init();
    }
    init() {
        const self = this;

        // Data subs
        xf.sub('db:elapsed',       elapsed => { self.elapsed       = elapsed; });
        xf.sub('db:lapTime',          time => { self.lapTime       = time; });
        xf.sub('db:stepTime',         time => { self.stepTime      = time; });
        xf.sub('db:intervalDuration', time => { self.lapDuration   = time; });
        xf.sub('db:stepDuration',     time => { self.stepDuration  = time; });
        xf.sub('db:intervalIndex',   index => { self.intervalIndex = index; });
        xf.sub('db:stepIndex',       index => { self.stepIndex     = index; });
        xf.sub('db:watchStatus',     state => { self.state         = state; });
        xf.sub('db:screen',         screen => {
            self.screen = screen;
            // a new screen re-arms the auto start; the ride screen keeps it, so a stopped ride stays stopped
            if(self.isStopped() && !equals(screen, 'ride')) self.setAutoStartCharge(0);
        });
        xf.sub('db:rideKind',         kind => { self.rideKind      = kind; });
        xf.sub('db:ftp',               ftp => { self.ftp           = ftp; });
        xf.sub('db:intensity',   intensity => { self.intensity     = intensity; });
        xf.sub('db:workoutStatus',   state => {
            self.stateWorkout = state;

            if(!self.isWorkoutStarted()) {
                self.dispatchTextEvent();
            }

            if(self.isWorkoutDone()) {
                xf.dispatch('watch:lap');
                // reset slope to 0% when workout is done
                xf.dispatch('ui:slope-target-set', 0);
                console.log(`Workout done!`);
            }
        });
        xf.sub('db:workout',       workout => {
            self.workout    = workout;
            self.intervals  = workout.intervals;
            self.textEvents = flattenMessages(self.intervals);
            if(workout.meta.category?.toLowerCase().includes("test")) {
                self.workoutType = "test";
                // force turn off auto pausing for Test Category workouts
                xf.dispatch(`sources`, {autoPause: false});
            } else {
                self.workoutType = "workout";
            }
            console.log(`:workout :type ${self.workoutType}`);
            self.dispatchTextEvent();
        });
        xf.sub('db:power1s', self.onPower1s.bind(this));
        xf.sub('db:sources', self.onSources.bind(this));
        timer.addEventListener('message', self.onTick.bind(self));

        // UI subs
        xf.sub('ui:workoutStart', e => { self.startWorkout();   });
        xf.sub('ui:watchStart',   e => { self.start();          });
        xf.reg('workout:restore', (_, db) => { self.restoreWorkout(db); });
        xf.sub('ui:watchPause',   e => { self.pause();          });
        xf.reg('ui:watchResume', (_, db) => { if(db.unsavedElapsed == null) self.resume(); });
        xf.reg('ui:watchLap', (_, db) => { if(db.unsavedElapsed == null) self.lap(); });
        xf.reg('ui:watchBack', (_, db) => { if(db.unsavedElapsed == null) self.back(); });
        // the finish sheet asks save / resume / discard before this
        xf.sub('ui:watchStop',    e => { self.stop();           });
    }
    isStarted()        { return this.state        === 'started'; };
    isPaused()         { return this.state        === 'paused'; };
    isStopped()        { return this.state        === 'stopped'; };
    isWorkoutStarted() { return this.stateWorkout === 'started'; };
    isWorkoutDone()    { return this.stateWorkout === 'done'; };
    isIntervalType(type) {
        return equals(this.intervalType, type);
    }
    status() {
        return this.state;
    }
    onSources(value) {
        this.autoPause = value.autoPause ?? this.autoPause;
        this.autoStart = value.autoStart ?? this.autoStart;
    }
    onPower1s(power) {
        if(this.autoPause) {
            if(power === 0 && this.isStarted()) {
                this.autoPauseCounter += 1;
            } else {
                this.autoPauseCounter = 0;
            }

            if(this.autoPauseCounter >= 4) {
                this.autoPauseCounter = 0;
                xf.dispatch(`ui:watchPause`);
                this.hasBeenAutoPaused = true;
            }

            if(power > 40 && this.hasBeenAutoPaused) {
                xf.dispatch(`ui:watchResume`);
            }
        }

        if(this.autoStart && this.isStopped()) {
            // only once a ride is chosen: pedalling elsewhere (start, library) starts nothing
            if(!autoStartScreens.includes(this.screen)) return this.setAutoStartCharge(0);
            if(this.autoStartCharge < 0) return;
            const charge = nextAutoStartCharge(this.autoStartCharge, power, this.autoStartPower());
            if(charge >= autoStartSeconds) {
                this.setAutoStartCharge(-1);
                // the chosen ride decides: free rides start no workout
                xf.dispatch('ui:ride:start');
                return;
            }
            this.setAutoStartCharge(Math.max(0, charge));
        }
    }
    // seconds charged towards the auto start, -1 once the ride has started
    setAutoStartCharge(charge) {
        if(this.autoStartCharge === charge) return;
        this.autoStartCharge = charge;
        xf.dispatch('watch:autoStartCharge', charge < 0 ? 0 : charge / autoStartSeconds);
    }
    // a workout starts at the low edge of its first step, a free ride above 40 W
    autoStartPower() {
        if(!equals(this.rideKind, 'workout')) return autoStartDefault + 1;
        return autoStartWatts(this.workout, this.ftp, this.intensity);
    }
    start() {
        const self = this;
        if(self.isStarted() && !self.isWorkoutStarted()) {
            self.pause();
        } else {
            timer.postMessage('start');
            xf.dispatch('watch:started');

            xf.dispatch('watch:event', {
                timestamp: Date.now(),
                type: EventType.start,
            });
        }
    }
    startWorkout() {
        const self = this;

        // in case of pressing play button while the auto start charges
        this.setAutoStartCharge(-1);

        if(self.isWorkoutStarted() || (
            // check for intervalIndex allows for multiple workouts in one session
            self.isWorkoutDone() && self.intervalIndex > 0
        )) {
            return;
        }

        let intervalTime = 0;
        let stepTime     = 0;

        if(self.intervals[0]?.steps?.length) {
            intervalTime = self.intervals[0]?.duration ?? 0;
            stepTime     = self.intervals[0].steps[0].duration ?? 0;

            xf.dispatch('workout:started');

            xf.dispatch('watch:intervalDuration', intervalTime);
            xf.dispatch('watch:stepDuration',     stepTime);
            xf.dispatch('watch:lapTime',          intervalTime);
            xf.dispatch('watch:stepTime',         stepTime);
            xf.dispatch('watch:intervalIndex',    0);
            xf.dispatch('watch:stepIndex',        0);
        }

        if(exists(self.points)) {
            self.intervalType = 'distance';
        }

        if(!self.isStarted()) {
            self.start();
        }

        self.dispatchTextEvent();
    }
    restoreWorkout(db) {
        const self = this;

        if(self.isWorkoutStarted()) {
            this.restoredStep = true;
            const step = db.workout?.intervals?.[db.intervalIndex]?.steps?.[db.stepIndex];
            xf.dispatch('ui:cadence-target-range-set', cadenceRange(step));
            xf.dispatch('ui:heart-rate-target-range-set', heartRateRange(step));
            xf.dispatch('workout:started');
        }
        if(self.isStarted()) {
            self.pause();
        }
    }
    resume() {
        const self = this;
        if(!self.isStarted()) {
            if(self.restoredStep && self.isWorkoutStarted()) {
                self.restoredStep = false;
                xf.dispatch('watch:restore-step');
            }
            timer.postMessage('start');
            xf.dispatch('watch:started');

            xf.dispatch('watch:event', {
                timestamp: Date.now(),
                type: EventType.start,
            });

            this.hasBeenAutoPaused = false;
        }
    }
    pause() {
        const self = this;
        timer.postMessage('pause');
        xf.dispatch('watch:paused');

        xf.dispatch('watch:event', {
            timestamp: Date.now(),
            type: EventType.stop,
        });
    }
    stop() {
        const self = this;
        if(self.isStarted() || self.isPaused()) {
            timer.postMessage('stop');

            xf.dispatch('watch:event', {
                timestamp: Date.now(),
                type: EventType.stop,
            });


            if(self.isWorkoutStarted()) {
                xf.dispatch('workout:stopped');
            }

            self.lap();

            // should be called after event and lap are created
            xf.dispatch('watch:stopped');

            self.restoredStep = false;
            xf.dispatch('watch:reset-position');
            xf.dispatch('watch:elapsed', 0);
            xf.dispatch('watch:lapTime', 0);
        }
    }
    onTick() {
        const self   = this;
        if(!self.isStarted()) return;
        let elapsed  = self.elapsed + 1;
        let lapTime  = self.lapTime;
        let stepTime = self.stepTime;

        if(self.isWorkoutStarted() && !equals(self.stepTime, 0)) {
            lapTime  -= 1;
            stepTime -= 1;
        } else {
            lapTime  += 1;
        }

        if(equals(lapTime, 4) && stepTime > 0) {
            xf.dispatch('watch:beep', 'interval');
        }
        xf.dispatch('watch:elapsed',  elapsed);
        xf.dispatch('watch:lapTime',  lapTime);
        xf.dispatch('watch:stepTime', stepTime);
        if(self.isWorkoutStarted()) xf.dispatch('handover:tick', stepTime);

        if(self.isWorkoutStarted() &&
           (stepTime <= 0) &&
            this.isIntervalType('duration')) {

            self.step();
        }

        // stepTime is written before stepIndex, so choose the message after step()
        self.dispatchTextEvent();
    }
    dispatchTextEvent() {
        let message = '';

        if(this.isWorkoutStarted() && exists(this.intervals) && !empty(this.intervals)) {
            const second = workoutSecond(
                this.intervals,
                this.intervalIndex,
                this.stepIndex,
                this.stepDuration,
                this.stepTime,
            );
            message = messageAt(this.textEvents, second);
        }

        if(equals(message, this.textEvent)) return;

        this.textEvent = message;
        xf.dispatch('watch:workoutTextEvent', message);
    }
    lap() {
        const self = this;

        if(self.isWorkoutStarted()) {
            let i             = self.intervalIndex;
            let s             = self.stepIndex;
            let intervals     = self.intervals;
            let moreIntervals = i < (intervals.length - 1);

            if(moreIntervals) {
                i += 1;
                s  = 0;

                self.nextInterval(intervals, i, s);
                self.nextStep(intervals, i, s);
            } else {
                xf.dispatch('workout:done');
            }
        } else {
            xf.dispatch('watch:lap');
            xf.dispatch('watch:lapTime', 0);
        }
    }
    step() {
        const self        = this;
        let i             = self.intervalIndex;
        let s             = self.stepIndex;
        let intervals     = self.intervals;
        let steps         = intervals[i].steps;
        let moreIntervals = i < (intervals.length  - 1);
        let moreSteps     = s < (steps.length - 1);

        if(moreSteps) {
            s += 1;
            self.nextStep(intervals, i, s);
        } else if (moreIntervals) {
            i += 1;
            s  = 0;

            self.nextInterval(intervals, i, s);
            self.nextStep(intervals, i, s);
        } else {
            xf.dispatch('workout:done');
        }
    }
    nextInterval(intervals, intervalIndex, stepIndex) {
        if(exists(intervals[intervalIndex].duration)) {
            return this.nextDurationInterval(intervals, intervalIndex, stepIndex);
        }
        return undefined;
    }
    nextStep(intervals, intervalIndex, stepIndex) {
        if(this.isDurationStep(intervals, intervalIndex, stepIndex)) {
            this.intervalType = 'duration';
            return this.nextDurationStep(intervals, intervalIndex, stepIndex);
        }
        return undefined;
    }
    back() {
        const self = this;

        if(self.isWorkoutStarted()) {
            let i             = self.intervalIndex;
            let s             = self.stepIndex;
            let intervals     = self.intervals;
            let lessIntervals = (i - 1) >= 0;

            if(lessIntervals) {
                i -= 1;
                s  = 0;

                self.nextInterval(intervals, i, s);
                self.nextStep(intervals, i, s);
            }
        } else {
            xf.dispatch('watch:lap');
            xf.dispatch('watch:lapTime', 0);
        }
    }

    isDurationStep(intervals, intervalIndex, stepIndex) {
        return exists(intervals[intervalIndex].steps[stepIndex].duration);
    }
    nextDurationInterval(intervals, intervalIndex, stepIndex) {
        const intervalDuration = this.intervalsToDuration(intervals, intervalIndex);
        const stepDuration     = this.intervalsToStepDuration(intervals, intervalIndex, stepIndex);
        this.dispatchInterval(intervalDuration, intervalIndex);
    }
    nextDurationStep(intervals, intervalIndex, stepIndex) {
        const stepDuration = this.intervalsToStepDuration(intervals, intervalIndex, stepIndex);
        this.dispatchStep(stepDuration, stepIndex);
    }
    intervalsToDuration(intervals, intervalIndex) {
        return intervals[intervalIndex].duration;
    }
    intervalsToStepDuration(intervals, intervalIndex, stepIndex) {
        const steps = intervals[intervalIndex].steps;
        return steps[stepIndex].duration;
    }
    dispatchInterval(intervalDuration, intervalIndex) {
        xf.dispatch('watch:intervalDuration', intervalDuration);
        xf.dispatch('watch:lapTime',          intervalDuration);
        xf.dispatch('watch:intervalIndex',    intervalIndex);
        xf.dispatch('watch:lap');
    }
    dispatchStep(stepDuration, stepIndex) {
        this.restoredStep = false;
        xf.dispatch('watch:stepDuration', stepDuration);
        xf.dispatch('watch:stepTime',     stepDuration);
        xf.dispatch('watch:stepIndex',    stepIndex);
        xf.dispatch('watch:step');
    }
}

// These regs have access to the global db state and can mutate it
xf.reg('watch:lapDuration',    (time, db) => db.intervalDuration = time);
xf.reg('watch:stepDuration',   (time, db) => db.stepDuration     = time);
xf.reg('watch:lapTime',        (time, db) => db.lapTime          = time);
xf.reg('watch:stepTime',       (time, db) => db.stepTime         = time);
xf.reg('watch:workoutTextEvent', (message, db) => {
    db.workoutTextEvent = message;
});
xf.reg('watch:intervalIndex', (index, db) => db.intervalIndex    = index);
xf.reg('watch:reset-position', (_, db) => {
    db.intervalIndex = 0;
    db.stepIndex = 0;
});
xf.reg('watch:stepIndex', (index, db) => {
    db.stepIndex = index;
    setStepTargets(db);
});
xf.reg('watch:restore-step', (_, db) => setStepTargets(db, db.slopeTarget));

function setStepTargets(db, restoredSlope) {
    const {intervalIndex, stepIndex, stepTime: seconds} = db;
    const intervals = db.workout?.intervals;
    const step = stepWithTerrain(intervals?.[intervalIndex], stepIndex);
    if(!step) return;

    // free steps in ERG hand over to slope, before the power target goes out
    xf.dispatch('handover:step', {step, next: stepAfter(intervals, intervalIndex, stepIndex), seconds, restoredSlope});
    setPowerTargets(step, db);

    // set targets only, the control mode stays the user's choice
    if(exists(step.slope) && !db.modeOverride) {
        xf.dispatch('ui:slope-target-set', step.slope);
    }
    if(exists(step.distance)) xf.dispatch('ui:distance-target-set', step.distance);
    xf.dispatch('ui:cadence-target-set', step.cadence ?? 0);
    xf.dispatch('ui:cadence-target-range-set', cadenceRange(step));
    xf.dispatch('ui:heart-rate-target-range-set', heartRateRange(step));
}

// the step after this one, across intervals
function stepAfter(intervals = [], intervalIndex, stepIndex) {
    const interval = intervals[intervalIndex];
    if(stepIndex + 1 < interval.steps.length) return stepWithTerrain(interval, stepIndex + 1);
    return stepWithTerrain(intervals[intervalIndex + 1], 0);
}

function stepWithTerrain(interval, index) {
    const step = interval?.steps?.[index];
    if(!exists(step?.slope) || step.terrain) return step;
    // Saved ZWO workouts predate the terrain flag. A flat single free step used
    // to get a placeholder slope of zero, even without Sim or Track.
    if(isFreeStep(step) && (step.slope !== 0 || exists(step.distance) || interval.steps.length > 1)) return step;
    return {...step, slope: undefined};
}

// the power target and range of a workout step, scaled by the workout intensity
function setPowerTargets(step = {}, db) {
    const intensity = db.intensity ?? 100;
    xf.dispatch('ui:power-target-range-set', scaleRange(stepRange(step, db.ftp), intensity));
    xf.dispatch('ui:power-target-set', exists(step.power) ?
        scaleWatts(models.ftp.toAbsolute(step.power, db.ftp), intensity) : 0);
}

// workout intensity: − and + in ERG during a workout. Every workout starts at 100 %.
function setIntensity(value, db) {
    db.intensity = clampIntensity(value);
    if(equals(db.watchStatus ?? 'stopped', 'stopped')) return presetFirstStep(db);
    const step = db.workout?.intervals?.[db.intervalIndex]?.steps?.[db.stepIndex];
    if(exists(step)) setPowerTargets(step, db);
}
// Before the start the trainer already holds the first step's power target, so
// pedalling meets ERG resistance and reaches the auto start power. A first step
// without a power target keeps the current target: the handover starts with the ride.
function presetFirstStep(db) {
    if(!equals(db.screen, 'ready') || !equals(db.rideKind, 'workout') ||
       !equals(db.watchStatus ?? 'stopped', 'stopped')) return;
    const step = stepWithTerrain(db.workout?.intervals?.[0], 0);
    if(!exists(step) || isFreeStep(step)) return;
    setPowerTargets(step, db);
}
xf.reg('ride:preset', (_, db) => presetFirstStep(db));
xf.reg('db:ftp', (_, db) => presetFirstStep(db));
xf.reg('ui:intensity-set', (value, db) => setIntensity(value, db));
xf.reg('ui:intensity-inc', (_, db) => setIntensity((db.intensity ?? 100) + intensityLimits.step, db));
xf.reg('ui:intensity-dec', (_, db) => setIntensity((db.intensity ?? 100) - intensityLimits.step, db));
xf.reg('db:workout', (_, db) => { db.intensity = 100; });
xf.reg('workout:started', (x, db) => db.workoutStatus = 'started');
xf.reg('workout:stopped', (x, db) => db.workoutStatus = 'stopped');
xf.reg('workout:done',    (x, db) => db.workoutStatus = 'done');
xf.reg('watch:started',   (x, db) => {
    db.watchStatus = 'started';
    if(db.lapStartTime === false) {
        db.lapStartTime = Date.now(); // if first lap
    }
});
xf.reg('watch:autoStartCharge', (charge, db) => db.autoStartCharge = charge);
xf.reg('watch:paused',  (x, db) => db.watchStatus = 'paused');
xf.reg('watch:stopped', (x, db) => db.watchStatus = 'stopped');

xf.reg('watch:elapsed', models.session.elapsed);
xf.reg('watch:lap', models.session.lap);
xf.reg('watch:event', models.session.event);

const defaultDuration = 10;

function flattenMessages(intervals) {
    const textEvents = [];

    if(!exists(intervals) || empty(intervals)) return textEvents;

    let cursor = 0;

    for(let i = 0; i < intervals.length; i++) {
        const steps = intervals[i].steps ?? [];

        for(let s = 0; s < steps.length; s++) {
            const step = steps[s];

            if(!exists(step.duration)) continue;

            const messages = step.messages ?? [];

            for(let m = 0; m < messages.length; m++) {
                const textEvent = messages[m];

                if(!exists(textEvent.offset)) continue;

                const start    = cursor + textEvent.offset;
                const duration = exists(textEvent.duration) ? textEvent.duration : defaultDuration;

                textEvents.push({
                    start,
                    end: start + duration,
                    message: textEvent.message,
                });
            }

            cursor += step.duration;
        }
    }

    return textEvents;
}


function workoutSecond(intervals, intervalIndex, stepIndex, stepDuration, stepTime) {
    if(!exists(intervals) || empty(intervals)) return 0;

    let cursor = 0;

    for(let i = 0; i < intervalIndex; i++) {
        const steps = intervals[i]?.steps ?? [];

        for(let s = 0; s < steps.length; s++) {
            if(exists(steps[s].duration)) cursor += steps[s].duration;
        }
    }

    const steps = intervals[intervalIndex]?.steps ?? [];

    for(let s = 0; s < stepIndex; s++) {
        if(exists(steps[s]) && exists(steps[s].duration)) {
            cursor += steps[s].duration;
        }
    }

    if(exists(stepDuration)) {
        cursor += stepDuration - stepTime;
    }

    return cursor;
}

function messageAt(textEvents, second) {
    let message = '';

    if(!exists(textEvents) || empty(textEvents)) return message;

    for(let i = 0; i < textEvents.length; i++) {
        const textEvent = textEvents[i];

        if(second >= textEvent.start && second < textEvent.end) {
            message = textEvent.message;
        }
    }

    return message;
}

const watch = new Watch();
const handover = new Handover();

export { watch };
