import { equals, exists, xf } from './functions.js';
import { ControlMode } from './ble/enums.js';
import { leadIn, isFreeStep, leadInPhase, matchedSlope, clampSlope, needsCorrection,
         slopeCorrection, development, gearSlope, settledPower, restoreOffset, backupOffset,
       } from './models/handover.js';

//
// Free steps in ERG, see models/handover.js: before a step ERG cannot hold, the trainer
// hands over to slope mode during the end of the step before. The rider's mode stays ERG;
// db.modeOverride says what the trainer is actually driven in.
//
class Handover {
    constructor() {
        this.mode       = ControlMode.erg;
        this.speed      = 0;
        this.trainerId  = undefined;
        this.weight     = 75;
        this.power      = 0;
        this.cadence    = 0;
        this.step       = undefined; // the step being ridden, undefined outside a workout
        this.next       = undefined; // the step after it
        this.reset();
        this.init();
    }
    reset() {
        this.switched   = false;
        this.switchedAt = 0;      // seconds before the free step
        this.expected   = 0;      // the ERG power held before the switch
        this.ergCadence = 0;      // the cadence it was held at
        this.switchedTrainer = undefined;
        this.slope      = 0;
        this.samples    = [];
        this.corrected  = false;
        this.matchedTrainer = undefined;
    }
    init() {
        xf.sub('db:mode',        mode  => this.onMode(mode));
        xf.sub('ble:controllable:speed', speed => { this.speed = speed; });
        xf.sub('ble:controllable:connected', id => { this.trainerId = id; });
        xf.sub('ble:controllable:disconnected', () => {
            this.speed = 0;
            this.trainerId = undefined;
            if(this.switched) this.corrected = true;
        });
        xf.sub('db:weight',      kg    => { this.weight = kg; });
        xf.sub('db:power1s',     watts => { this.power  = watts; });
        xf.sub('db:cadence',     rpm   => { this.cadence = rpm; });
        xf.sub('handover:tick',   time  => this.onTick(time));
        // the rider set the slope during the lead-in: theirs, no correction over it
        xf.sub('ui:slope-target-inc', () => { if(this.switched) this.corrected = true; });
        xf.sub('ui:slope-target-dec', () => { if(this.switched) this.corrected = true; });
        xf.sub('handover:step',  ({step, next, seconds, restoredSlope}) => this.onStep(step, next, seconds, restoredSlope));
        xf.sub('watch:stopped',  () => this.end());
        xf.sub('workout:stopped', () => this.end());
        xf.sub('workout:done',   () => this.end());
    }
    isErg() { return equals(this.mode, ControlMode.erg); }
    // a new step: a free one rides in slope, a power step takes ERG back
    onStep(step, next, seconds = step?.duration, restoredSlope) {
        const previous = this.step;
        this.step = step;
        this.next = next;
        if(!this.isErg()) return this.release();
        if(isFreeStep(step)) {
            const grade = step.slope ?? restoredSlope;
            // Explicit course grades and the first free step need no power matching.
            if(!this.switched) this.switchToSlope(this.power, 0, grade ?? (previous ? undefined : 0));
            else if(exists(grade)) xf.dispatch('ui:slope-target-set', grade);
            return this.cue('free', 0);
        }
        this.release();
        this.reset();
        this.onTick(seconds);
    }
    onTick(seconds) {
        if(!exists(this.step) || !this.isErg() || isFreeStep(this.step)) return;
        if(!isFreeStep(this.next) || exists(this.next.slope)) return this.cue('none', 0);

        const phase = leadInPhase(seconds);
        if(equals(phase, 'none')) return this.cue('none', 0);
        if(equals(phase, 'steady')) {
            if(!this.switched) {
                // ERG held this power until now: keep it on the road at the current speed
                this.switchToSlope(this.power, seconds);
            } else {
                this.samples.push({power: this.power, cadence: this.cadence});
                this.check(seconds);
            }
        }
        this.cue(phase, seconds);
    }
    // corrections at −4 and −1 s, from the seconds the rider rode on the current slope
    check(seconds) {
        if(this.corrected || !leadIn.checks.includes(seconds)) return;
        if(seconds === leadIn.checks.at(-1)) this.corrected = true;
        if(this.switchedAt !== leadIn.steady || this.samples.length < 2 ||
           this.switchedTrainer !== this.trainerId) {
            this.corrected = true;
            return;
        }
        const steady   = this.samples.slice(-3);
        const measured = settledPower(steady.map(s => s.power));
        const cadence  = steady.reduce((a, s) => a + (s.cadence ?? 0), 0) / steady.length;
        if(!needsCorrection(measured, this.expected)) return;
        const corrected = this.gearCorrection(measured, cadence) ?? this.speedCorrection(measured);
        if(!exists(corrected) || corrected === this.slope) return;
        // Remember only the adjustment to a matched slope, for the next handover on this trainer.
        if(this.matchedTrainer === this.trainerId) {
            backupOffset(this.trainerId, restoreOffset(this.trainerId) + corrected - this.slope);
        }
        this.slope   = corrected;
        this.samples = [];
        xf.dispatch('ui:slope-target-set', this.slope);
    }
    // The gear the rider rode the slope in, from power and cadence, then the slope at which
    // the ERG power holds at the ERG cadence in it. The trainer's speed is no help here:
    // many trainers report a speed made from power, whatever the gear.
    gearCorrection(power, cadence) {
        const metres = development({power, cadence, grade: this.slope, weight: this.weight});
        if(!exists(metres)) return null;
        const grade = gearSlope({power: this.expected, weight: this.weight, development: metres,
                                 cadence: this.ergCadence > 0 ? this.ergCadence : cadence});
        return exists(grade) ? clampSlope(grade) : null;
    }
    // without cadence: the slope change at the trainer's speed
    speedCorrection(measured) {
        if(!this.matchedTrainer) return null;
        const delta = slopeCorrection({measured, expected: this.expected,
                                       speed: this.speed, weight: this.weight});
        return exists(delta) ? clampSlope(this.slope + delta) : null;
    }
    switchToSlope(power, seconds, grade) {
        this.switched   = true;
        this.switchedAt = seconds;
        this.expected   = power;
        this.ergCadence = this.cadence;
        this.switchedTrainer = this.trainerId;
        this.samples    = [];
        this.corrected  = false;
        // no speed or power: a flat road, the rider shifts
        const matched = grade ?? matchedSlope({power, speed: this.speed, weight: this.weight,
                                              offset: restoreOffset(this.trainerId)});
        this.matchedTrainer = exists(matched) ? this.trainerId : undefined;
        this.slope = matched ?? 0;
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
            this.switchToSlope(this.power, 0, this.step.slope);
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
