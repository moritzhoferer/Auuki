import { xf, exists, equals } from '../functions.js';
import { UIView, clock, icon } from './ui.js';
import {
    toleranceWatts, rangeStatus, gaugePosition, hasRange,
} from '../models/range.js';
import {
    workoutDuration, workoutPosition, profileBlocks, smooth, stepLabel, intervalTarget,
} from '../models/profile.js';
import { availableFields } from '../models/fields.js';
import { rideLayout, stripQuery } from '../models/layout.js';
import { trainerLocked } from '../models/sensors.js';
import { windowLabel } from '../models/power-window.js';

//
// The ride screen. <ride-grid> places the same parts on the row grid in one
// column (split view) or two (wide). Free rides hide the workout parts.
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

// the ride controls (.rp-controls) over the pacing box, or over the profile in the
// strip layout so they never cover the mode and target bar: shown on any input, hidden
// again after a few seconds without one while riding. They stay open while stopped or
// paused, and while one of them has keyboard focus. Hidden controls are inert, so Tab
// never lands on a button nobody can see.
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
        return ['workout', 'intervalIndex', 'stepIndex', 'lapTime', 'watchStatus', 'workoutStatus'];
    }
    config() {
        this.$label     = this.querySelector('.rp-interval--label');
        this.$elapsed   = this.querySelector('.rp-interval--elapsed');
        this.$countdown = this.querySelector('.rp-interval--countdown');
        this.$progress  = this.querySelector('.rp-interval--progress-bar');
    }
    render() {
        const { workout, intervalIndex = 0, stepIndex = 0, lapTime = 0, watchStatus } = this.data;
        const interval  = workout?.intervals?.[intervalIndex];
        const step      = interval?.steps?.[stepIndex];
        const isRunning = !equals(watchStatus ?? 'stopped', 'stopped');
        const duration  = interval?.duration ?? 0;
        const remaining = isRunning ? lapTime : duration;
        const elapsed   = Math.min(duration, Math.max(0, duration - remaining));

        this.$label.textContent     = stepLabel(step) || stepLabel(interval?.steps?.[0]);
        this.$elapsed.textContent   = duration > 0 ? `${clock(elapsed)} / ${clock(duration)}` : '';
        this.$countdown.textContent = clock(remaining);
        this.$progress.style.width  = duration > 0 ? `${100 * elapsed / duration}%` : '0%';
        this.classList.toggle('final', this.isFinalSeconds());
    }
}

customElements.define('interval-block', IntervalBlock);


const statusText = {
    'in':        '● IN RANGE · hold it',
    'near-low':  '▼ SLIGHTLY LOW · push',
    'near-high': '▲ SLIGHTLY HIGH · ease off',
    'out-low':   '▼ TOO LOW · push',
    'out-high':  '▲ TOO HIGH · ease off',
};

function statusKey(status) {
    if(equals(status.zone, 'in')) return 'in';
    return `${status.zone}-${status.side}`;
}

//
// <pacing-box>
// status line, big power and the range gauge. The power is averaged over the
// step's window (see models/power-window.js), shown next to the unit.
//
class PacingBox extends RideView {
    props() {
        return ['powerDisplay', 'powerWindow', 'powerLap', 'powerTargetRange', 'powerTolerance', 'ftp', 'watchStatus'];
    }
    config() {
        this.$status  = this.querySelector('.rp-pacing--status');
        this.$power   = this.querySelector('.rp-pacing--power');
        this.$unit    = this.querySelector('.rp-pacing--unit');
        this.$low     = this.querySelector('.rp-gauge--low');
        this.$high    = this.querySelector('.rp-gauge--high');
        this.$needle  = this.querySelector('.rp-gauge--needle');
        this.$avg     = this.querySelector('.rp-gauge--avg');
    }
    render() {
        const { powerDisplay = 0, powerWindow = 10, powerLap = 0, powerTargetRange, powerTolerance = 7, ftp = 0, watchStatus } = this.data;
        const power = Math.round(powerDisplay);
        const label = windowLabel(powerWindow);

        this.$power.textContent = power;
        // instant power arrives several times a second, the averages once a
        // second: the markers glide over the time until the next value
        this.classList.toggle('instant', equals(powerWindow, 0));
        if(this.$unit) this.$unit.textContent = `W · ${label}`;

        // neutral until the ride starts, and again after stop
        if(!hasRange(powerTargetRange) || equals(watchStatus ?? 'stopped', 'stopped')) {
            this.dataset.zone = 'none';
            this.$status.textContent = '';
            return;
        }

        const tolerance = toleranceWatts(powerTolerance, ftp);
        const status    = rangeStatus(power, powerTargetRange, tolerance);

        this.dataset.zone        = status.zone;
        this.$status.textContent = statusText[statusKey(status)];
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
            this.$label.textContent    = stepLabel(next.steps?.[0]);
            this.$duration.textContent = clock(next.duration ?? 0);
            this.$target.textContent   = intervalTarget(next, ftp, intensity);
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
        return ['mode', 'powerTarget', 'resistanceTarget', 'slopeTarget', 'intensity', 'rideKind', 'sensors'];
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
        const mode = stepperModes[this.data.mode] ?? stepperModes.erg;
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
        return ['mode', 'sensors', 'rideKind'];
    }
    config() {
        this.innerHTML = `<button class="btn mode-menu--toggle" aria-haspopup="true" aria-expanded="false">${icon('mode-erg', 'mode-menu--icon')}${icon('chevron', 'mode-menu--chevron')}</button>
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
        const current = modeOptions.find(m => equals(m.mode, this.data.mode)) ?? modeOptions[0];
        const locked = trainerLocked(this.data.sensors, this.data.rideKind);
        this.$icon.setAttribute('href', `#icon-mode-${current.mode}`);
        this.$toggle.disabled = locked;
        this.$toggle.setAttribute('aria-label', locked ?
            'Connect a smart trainer to choose a mode' :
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
        this.$profile = this.querySelector('[data-tile="profile"]');
        this.$pacing  = this.querySelector('[data-tile="pacing"]');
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
    // the mode and target bar sits under the grid, or in it (under the pacing box) in the
    // strip; the ride controls cover the pacing box, or the profile in a strip workout
    arrange(layout, kind) {
        const $bar = this.$bar ??= this.parentElement?.querySelector('.ride-bar');
        if($bar) {
            if(layout.strip && !equals($bar.parentElement, this)) this.appendChild($bar);
            if(!layout.strip && equals($bar.parentElement, this)) {
                $bar.style.gridColumn = '';
                $bar.style.gridRow = '';
                this.after($bar);
            }
        }
        const $controls = this.$controls ??= this.querySelector('.rp-controls');
        const host = layout.strip && equals(kind, 'workout') ? this.$profile : this.$pacing;
        if($controls && host && !equals($controls.parentElement, host)) host.appendChild($controls);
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
            $group.dataset.tile = 'fields';
            this.insertBefore($group, this.$profile);
            this.groups[i] = $group;
        }
        return this.groups[i];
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

        this.arrange(layout, kind);
        this.toggleAttribute('data-wide', layout.wide);
        this.toggleAttribute('data-strip', Boolean(layout.strip));
        this.style.setProperty('--unit', `${layout.unit}px`);
        this.toggleAttribute('data-compact', layout.unit < 64 || Boolean(layout.compact));
        this.style.gridTemplateColumns = layout.strip ?
            layout.columns.map(c => `minmax(0, ${c}fr)`).join(' ') : '';
        this.style.gridTemplateRows = layout.strip ? 'minmax(0, 1fr) var(--unit)' : '';
        const place = ($el, item) => {
            $el.hidden = false;
            $el.style.gridColumn = item.col;
            $el.style.gridRow = `${item.row} / span ${item.span}`;
        };

        const used = new Set();
        let g = 0;
        for(const item of layout.items) {
            if(equals(item.key, 'fields')) {
                const $group = this.group(g++);
                place($group, item);
                $group.dataset.size = item.size;
                $group.style.gridTemplateColumns = `repeat(${item.cols}, minmax(0, 1fr))`;
                $group.style.gridTemplateRows = item.rows ? `repeat(${item.rows}, minmax(0, 1fr))` : '';
                const shown = [...$group.children].map($t => $t.getAttribute('field')).join(',');
                if(!equals(shown, item.fields.join(','))) {
                    $group.replaceChildren(...item.fields.map(k => this.tile(k)));
                }
                used.add($group);
                continue;
            }
            const $el = this.querySelector(`:scope > [data-tile="${item.key}"]`);
            if(!$el) continue;
            place($el, item);
            if(item.step) $el.dataset.step = item.step;
            if(equals(item.key, 'interval')) $el.toggleAttribute('data-next', item.next);
            used.add($el);
        }
        for(const $el of this.querySelectorAll(':scope > [data-tile]')) {
            if(used.has($el)) continue;
            $el.hidden = true;
            if(equals($el.dataset.tile, 'fields')) $el.replaceChildren();
        }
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
    statusKey,
};
