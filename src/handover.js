import { equals, exists, xf } from './functions.js';
import { ControlMode } from './ble/enums.js';
import { leadIn, isFreeStep, leadInPhase, matchedSlope, clampSlope, needsCorrection,
         slopeCorrection, massCorrection, development, gearSlope, settledPower, wheelSpeed, learnedGear,
         restoreGear, backupGear, sentRoad, road, flywheel, ergStretch, speedFollowsFlywheel,
         restoreFlywheel, backupFlywheel,
       } from './models/handover.js';
import { steadyStretch, addSample, solveMass, forgetStoredMass } from './models/trainer-mass.js';

//
// Free steps in ERG, see models/handover.js: before a step ERG cannot hold, the trainer
// hands over to slope mode during the end of the step before. The rider's mode stays ERG;
// db.modeOverride says what the trainer is actually driven in.
//
class Handover {
    constructor() {
        this.mode       = ControlMode.erg;
        this.speed      = 0;         // what the trainer reports: in ERG often made from power
        this.speedReal  = false;     // the trainer says its speed is the flywheel's (FE-C)
        this.flywheel   = false;     // learned: its speed in ERG follows the gear (FTMS)
        this.ergSeconds = [];        // the last seconds in ERG, and the steady stretches of them
        this.ergStretches = [];
        this.wheel      = 0;         // a wheel speed sensor, when it is the speed source
        this.trainerId  = undefined;
        this.protocol   = undefined; // 'ftms', 'fec' or 'wcps': only FTMS cannot be told the mass
        this.weight     = 75;
        this.power      = 0;
        this.cadence    = 0;
        this.cadences   = [];        // the last seconds, for the cadence at the switch
        this.slopeNow   = 0;         // the slope the trainer is sent
        this.ridden     = [];        // the seconds on that slope, for the gear
        this.gear       = null;      // metres per crank turn, learned on a slope
        this.massFit    = null;      // the mass an FTMS trainer rides, learned on a slope in this ride (trainer-mass.js)
        this.mass       = null;      // kg from it, once there are enough steady seconds
        this.massAdded  = 0;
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
        this.fromSpeed  = false;  // the switch used the trainer's own speed
        this.correction = null;   // after a switch with a wheel speed: 'gear' when it was guessed
                                  // from the gear saved, 'mass' when the trainer's is not known yet
        this.ergSpeed   = 0;      // that wheel speed (m/s)
        this.switchAt   = leadIn.steady; // the second the switch was due, and its checks
        this.checks     = leadIn.checks;
        this.measuredMass = null; // the mass a correction measured on the slope
    }
    init() {
        xf.sub('db:mode',        mode  => this.onMode(mode));
        xf.sub('ble:controllable:speed', speed => { this.speed = speed; });
        xf.sub('ble:controllable:speedReal', real => { this.speedReal = real; });
        xf.sub('ble:controllable:protocol', protocol => { this.protocol = protocol; });
        xf.sub('ble:controllable:connected', id => {
            if(id !== this.trainerId) {
                this.gear    = restoreGear(id);
                this.flywheel = restoreFlywheel(id);
                this.ergStretches = [];
                xf.dispatch('handover:flywheel', this.flywheel);
            }
            this.trainerId = id;
            forgetStoredMass(id);
            this.forgetMass();
        });
        xf.sub('ble:controllable:disconnected', () => {
            this.protocol = undefined;
            this.speed = 0;
            this.speedReal = false;
            this.flywheel = false;
            this.trainerId = undefined;
            if(this.switched) this.corrected = true;
        });
        xf.sub('db:speed',       speed => { this.wheelSensor = speed; });
        xf.sub('db:sources',     sources => { this.hasWheel = equals(sources?.virtualState, 'speed'); });
        xf.sub('db:weight',      kg    => { this.weight = kg; this.dispatchMass(); });
        xf.sub('db:power1s',     watts => { this.power  = watts; });
        xf.sub('db:cadence',     rpm   => { this.cadence = rpm; });
        xf.sub('db:slopeTarget', slope => this.onSlope(slope));
        xf.sub('watch:elapsed',  ()    => this.onSecond());
        xf.sub('handover:tick',   time  => this.onTick(time));
        // the rider set the slope during the lead-in: theirs, no correction over it
        xf.sub('ui:slope-target-inc', () => { if(this.switched) this.corrected = true; });
        xf.sub('ui:slope-target-dec', () => { if(this.switched) this.corrected = true; });
        xf.sub('handover:step',  ({step, next, seconds, restoredSlope}) => this.onStep(step, next, seconds, restoredSlope));
        // a new ride: the trainer's setting may have changed in its own app since the last one
        xf.sub('workout:started', () => this.forgetMass());
        xf.sub('watch:stopped',  () => this.end());
        xf.sub('workout:stopped', () => this.end());
        xf.sub('workout:done',   () => this.end());
    }
    isErg() { return equals(this.mode, ControlMode.erg); }
    // FE-C and Wahoo's protocol ride the mass they are told; FTMS its own, known once learned
    tellsMass() { return !equals(this.protocol, 'ftms'); }
    forgetMass() {
        this.massFit   = null;
        this.mass      = null;
        this.massAdded = 0;
        this.dispatchMass();
    }
    massKnown() { return this.tellsMass() || exists(this.mass); }
    // the road this trainer rides: the one it is sent, with the mass it rides
    trainerRoad() { return this.tellsMass() || !exists(this.mass) ? sentRoad : {...sentRoad, mass: this.mass}; }
    massNow() { return this.trainerRoad().mass ?? this.weight + road.equipment; }
    dispatchMass() {
        xf.dispatch('handover:mass', {mass: this.massNow(), known: this.massKnown(), protocol: this.protocol});
    }
    // the speed on a slope: a wheel sensor, else the trainer's (on a slope it follows the
    // trainer's own road, flywheel or made from power)
    slopeSpeed() { return this.hasWheel && this.wheelSensor > 1 ? this.wheelSensor : this.speed; }
    // the trainer rides a slope: the rider chose slope mode, or a free step took it over
    onSlopeRoad() { return this.switched || equals(this.mode, ControlMode.sim); }
    onSlope(slope) {
        if(slope === this.slopeNow) return;
        this.slopeNow = slope;
        this.ridden   = [];
    }
    // every second of the ride: the cadence for the switch, and on a slope the rider's gear
    // and the trainer's road
    onSecond() {
        this.cadences = [...this.cadences, this.cadence].slice(-3);
        if(!this.onSlopeRoad()) {
            this.ridden = [];
            this.learnFlywheel();
            return;
        }
        this.ergSeconds = [];
        const second = {power: this.power, cadence: this.cadence, slope: this.slopeNow, speed: this.slopeSpeed()};
        this.ridden = [...this.ridden, second].slice(-12);
        this.learnMass();
        const gear = learnedGear(this.ridden, this.weight, this.trainerRoad());
        if(!exists(gear)) return;
        this.gear = gear;
        backupGear(this.trainerId, gear);
    }
    // ERG at the same power in different gears: does the trainer's speed follow the gear?
    learnFlywheel() {
        if(!this.isErg() || this.flywheel) return;
        this.ergSeconds = [...this.ergSeconds, {power: this.power, speed: this.speed}].slice(-flywheel.window);
        const stretch = ergStretch(this.ergSeconds);
        if(!exists(stretch)) return;
        this.ergSeconds = [];
        this.ergStretches = [...this.ergStretches, stretch].slice(-flywheel.keep);
        if(!speedFollowsFlywheel(this.ergStretches)) return;
        this.flywheel = true;
        backupFlywheel(this.trainerId);
        xf.dispatch('handover:flywheel', true);
    }
    // FTMS: a steady stretch once the trainer settled on the slope, one more second of its mass
    learnMass() {
        if(this.tellsMass()) return;
        const stretch = steadyStretch(this.ridden.slice(leadIn.settle - 1));
        if(!exists(stretch)) return;
        this.massFit = addSample(this.massFit, {...stretch, crr: road.crr, wind: road.wind});
        const known  = exists(this.mass);
        this.mass    = solveMass(this.massFit);
        this.massAdded += 1;
        if(this.massAdded % 10 === 0 || (exists(this.mass) && !known)) this.dispatchMass();
    }
    // a new step: a free one rides in slope, a power step takes ERG back
    onStep(step, next, seconds = step?.duration, restoredSlope) {
        const previous = this.step;
        this.step = step;
        this.next = next;
        if(!this.isErg()) return this.release();
        if(isFreeStep(step)) {
            const grade = step.slope ?? restoredSlope;
            // Explicit course grades need no power matching; a free first step has no power yet.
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
        if(!this.switched) {
            // ERG held this power until now: the same resistance on the road at the wheel speed.
            // A trainer whose mass is not known yet switches at the cue, to measure it in time.
            const switchAt = this.massKnown() ? leadIn.steady : leadIn.unknown.switch;
            if(seconds <= switchAt) this.switchToSlope(this.power, seconds, undefined, switchAt);
        } else {
            this.samples.push({power: this.power, cadence: this.cadence, speed: this.sampleSpeed()});
            this.check(seconds);
        }
        this.cue(phase, seconds);
    }
    // corrections from the seconds on the current slope: without a wheel speed, with one guessed
    // from the gear saved, or while the trainer's mass is not known yet
    check(seconds) {
        if(this.corrected || !this.checks.includes(seconds)) return;
        if(seconds === this.checks.at(-1)) this.corrected = true;
        if(this.switchedAt !== this.switchAt || this.switchedTrainer !== this.trainerId) {
            this.corrected = true;
            return;
        }
        const byMass = equals(this.correction, 'mass');
        // the mass from a trainer still easing into the slope would be wrong: settled seconds only
        if(this.samples.length < (byMass ? leadIn.settle : 2)) return;
        const steady   = this.samples.slice(-3);
        const measured = settledPower(steady.map(s => s.power));
        const cadence  = steady.reduce((a, s) => a + (s.cadence ?? 0), 0) / steady.length;
        if(!needsCorrection(measured, this.expected, byMass ? leadIn.unknown.threshold : undefined)) return;
        const speed = this.samplesSpeed(steady);
        const corrected = byMass ?
            this.massCorrection(measured, speed) :
            this.gearCorrection(measured, cadence) ?? this.speedCorrection(measured);
        if(!exists(corrected) || corrected === this.slope) return;
        this.slope   = corrected;
        this.samples = [];
        xf.dispatch('ui:slope-target-set', this.slope);
        xf.dispatch('handover:switch', {slope: this.slope, source: 'correction', speed,
                                        power: measured, cadence, mass: this.measuredMass ?? this.massNow()});
    }
    // The gear the rider rode the slope in, from power and cadence, then the slope at which
    // the ERG power holds at the ERG cadence in it.
    gearCorrection(power, cadence) {
        const trainer = this.trainerRoad();
        const metres = development({power, cadence, grade: this.slope, weight: this.weight, trainer});
        if(!exists(metres)) return null;
        const grade = gearSlope({power: this.expected, weight: this.weight, development: metres,
                                 cadence: this.ergCadence > 0 ? this.ergCadence : cadence, trainer});
        return exists(grade) ? clampSlope(grade) : null;
    }
    // the wheel speed of this second on the slope: the switch's own source, the trainer's speed
    // when the switch used it
    sampleSpeed() {
        if(this.fromSpeed) return this.speed > 1 ? this.speed : undefined;
        return this.wheelSpeed(this.cadence)?.speed;
    }
    // [{speed}] -> m/s | null, the mean wheel speed of the seconds, when every one has it
    samplesSpeed(samples) {
        if(!samples.every(s => s.speed > 1)) return null;
        return samples.reduce((a, s) => a + s.speed, 0) / samples.length;
    }
    // the trainer's mass from the power on the slope at the wheel speed, then the slope that holds
    // the ERG power at the ERG wheel speed on it; on a slope too flat to tell the mass, the slope
    // change at the wheel speed
    massCorrection(measured, speed) {
        const x = massCorrection({measured, speed, grade: this.slope, expected: this.expected,
                                  ergSpeed: this.ergSpeed});
        if(exists(x)) {
            this.measuredMass = x.mass;
            return x.slope;
        }
        const delta = slopeCorrection({measured, expected: this.expected, speed,
                                       weight: this.weight, trainer: this.trainerRoad()});
        return exists(delta) ? clampSlope(this.slope + delta) : null;
    }
    // without cadence: the slope change at the trainer's speed
    speedCorrection(measured) {
        if(!this.fromSpeed) return null;
        const delta = slopeCorrection({measured, expected: this.expected, speed: this.speed,
                                       weight: this.weight, trainer: this.trainerRoad()});
        return exists(delta) ? clampSlope(this.slope + delta) : null;
    }
    // the wheel speed (m/s) and where it came from: a wheel sensor, the trainer's flywheel when
    // it says its speed is real, else cadence × the learned gear
    wheelSpeed(cadence) {
        if(this.hasWheel && this.wheelSensor > 1) return {speed: this.wheelSensor, source: 'wheel-sensor'};
        if((this.speedReal || this.flywheel) && this.speed > 1) return {speed: this.speed, source: 'trainer-flywheel'};
        const speed = wheelSpeed({gear: this.gear, cadence});
        return exists(speed) ? {speed, source: 'gear'} : null;
    }
    ergCadenceNow() {
        const recent = this.cadences.filter(c => c > 0);
        if(recent.length === 0) return this.cadence;
        return recent.reduce((a, c) => a + c, 0) / recent.length;
    }
    switchToSlope(power, seconds, grade, switchAt = leadIn.steady) {
        this.switched   = true;
        this.switchedAt = seconds;
        this.switchAt   = switchAt;
        this.checks     = equals(switchAt, leadIn.steady) ? leadIn.checks : leadIn.unknown.checks;
        this.measuredMass = null;
        this.expected   = power;
        this.ergCadence = this.ergCadenceNow();
        this.switchedTrainer = this.trainerId;
        this.samples    = [];
        this.corrected  = false;
        this.fromSpeed  = false;
        this.correction = null;
        const trainer = this.trainerRoad();
        let matched = grade;
        let source  = exists(grade) ? 'given' : 'flat';
        let speed   = null;
        if(!exists(matched)) {
            const wheel = this.wheelSpeed(this.ergCadence);
            if(exists(wheel)) {
                // the resistance stays: straight to it on the trainer's road. A measured speed and
                // the mass known: nothing to correct. A gear saved may not be the one ridden now:
                // the power and cadence on the slope show the gear. The mass not known: the power
                // on the slope shows it.
                matched = matchedSlope({power, speed: wheel.speed, weight: this.weight, trainer});
                if(exists(matched)) {
                    ({speed, source} = wheel);
                    this.correction = equals(source, 'gear') ? 'gear' : this.massKnown() ? null : 'mass';
                    this.corrected  = !exists(this.correction);
                    this.ergSpeed   = wheel.speed;
                }
            }
        }
        // no gear yet: the trainer's own speed, corrected from power and cadence, or while the
        // trainer's mass is not known yet, from the mass the power on the slope shows;
        // no speed or power either: a flat road, the rider shifts
        if(!exists(matched)) {
            matched = matchedSlope({power, speed: this.speed, weight: this.weight, trainer});
            this.fromSpeed = exists(matched);
            if(this.fromSpeed) {
                speed = this.speed;
                source = 'trainer-speed';
                this.correction = this.massKnown() ? null : 'mass';
                this.ergSpeed   = this.speed;
            }
        }
        this.slope = matched ?? 0;
        xf.dispatch('handover:switch', {slope: this.slope, source, speed, power,
                                        cadence: this.ergCadence, mass: this.massNow()});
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
        this.cadences = [];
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
