import { xf, exists, equals } from '../functions.js';

//
// Power Window
//
// Picks how many seconds of power the main power card averages over,
// and computes that rolling average.
//
// During a workout:
//   1. the step's `poweravg`, if set (seconds, 0 or 1 = instant power;
//      no workout format sets it yet),
//   2. else 3 s when the interval is shorter than 30 s,
//   3. else 10 s.
//
// Outside a workout: 10 s.
//

const defaultWindow = 10;
const shortWindow   = 3;
const shortInterval = 30; // seconds
const maxWindow     = 60; // seconds of samples kept

function toWindow(value) {
    const x = Math.round(Number(value));
    if(!Number.isFinite(x) || x <= 1) return 0;
    return Math.min(x, maxWindow);
}

function isWindow(value) {
    return exists(value) && Number.isFinite(Number(value));
}

function stepWindow(interval = {}, step = {}) {
    const spec = step?.poweravg ?? interval?.poweravg;
    if(isWindow(spec)) return toWindow(spec);

    const duration = interval?.duration ?? step?.duration;
    if(Number.isFinite(duration) && duration < shortInterval) return shortWindow;

    return defaultWindow;
}

function windowLabel(window) {
    if(equals(window, 0)) return 'instant';
    return `${window} s`;
}

// Rolling average over the last n one-second samples.
class RollingPower {
    constructor(size = maxWindow) {
        this.size    = size;
        this.samples = [];
    }
    push(power) {
        if(!Number.isFinite(power)) return;
        this.samples.push(power);
        if(this.samples.length > this.size) this.samples.shift();
    }
    avg(n) {
        if(this.samples.length === 0) return 0;
        const xs = this.samples.slice(-Math.max(n, 1));
        return xs.reduce((acc, x) => acc + x, 0) / xs.length;
    }
    reset() {
        this.samples = [];
    }
}

class PowerWindow {
    constructor() {
        this.rolling       = new RollingPower();
        this.intervals     = [];
        this.intervalIndex = 0;
        this.stepIndex     = 0;
        this.running       = false;
        this.window        = defaultWindow;
        this.subs();
    }
    subs() {
        xf.sub('db:workout', (workout) => {
            this.intervals = workout?.intervals ?? [];
            this.update();
        });
        xf.sub('db:workoutStatus', (status) => {
            this.running = equals(status, 'started');
            this.update();
        });
        xf.sub('db:intervalIndex', (index) => {
            this.intervalIndex = index;
            this.update();
        });
        xf.sub('db:stepIndex', (index) => {
            this.stepIndex = index;
            this.update();
        });
        xf.sub('db:power1s', this.onPower1s.bind(this));
        xf.sub('db:power', this.onPower.bind(this));
    }
    planned() {
        if(!this.running) return defaultWindow;

        const interval = this.intervals[this.intervalIndex];
        if(!exists(interval)) return defaultWindow;

        const step = interval.steps?.[this.stepIndex];
        return stepWindow(interval, step);
    }
    update() {
        const window = this.planned();
        if(equals(window, this.window)) return;
        this.window = window;
        xf.dispatch('powerWindow', window);
        this.dispatchValue();
    }
    onPower1s(power) {
        this.rolling.push(power);
        if(this.window > 0) this.dispatchValue();
    }
    onPower(power) {
        this.lastPower = power;
        if(equals(this.window, 0)) this.dispatchValue();
    }
    dispatchValue() {
        // nothing to show until the first power reading
        if(!exists(this.lastPower) && this.rolling.samples.length === 0) return;

        const value = equals(this.window, 0) ?
              (this.lastPower ?? 0) :
              this.rolling.avg(this.window);
        xf.dispatch('powerDisplay', value);
    }
}

export {
    defaultWindow,
    toWindow,
    stepWindow,
    windowLabel,
    RollingPower,
    PowerWindow,
};
