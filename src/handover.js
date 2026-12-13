import { equals, exists, xf } from './functions.js';
import { ControlMode } from './ble/enums.js';
import { leadIn, isFreeStep, leadInPhase, matchedSlope, needsCorrection,
         slopeCorrection, restoreOffset, backupOffset, } from './models/handover.js';

//
// Free steps in ERG, see models/handover.js: before a step ERG cannot hold, the trainer
// hands over to slope mode during the end of the step before. The rider's mode stays ERG;
// db.modeOverride says what the trainer is actually driven in.
//
class Handover {
    constructor() {
        this.mode       = ControlMode.erg;
        this.speed      = 0;
        this.weight     = 75;
        this.power      = 0;
        this.powerTarget = 0;
        this.step       = undefined; // the step being ridden, undefined outside a workout
        this.next       = undefined; // the step after it
        this.reset();
        this.init();
    }
    reset() {
        this.switched   = false;
        this.switchedAt = 0;      // seconds before the free step
        this.expected   = 0;      // the ERG power held before the switch
        this.slope      = 0;
        this.samples    = [];
        this.corrected  = false;
    }
    init() {
        xf.sub('db:mode',        mode  => this.onMode(mode));
        xf.sub('db:speed',       speed => { this.speed  = speed; });
        xf.sub('db:weight',      kg    => { this.weight = kg; });
        xf.sub('db:power1s',     watts => { this.power  = watts; });
        xf.sub('db:powerTarget', watts => { this.powerTarget = watts; });
        xf.sub('db:stepTime',    time  => this.onTick(time));
        // the rider set the slope during the lead-in: theirs, no correction over it
        xf.sub('ui:slope-target-inc', () => { if(this.switched) this.corrected = true; });
        xf.sub('ui:slope-target-dec', () => { if(this.switched) this.corrected = true; });
        xf.sub('handover:step',  ({step, next}) => this.onStep(step, next));
        xf.sub('watch:stopped',  () => this.end());
        xf.sub('workout:stopped', () => this.end());
        xf.sub('workout:done',   () => this.end());
    }
    isErg() { return equals(this.mode, ControlMode.erg); }
    // a new step: a free one rides in slope, a power step takes ERG back
    onStep(step, next) {
        this.step = step;
        this.next = next;
        if(!this.isErg()) return this.release();
        if(isFreeStep(step)) {
            // no lead-in (first step, a skip, a short step before): switch at once
            if(!this.switched) this.switchToSlope(this.power, 0);
            return this.cue('free', 0);
        }
        this.release();
        this.reset();
    }
    onTick(seconds) {
        if(!exists(this.step) || !this.isErg() || isFreeStep(this.step)) return;
        if(!isFreeStep(this.next)) return this.cue('none', 0);

        const phase = leadInPhase(seconds);
        if(equals(phase, 'none')) return this.cue('none', 0);
        if(equals(phase, 'steady')) {
            if(!this.switched) {
                // ERG held this power until now: keep it on the road at the current speed
                this.switchToSlope(this.powerTarget || this.power, seconds);
            } else {
                this.samples.push(this.power);
                this.check(seconds);
            }
        }
        this.cue(phase, seconds);
    }
    // one correction at −4 s, from the seconds the rider rode steady on the slope
    check(seconds) {
        if(this.corrected || seconds !== leadIn.check) return;
        this.corrected = true;
        if(this.switchedAt - seconds < 3 || this.samples.length < 2) return;
        const steady   = this.samples.slice(-3);
        const measured = steady.reduce((a, b) => a + b, 0) / steady.length;
        if(!needsCorrection(measured, this.expected)) return;
        const delta = slopeCorrection({measured, expected: this.expected,
                                       speed: this.speed, weight: this.weight});
        if(!exists(delta)) return;
        this.slope = this.slope + delta;
        xf.dispatch('ui:slope-target-set', this.slope);
        // remembered, so the next handover on this trainer is right at the switch
        backupOffset(restoreOffset() + delta);
    }
    switchToSlope(power, seconds) {
        this.switched   = true;
        this.switchedAt = seconds;
        this.expected   = power;
        this.samples    = [];
        this.corrected  = false;
        // no speed or power: a flat road, the rider shifts
        this.slope = matchedSlope({power, speed: this.speed, weight: this.weight,
                                   offset: restoreOffset()}) ?? 0;
        xf.dispatch('handover:mode', ControlMode.sim);
        xf.dispatch('ui:slope-target-set', this.slope);
    }
    release() {
        if(!this.switched) return;
        this.reset();
        xf.dispatch('handover:mode', null);
    }
    end() {
        this.step = undefined;
        this.next = undefined;
        this.release();
        this.reset();
        this.cue('none', 0);
    }
    onMode(mode) {
        const changed = !equals(mode, this.mode);
        this.mode = mode;
        if(!changed || !exists(this.step)) return;
        // the rider chose a mode: their choice, then the rule again for ERG
        this.release();
        this.reset();
        if(this.isErg() && isFreeStep(this.step)) {
            this.switchToSlope(this.power, 0);
            this.cue('free', 0);
        } else {
            this.cue('none', 0);
        }
    }
    cue(phase, seconds) {
        xf.dispatch('handover:cue', {phase, seconds});
    }
}

export { Handover };
