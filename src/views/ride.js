import { xf, exists, equals } from '../functions.js';
import { UIView, clock, icon } from './ui.js';
import {
    toleranceWatts, rangeStatus, gaugePosition, hasRange,
} from '../models/range.js';
import {
    workoutDuration, workoutPosition, profileBlocks, smooth, stepLabel, intervalTarget,
} from '../models/profile.js';
import { availableFields } from '../models/fields.js';
import {
    secondaryStatus, secondaryPosition, worseTarget, statusText, secondaryCue,
    rangeLabel, secondaryKind, secondaryLabel, kinds,
} from '../models/targets.js';
import { rideLayout, stripQuery } from '../models/layout.js';
import { trainerLocked } from '../models/sensors.js';
import { windowLabel } from '../models/power-window.js';
import { handoverText } from '../models/handover.js';

//
// The ride screen keeps the same section order in one, two, or four columns.
// Free rides hide the workout-only content.
//

xf.sub('db:rideKind', (kind) => { document.body.dataset.rideKind = kind; syncTrainerLock(); });

// a free ride without a smart trainer: the mode menu in the ride bar and the
// stepper are disabled (and E/R/S and the arrows ignored) until a trainer connects.
// body[data-trainer-locked] is what keyboard.js reads; <mode-menu> and the stepper check it themselves.
let sensorStatus = {};
function syncTrainerLock() {
    const locked = trainerLocked(sensorStatus, document.body.dataset.rideKind);
    document.body.toggleAttribute('data-trainer-locked', locked);
}
xf.sub('db:sensors', (status) => { sensorStatus = status ?? {}; syncTrainerLock(); });
// started | paused | stopped, for parts of the page that change during a ride
xf.sub('db:watchStatus', (status) => { document.body.dataset.watch = status; showControls(); });

// Controls over the pacing box stay open while stopped, paused, or keyboard-focused.
// While riding, input reveals them briefly. Hidden controls are inert.
const controlsHideAfter = 3000;
let controlsTimer = 0;
function setControls(open) {
    const $controls = document.querySelector('.rp-controls');
    if(!$controls) return;
    $controls.toggleAttribute('data-open', open);
    $controls.inert = !open;
}
function hideControls() {
    const $controls = document.querySelector('.rp-controls');
    if(exists($controls?.querySelector(':focus-visible'))) {
        controlsTimer = setTimeout(hideControls, controlsHideAfter);
        return;
    }
    setControls(false);
}
function showControls() {
    setControls(true);
    clearTimeout(controlsTimer);
    if(equals(document.body.dataset.watch, 'started')) {
        controlsTimer = setTimeout(hideControls, controlsHideAfter);
    }
}
for(const type of ['pointermove', 'pointerdown', 'keydown']) {
    document.addEventListener(type, () => {
        if(equals(document.body.dataset.screen, 'ride')) showControls();
    }, {passive: true});
}

// adds the 'last 5 seconds of the interval' check to UIView
class RideView extends UIView {
    isFinalSeconds() {
        // lapTime counts down only while a workout runs; after it ends (or in a
        // free ride) it counts up from 0, so 1-5 s there is not a final countdown
        const { lapTime, watchStatus, workoutStatus } = this.data;
        return equals(watchStatus, 'started') && equals(workoutStatus, 'started') &&
               lapTime > 0 && lapTime <= 5;
    }
}



//
// <interval-block>
// label (from the workout file), elapsed / duration, countdown and progress
//
class IntervalBlock extends RideView {
    props() {
        return ['workout', 'intervalIndex', 'stepIndex', 'lapTime', 'watchStatus', 'workoutStatus', 'ftp'];
    }
    config() {
        this.$label     = this.querySelector('.rp-interval--label');
        this.$elapsed   = this.querySelector('.rp-interval--elapsed');
        this.$countdown = this.querySelector('.rp-interval--countdown');
        this.$progress  = this.querySelector('.rp-interval--progress-bar');
    }
    render() {
        const { workout, intervalIndex = 0, stepIndex = 0, lapTime = 0, watchStatus, ftp = 0 } = this.data;
        const interval  = workout?.intervals?.[intervalIndex];
        const step      = interval?.steps?.[stepIndex];
        const isRunning = !equals(watchStatus ?? 'stopped', 'stopped');
        const duration  = interval?.duration ?? 0;
        const remaining = isRunning ? lapTime : duration;
        const elapsed   = Math.min(duration, Math.max(0, duration - remaining));

        this.$label.textContent     = stepLabel(step, ftp) || stepLabel(interval?.steps?.[0], ftp);
        this.$elapsed.textContent   = duration > 0 ? `${clock(elapsed)} / ${clock(duration)}` : '';
        this.$countdown.textContent = clock(remaining);
        this.$progress.style.width  = duration > 0 ? `${100 * elapsed / duration}%` : '0%';
        this.classList.toggle('final', this.isFinalSeconds());
    }
}

customElements.define('interval-block', IntervalBlock);



//
// <pacing-box>
// status line, big power and the range gauge. The power is averaged over the
// step's window (see models/power-window.js), shown next to the unit.
// A step with a secondary target (heart rate or cadence) gets a slim gauge in the slot
// under the power gauge, in place of the legend; heart rate wins the slot over cadence. The border, tint and status line follow the
// worse of the two targets (power on a tie); each number keeps its own colour.
//
class PacingBox extends RideView {
    props() {
        return ['powerDisplay', 'powerWindow', 'powerLap', 'powerTargetRange', 'powerTolerance', 'ftp', 'watchStatus',
                'cadence', 'cadenceLap', 'cadenceTargetRange',
                'heartRate', 'heartRateLap', 'heartRateTargetRange', 'targetMeasurements', 'handover'];
    }
    config() {
        this.$status  = this.querySelector('.rp-pacing--status');
        this.$power   = this.querySelector('.rp-pacing--power');
        this.$unit    = this.querySelector('.rp-pacing--unit');
        this.$low     = this.querySelector('.rp-gauge--low');
        this.$high    = this.querySelector('.rp-gauge--high');
        this.$needle  = this.querySelector('.rp-gauge--needle');
        this.$avg     = this.querySelector('.rp-gauge--avg');
        this.$second  = this.querySelector('.rp-second');
        if(this.$second) {
            this.$secondNumber = this.$second.querySelector('.rp-second--number');
            this.$secondCue    = this.$second.querySelector('.rp-second--cue');
            this.$secondNeedle = this.$second.querySelector('.rp-second--needle');
            this.$secondAvg    = this.$second.querySelector('.rp-second--avg');
            this.$secondRange  = this.$second.querySelector('.rp-second--range');
            this.$secondUnit   = this.$second.querySelector('.rp-second--unit');
        }
    }
    render() {
        const { powerDisplay = 0, powerWindow = 10, powerTargetRange, watchStatus } = this.data;
        const power = Math.round(powerDisplay);
        const label = windowLabel(powerWindow);

        this.$power.textContent = power;
        // instant power arrives several times a second, the averages once a
        // second: the markers glide over the time until the next value
        this.classList.toggle('instant', equals(powerWindow, 0));
        if(this.$unit) this.$unit.textContent = `W · ${label}`;

        // neutral until the ride starts, and again after stop
        const running = !equals(watchStatus ?? 'stopped', 'stopped');
        const powerStatus  = running && hasRange(powerTargetRange) ?
                             this.renderPower() : {zone: 'none', side: 'none'};
        const kind         = running ? this.secondKind() : '';
        const hasSecond    = kind !== '';
        const secondStatus = hasSecond ? this.renderSecond(kind) : {zone: 'none', side: 'none'};

        this.toggleAttribute('data-second', hasSecond);
        // a free step has no range: no "In range" in the legend
        this.toggleAttribute('data-free', running && !hasRange(powerTargetRange));
        this.dataset.powerZone = powerStatus.zone;

        // power leads every step for now, heart rate or cadence is the secondary target
        const worse   = worseTarget(powerStatus, secondStatus);
        const status  = equals(worse, 'secondary') ? secondStatus : powerStatus;
        const measure = equals(worse, 'secondary') ? kind : 'power';

        this.dataset.zone = status.zone;
        // free steps in ERG: the lead-in cue takes the status line
        const cue = running ? handoverText(this.data.handover?.phase, this.data.handover?.seconds) : '';
        this.toggleAttribute('data-handover', cue !== '');
        this.$status.textContent = cue || statusText(status, measure);
    }
    renderPower() {
        const { powerDisplay = 0, powerLap = 0, powerTargetRange, powerTolerance = 7, ftp = 0 } = this.data;
        const tolerance = toleranceWatts(powerTolerance, ftp);
        const status    = rangeStatus(Math.round(powerDisplay), powerTargetRange, tolerance);

        this.$low.textContent    = powerTargetRange.low;
        this.$high.textContent   = powerTargetRange.high;
        // the numbers are whole watts, the markers use the exact values so they
        // move smoothly instead of stepping a watt at a time
        this.$needle.style.left  = `${gaugePosition(powerDisplay, powerTargetRange, tolerance)}%`;

        if(powerLap > 0) {
            const lap = Math.round(powerLap);
            this.$avg.style.display = '';
            this.$avg.style.left    = `${gaugePosition(powerLap, powerTargetRange, tolerance)}%`;
            this.$avg.dataset.zone  = rangeStatus(lap, powerTargetRange, tolerance).zone;
        } else {
            this.$avg.style.display = 'none';
        }
        return status;
    }
    // the kind of the secondary row: heart rate before cadence, '' for none
    secondKind() {
        return secondaryKind({heartRate: this.data.heartRateTargetRange, cadence: this.data.cadenceTargetRange});
    }
    // the secondary row: value, ↑ / ↓ cue, gauge with needle and interval average, range.
    // Without a live reading the range stays visible and contributes no status.
    renderSecond(kind = 'cadence') {
        const none = {zone: 'none', side: 'none'};
        if(!this.$second) return none;
        const { targetMeasurements } = this.data;
        const live  = this.data[kind];
        const lap   = this.data[`${kind}Lap`] ?? 0;
        const range = this.data[`${kind}TargetRange`];

        this.$second.dataset.kind = kind;
        if(this.$secondUnit) this.$secondUnit.textContent = kinds[kind]?.unit ?? '';
        this.$secondRange.textContent = rangeLabel(range);
        const value  = targetMeasurements?.[kind] && Number.isFinite(live) ? Math.round(live) : undefined;
        const status = secondaryStatus(value, range, kind);

        if(status.zone === 'none') {
            this.$second.dataset.zone       = 'none';
            this.$secondNumber.textContent  = '--';
            this.$secondCue.textContent     = '';
            this.$secondNeedle.style.display = 'none';
            this.$secondAvg.style.display    = 'none';
            return none;
        }

        this.$second.dataset.zone        = status.zone;
        this.$secondNumber.textContent   = value;
        this.$secondCue.textContent      = secondaryCue[status.side] ?? '';
        this.$secondNeedle.style.display = '';
        this.$secondNeedle.style.left    = `${secondaryPosition(live, range, kind)}%`;

        if(lap > 0) {
            this.$secondAvg.style.display = '';
            this.$secondAvg.style.left    = `${secondaryPosition(lap, range, kind)}%`;
            this.$secondAvg.dataset.zone  = secondaryStatus(Math.round(lap), range, kind).zone;
        } else {
            this.$secondAvg.style.display = 'none';
        }
        return status;
    }
}

customElements.define('pacing-box', PacingBox);


//
// <lap-power-status>
// interval average, coloured by its status
//
class LapPowerStatus extends RideView {
    props() {
        return ['powerLap', 'powerTargetRange', 'powerTolerance', 'ftp'];
    }
    render() {
        const { powerLap = 0, powerTargetRange, powerTolerance = 7, ftp = 0 } = this.data;
        const lap = Math.round(powerLap);

        this.textContent = lap > 0 ? lap : '--';
        this.dataset.zone = (lap > 0 && hasRange(powerTargetRange)) ?
            rangeStatus(lap, powerTargetRange, toleranceWatts(powerTolerance, ftp)).zone :
            'none';
    }
}

customElements.define('lap-power-status', LapPowerStatus);


//
// <time-in-range>
//
class TimeInRangeValue extends RideView {
    props() {
        return ['timeInRange', 'powerTargetRange'];
    }
    render() {
        const { timeInRange = 0, powerTargetRange } = this.data;
        this.textContent = hasRange(powerTargetRange) ? `${timeInRange}%` : '--';
    }
}

customElements.define('time-in-range', TimeInRangeValue);


//
// <next-interval>
// only the next interval: label (if any), duration and target
//
class NextInterval extends RideView {
    props() {
        return ['workout', 'intervalIndex', 'lapTime', 'watchStatus', 'workoutStatus', 'ftp', 'intensity'];
    }
    config() {
        this.$label    = this.querySelector('.rp-next--label');
        this.$duration = this.querySelector('.rp-next--duration');
        this.$target   = this.querySelector('.rp-next--target');
    }
    render() {
        const { workout, intervalIndex = 0, ftp = 0, intensity = 100 } = this.data;
        const next = workout?.intervals?.[intervalIndex + 1];

        if(!exists(next)) {
            this.$label.textContent    = 'Finish';
            this.$duration.textContent = '';
            this.$target.textContent   = '';
        } else {
            this.$label.textContent    = stepLabel(next.steps?.[0], ftp);
            this.$duration.textContent = clock(next.duration ?? 0);
            this.$target.textContent   = intervalTarget(next, ftp, intensity);
            // the secondary target, smaller: 135–145 W · 100–110 rpm (or bpm)
            const second = secondaryLabel(next.steps?.[0]);
            if(second) {
                const $second = document.createElement('span');
                $second.className = 'rp-next--second';
                $second.textContent = this.$target.textContent ? ` · ${second}` : second;
                this.$target.appendChild($second);
            }
        }
        this.classList.toggle('final', this.isFinalSeconds());
    }
}

customElements.define('next-interval', NextInterval);


//
// <ride-profile>
// workout blocks, ridden fill, now line and the recorded power line
//
const svgns = 'http://www.w3.org/2000/svg';
const profileWidth  = 1000;
const profileHeight = 100;

class RideProfile extends RideView {
    props() {
        return ['workout', 'ftp', 'intervalIndex', 'lapTime', 'watchStatus', 'power1s'];
    }
    config() {
        this.$svg     = this.querySelector('svg');
        this.$clip    = this.querySelector('.rp-profile--clip-rect');
        this.$todo    = this.querySelector('.rp-profile--todo');
        this.$done    = this.querySelector('.rp-profile--done');
        this.$now     = this.querySelector('.rp-profile--now');
        this.$line    = this.querySelector('.rp-profile--power');
        this.$elapsed = this.querySelector('.rp-profile--elapsed');
        this.$left    = this.querySelector('.rp-profile--left');
        this.samples  = [];
        this.lastPosition = -1;
        this.blocksKey = '';
        this.scale = 1.2;

        xf.sub('watch:started', this.onStarted.bind(this), this.signal);
    }
    onStarted() {
        // a new session starts from stopped, a resume keeps the samples
        if(equals(this.data.watchStatus ?? 'stopped', 'stopped')) {
            this.samples = [];
            this.lastPosition = -1;
        }
    }
    renderBlocks(workout, ftp, total) {
        const key = `${workout?.id ?? workout?.meta?.name}:${ftp}:${total}`;
        if(equals(key, this.blocksKey)) return;
        this.blocksKey = key;

        const blocks = profileBlocks(workout, ftp);
        this.scale = Math.max(1.2, ...blocks.map(b => b.intensity));

        const toRects = (group) => {
            group.replaceChildren();
            for(const block of blocks) {
                const rect   = document.createElementNS(svgns, 'rect');
                const height = profileHeight * block.intensity / this.scale;
                rect.setAttribute('x', profileWidth * block.start / total);
                rect.setAttribute('y', profileHeight - height);
                rect.setAttribute('width', Math.max(1, profileWidth * block.duration / total - 2));
                rect.setAttribute('height', height);
                group.appendChild(rect);
            }
        };

        toRects(this.$todo);
        toRects(this.$done);
    }
    recordSample(position) {
        const { watchStatus, power1s = 0 } = this.data;
        if(!equals(watchStatus, 'started')) return;
        if(position === this.lastPosition) return;
        this.lastPosition = position;
        this.samples.push({position, power: power1s});
    }
    renderLine(total, ftp) {
        if(this.samples.length < 2 || ftp <= 0) {
            this.$line.setAttribute('points', '');
            return;
        }
        const powers = smooth(this.samples.map(s => s.power), 10);
        const step   = Math.max(1, Math.floor(this.samples.length / 400));
        const points = [];

        for(let i = 0; i < this.samples.length; i += step) {
            const x = profileWidth * this.samples[i].position / total;
            const y = profileHeight - profileHeight * Math.min(powers[i] / ftp, this.scale) / this.scale;
            points.push(`${x.toFixed(1)},${y.toFixed(1)}`);
        }
        this.$line.setAttribute('points', points.join(' '));
    }
    render() {
        const { workout, ftp = 0, intervalIndex = 0, lapTime = 0, watchStatus } = this.data;
        const total = workoutDuration(workout);
        if(total <= 0) return;

        const isRunning = !equals(watchStatus ?? 'stopped', 'stopped');
        const position  = isRunning ?
                          Math.min(total, workoutPosition(workout, intervalIndex, lapTime)) :
                          0;
        const x = profileWidth * position / total;

        this.renderBlocks(workout, ftp, total);
        this.recordSample(position);

        this.$clip.setAttribute('width', x);
        this.$now.setAttribute('x1', x);
        this.$now.setAttribute('x2', x);
        this.$elapsed.textContent = `${clock(position)} elapsed`;
        this.$left.textContent    = `${clock(total - position)} left`;

        // redraw the power line every 5 s
        if(this.samples.length % 5 === 1 || !isRunning) {
            this.renderLine(total, ftp);
        }
    }
}

customElements.define('ride-profile', RideProfile);


//
// <target-stepper>
// − value + for the target of the active mode, the unit follows the mode
//
const stepperModes = {
    erg:        {prop: 'powerTarget',      effect: 'power-target',      unit: 'W', label: 'Target', name: 'power target',      format: (x) => Math.round(x)},
    resistance: {prop: 'resistanceTarget', effect: 'resistance-target', unit: '',  label: 'Resistance', name: 'resistance',        format: (x) => Math.round(x)},
    sim:        {prop: 'slopeTarget',      effect: 'slope-target',      unit: '%', label: 'Slope', name: 'slope',             format: (x) => Number(x).toFixed(1)},
};
// ERG in a workout: the workout sets the watts, − and + scale all of them
const intensityMode = {prop: 'intensity', effect: 'intensity', unit: '%', label: 'Intensity', name: 'workout intensity', format: (x) => Math.round(x)};

class TargetStepper extends RideView {
    props() {
        return ['mode', 'modeOverride', 'powerTarget', 'resistanceTarget', 'slopeTarget', 'intensity', 'rideKind', 'sensors'];
    }
    config() {
        this.innerHTML = `<button class="btn btn--icon stepper--dec">${icon('minus')}</button>
            <output class="stepper--value" aria-live="off"><span class="stepper--label"></span><span class="stepper--reading"><span class="stepper--number">0</span><span class="stepper--unit"></span></span></output>
            <button class="btn btn--icon stepper--inc">${icon('plus')}</button>`;
        this.$number = this.querySelector('.stepper--number');
        this.$unit   = this.querySelector('.stepper--unit');
        this.$label  = this.querySelector('.stepper--label');
        this.$dec    = this.querySelector('.stepper--dec');
        this.$inc    = this.querySelector('.stepper--inc');
        this.$dec.addEventListener('click', () => this.step('dec'), this.signal);
        this.$inc.addEventListener('click', () => this.step('inc'), this.signal);
    }
    current() {
        // a free step in ERG rides in slope: the stepper sets the slope the trainer rides
        const mode = stepperModes[this.data.modeOverride ?? this.data.mode] ?? stepperModes.erg;
        if(equals(mode, stepperModes.erg) && equals(this.data.rideKind, 'workout')) return intensityMode;
        return mode;
    }
    step(direction) {
        if(trainerLocked(this.data.sensors, this.data.rideKind)) return;
        xf.dispatch(`ui:${this.current().effect}-${direction}`);
    }
    render() {
        const locked = trainerLocked(this.data.sensors, this.data.rideKind);
        this.$dec.disabled = locked;
        this.$inc.disabled = locked;
        this.toggleAttribute('data-locked', locked);
        if(locked) {
            this.$number.textContent = '–';
            this.$unit.textContent   = '';
            this.$label.textContent  = 'No trainer';
            this.$dec.setAttribute('aria-label', 'Connect a smart trainer to set a target');
            this.$inc.setAttribute('aria-label', 'Connect a smart trainer to set a target');
            return;
        }
        const mode = this.current();
        this.$number.textContent = mode.format(this.data[mode.prop] ?? 0);
        this.$unit.textContent   = mode.unit;
        this.$label.textContent  = mode.label;
        this.$dec.setAttribute('aria-label', `Lower the ${mode.name} (arrow down)`);
        this.$inc.setAttribute('aria-label', `Raise the ${mode.name} (arrow up)`);
    }
}

customElements.define('target-stepper', TargetStepper);


//
// <mode-menu>
// the trainer mode as one icon button, the same width in every mode; it opens a menu
// with the three modes. Replaces the ERG / RES / SLOPE buttons so the target stepper
// gets the room. E, R and S still work.
//
const modeOptions = [
    {mode: 'erg',        name: 'ERG',        tip: 'The trainer holds the target power', key: 'E'},
    {mode: 'resistance', name: 'Resistance', tip: 'A fixed resistance, you set the power', key: 'R'},
    {mode: 'sim',        name: 'Slope',      tip: 'Ride a slope and pace yourself', key: 'S'},
];

class ModeMenu extends RideView {
    props() {
        return ['mode', 'modeOverride', 'sensors', 'rideKind'];
    }
    config() {
        this.innerHTML = `<button class="btn btn--icon mode-menu--toggle" aria-haspopup="true" aria-expanded="false">${icon('mode-erg', 'mode-menu--icon')}</button>
            <div class="mode-menu--list" role="menu" aria-label="Trainer mode" hidden>
                ${modeOptions.map(m => `<button class="mode-menu--item" role="menuitemradio" aria-checked="false"
                    data-action="mode-set" data-param="${m.mode}">${icon(`mode-${m.mode}`, 'mode-menu--icon')}<span class="mode-menu--text"><span class="mode-menu--name">${m.name}</span><span class="mode-menu--tip">${m.tip}</span></span>${icon('check', 'mode-menu--check')}<kbd>${m.key}</kbd></button>`).join('')}
            </div>`;
        this.$toggle  = this.querySelector('.mode-menu--toggle');
        this.$icon    = this.querySelector('.mode-menu--toggle .mode-menu--icon use');
        this.$list    = this.querySelector('.mode-menu--list');
        this.$items   = [...this.querySelectorAll('.mode-menu--item')];

        this.$toggle.addEventListener('click', () => this.open(this.$list.hidden), this.signal);
        // picking a mode closes the menu; the [data-action] click handler (ui.js) sets it
        this.$list.addEventListener('click', (e) => {
            if(e.target.closest('.mode-menu--item')) this.open(false, true);
        }, this.signal);
        document.addEventListener('pointerdown', (e) => {
            if(!this.contains(e.target)) this.open(false);
        }, this.signal);
        this.addEventListener('keydown', (e) => {
            if(this.$list.hidden) return;
            if(equals(e.key, 'Escape')) {
                e.stopPropagation();
                this.open(false, true);
            } else if(equals(e.key, 'ArrowDown') || equals(e.key, 'ArrowUp')) {
                // move between the items instead of changing the target
                e.preventDefault();
                e.stopPropagation();
                const i = this.$items.indexOf(document.activeElement);
                const next = (i + (equals(e.key, 'ArrowDown') ? 1 : -1) + this.$items.length) % this.$items.length;
                this.$items[next].focus();
            }
        }, this.signal);
    }
    open(open, refocus = false) {
        if(open && this.$toggle.disabled) return;
        this.$list.hidden = !open;
        this.$toggle.setAttribute('aria-expanded', String(open));
        if(open) (this.$items.find($i => equals($i.getAttribute('aria-checked'), 'true')) ?? this.$items[0]).focus();
        else if(refocus) this.$toggle.focus();
    }
    render() {
        // a free step in ERG rides in slope: show the mode the trainer is in
        const handover = exists(this.data.modeOverride) && !equals(this.data.modeOverride, this.data.mode);
        const driven  = this.data.modeOverride ?? this.data.mode;
        const current = modeOptions.find(m => equals(m.mode, driven)) ?? modeOptions[0];
        const locked = trainerLocked(this.data.sensors, this.data.rideKind);
        this.$icon.setAttribute('href', `#icon-mode-${current.mode}`);
        this.$toggle.disabled = locked;
        this.toggleAttribute('data-handover', handover);
        this.$toggle.setAttribute('aria-label', locked ?
            'Connect a smart trainer to choose a mode' :
            handover ? `Trainer mode: ${current.name} for this free step, ERG returns at the next power step. Change mode` :
            `Trainer mode: ${current.name}. Change mode`);
        for(const $item of this.$items) {
            $item.setAttribute('aria-checked', String(equals($item.dataset.param, current.mode)));
        }
        if(locked) this.open(false);
    }
}

customElements.define('mode-menu', ModeMenu);


//
// <ride-controls>
// finish (opens the finish sheet), previous interval, play/pause, skip (lap in free ride)
//
class RideControls extends RideView {
    props() {
        return ['watchStatus', 'rideKind', 'intervalIndex', 'unsavedElapsed'];
    }
    config() {
        this.innerHTML = `<button class="btn btn--icon btn--ghost ride-controls--finish" data-action="ride:finish"
                aria-label="Finish the ride">${icon('stop')}</button>
            <button class="btn btn--icon btn--ghost ride-controls--back workout-only" data-action="watchBack"
                aria-label="Back to the previous interval (B)">${icon('previous')}</button>
            <button class="btn btn--icon btn--play ride-controls--play" data-action="ride:toggle"></button>
            <button class="btn btn--icon btn--ghost ride-controls--skip" data-action="watchLap"></button>`;
        this.$play   = this.querySelector('.ride-controls--play');
        this.$skip   = this.querySelector('.ride-controls--skip');
        this.$finish = this.querySelector('.ride-controls--finish');
        this.$back   = this.querySelector('.ride-controls--back');
    }
    render() {
        const status = this.data.watchStatus ?? 'stopped';
        const started = equals(status, 'started');
        const free = equals(this.data.rideKind, 'free');
        this.dataset.status = status;
        this.$play.innerHTML = icon(started ? 'pause' : 'play');
        this.$play.setAttribute('aria-label', started ? 'Pause (space)' : (equals(status, 'paused') ? 'Resume (space)' : 'Start (space)'));
        this.$skip.innerHTML = icon(free ? 'lap' : 'skip');
        this.$skip.setAttribute('aria-label', free ? 'New lap (L)' : 'Skip to the next interval (L)');
        // skipping works while riding and while paused, not before the start
        const running = !equals(status, 'stopped');
        this.$skip.disabled = !running;
        this.$back.disabled = !running || (this.data.intervalIndex ?? 0) === 0;
        // a stopped ride whose save failed can still be finished (saved again or discarded)
        this.$finish.disabled = equals(status, 'stopped') && this.data.unsavedElapsed == null;
    }
}

customElements.define('ride-controls', RideControls);


//
// <ride-grid primary="heartRate,cadence" secondary="powerAvg,kcal">
// Places its [data-tile] children on the row grid with rideLayout(): on resize, when a
// sensor connects or drops, and per ride kind. Field tiles are made here, in one or two
// .ride-fields blocks. All the maths is in models/layout.js.
//
const keyList = (value) => (value ?? '').split(',').map(k => k.trim()).filter(Boolean);
const px = (value) => parseFloat(value) || 0;

class RideGrid extends RideView {
    props() {
        return ['sensors', 'rideKind', 'screen'];
    }
    config() {
        this.primary   = keyList(this.getAttribute('primary'));
        this.secondary = keyList(this.getAttribute('secondary'));
        this.tiles  = new Map();   // field key -> <metric-tile>
        this.groups = [];          // .ride-fields blocks
        this.$fields = this.querySelector('[data-tile="fields"]');
        this.$gauge = this.querySelector('pacing-box');
        this.last = '';
        this.observer = new ResizeObserver(() => this.update());
        this.observer.observe(this);
        // the strip layout follows the window, not the grid (its own size changes with it)
        this.stripMedia = window.matchMedia(stripQuery);
        this.stripMedia.addEventListener('change', () => this.update(), this.signal);
    }
    disconnectedCallback() {
        super.disconnectedCallback();
        this.observer?.disconnect();
    }
    size() {
        const style = getComputedStyle(this);
        return {
            width:  this.clientWidth  - px(style.paddingLeft) - px(style.paddingRight),
            height: this.clientHeight - px(style.paddingTop)  - px(style.paddingBottom),
        };
    }
    tile(key) {
        if(!this.tiles.has(key)) {
            const $tile = document.createElement('metric-tile');
            $tile.setAttribute('field', key);
            this.tiles.set(key, $tile);
        }
        return this.tiles.get(key);
    }
    group(i) {
        if(!this.groups[i]) {
            const $group = document.createElement('div');
            $group.className = 'ride-fields';
            this.$fields.appendChild($group);
            this.groups[i] = $group;
        }
        return this.groups[i];
    }
    renderFields(groups) {
        groups.forEach((group, i) => {
            const $group = this.group(i);
            $group.hidden = false;
            $group.dataset.size = group.size;
            $group.style.gridTemplateColumns = `repeat(${group.cols}, minmax(0, 1fr))`;
            $group.style.gridTemplateRows = group.rows ? `repeat(${group.rows}, minmax(0, 1fr))` : '';
            $group.style.gridRow = `span ${group.span}`;
            const shown = [...$group.children].map(tile => tile.getAttribute('field'));
            if(shown.join() !== group.fields.join()) {
                $group.replaceChildren(...group.fields.map(key => this.tile(key)));
            }
        });
        for(const $group of this.groups.slice(groups.length)) {
            $group.hidden = true;
            $group.replaceChildren();
        }
    }
    render() {
        const { width, height } = this.size();
        if(width <= 0 || height <= 0) return;   // not on screen

        const kind = equals(this.data.rideKind, 'free') ? 'free' : 'workout';
        const keys = (list) => availableFields(list, this.data.sensors).map(f => f.key);
        // a free ride has no profile to look at, so its totals show at every width
        const primary   = kind === 'free' ? keys([...this.primary, ...this.secondary]) : keys(this.primary);
        const secondary = kind === 'free' ? [] : keys(this.secondary);

        const strip = this.stripMedia.matches;
        const layout = rideLayout({width, height, kind, primary, secondary, strip});
        const key = JSON.stringify(layout);
        if(equals(key, this.last)) return;
        this.last = key;

        this.toggleAttribute('data-wide', layout.wide);
        this.toggleAttribute('data-strip', Boolean(layout.strip));
        this.style.setProperty('--unit', `${layout.unit}px`);
        this.toggleAttribute('data-compact', layout.unit < 64 || Boolean(layout.compact));
        this.style.gridTemplateColumns = layout.strip ?
            layout.columns.map(c => `minmax(0, ${c}fr)`).join(' ') : '';
        this.style.gridTemplateRows = layout.strip ? 'minmax(0, 1fr) var(--unit)' : '';
        for(const section of this.children) {
            const item = layout.items.find(item => item.key === section.dataset.tile);
            section.hidden = !item;
            if(!item) continue;
            section.style.gridColumn = item.col;
            section.style.gridRow = `${item.row} / span ${item.span}`;
            if(item.step) this.$gauge.dataset.step = item.step;
        }
        this.renderFields(layout.items.find(item => item.key === 'fields')?.groups ?? []);
    }
}

customElements.define('ride-grid', RideGrid);


//
// <elapsed-time>  total ride time
//
class ElapsedTime extends RideView {
    props() { return ['elapsed']; }
    render() {
        this.textContent = clock(this.data.elapsed ?? 0);
    }
}

customElements.define('elapsed-time', ElapsedTime);

export {
    statusText,
};
