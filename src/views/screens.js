import { xf, equals } from '../functions.js';
import { UIView, html, icon } from './ui.js';
import { isConnected } from '../models/sensors.js';
import { autoStartWatts, autoStartDefault } from '../models/range.js';
import { freeSteps, offersCalibration, calibration } from '../models/handover.js';

//
// Small parts of single screens: greeting, ready check, ride title, preferences.
//

class StartGreeting extends UIView {
    props() { return ['rider']; }
    render() {
        const name = this.data.rider?.name;
        this.textContent = name ? `Hi ${name}, what do you want to ride?` : 'What do you want to ride?';
    }
}

customElements.define('start-greeting', StartGreeting);

// what's missing before the ride can start
class ReadyCheck extends UIView {
    props() { return ['sensors', 'rideKind', 'workout', 'mode']; }
    render() {
        const status = this.data.sensors ?? {};
        const trainer = isConnected(status, 'trainer');
        const power = trainer || isConnected(status, 'power');
        const notes = [];
        if(!power) notes.push(['warn', 'No trainer or power meter connected. Connect one to record power.']);
        if(!trainer) notes.push(['warn', equals(this.data.rideKind, 'free') ?
            'ERG, resistance and slope need a connected smart trainer. Without one, mode and target are locked during the ride.' :
            'ERG, resistance and slope need a connected smart trainer.']);
        if(!isConnected(status, 'hrm')) notes.push(['info', 'No heart rate sensor connected.']);
        const free = freeNote(this.data);
        this.innerHTML = notes.length ? `<ul class="notes">${notes.map(([kind, text]) =>
            `<li class="note note--${kind}">${icon(kind === 'warn' ? 'alert' : 'info')}<span>${html(text)}</span></li>`).join('')}</ul>
            <button class="btn btn--ghost" data-action="sheet" data-param="sensors">${icon('sensors')}<span>Connect sensors</span></button>` :
            `<p class="note note--ok">${icon('check')}<span>Sensors ready.</span></p>`;
        if(free) this.insertAdjacentHTML('afterbegin',
            `<p class="note note--info">${icon('info')}<span>${html(free)}</span></p>`);
    }
}

// steps without a power target, said before the start: in ERG the trainer hands over to slope
function freeNote({workout, rideKind, mode}) {
    if(!equals(rideKind, 'workout') || !equals(mode, 'erg')) return '';
    const {count, duration, all} = freeSteps(workout);
    if(!count) return '';
    if(all) return 'No step has a power target: in ERG the trainer rides in slope mode and you set the pace with your gears.';
    const minutes = Math.round(duration / 60);
    const time = minutes >= 1 ? `${minutes} min` : `${duration} s`;
    return `${count} ${count === 1 ? 'step has' : 'steps have'} no power target (${time}): ` +
        'ERG hands over to slope mode before them, and you set the pace with your gears.';
}

customElements.define('ready-check', ReadyCheck);

// how the chosen ride starts and ends on its own
class RideAuto extends UIView {
    props() { return ['workout', 'rideKind', 'autoFinish', 'sources', 'ftp', 'intensity',
                      'calibrate', 'mode', 'sensors', 'trainerProtocol']; }
    config() {
        this.addEventListener('change', (e) => {
            if(e.target.name === 'auto-finish') xf.dispatch('ui:auto-finish-set', e.target.checked);
            if(e.target.name === 'calibrate') xf.dispatch('ui:calibrate-set', e.target.checked);
        }, this.signal);
    }
    render() {
        const { workout, rideKind, autoFinish = true, sources, ftp, intensity, calibrate = false,
                mode, sensors, trainerProtocol } = this.data;
        const workoutRide = equals(rideKind, 'workout');
        const autoStart = sources?.autoStart ?? true;
        const watts = workoutRide ? autoStartWatts(workout, ftp, intensity) : autoStartDefault;
        const start = autoStart ?
            `<p class="note note--info">${icon('info')}<span>Recording starts once you pedal ${workoutRide ? 'at' : 'above'} ${watts} W for 10 seconds.</span></p>` : '';
        const finish = workoutRide ?
            `<label class="check"><input type="checkbox" name="auto-finish" ${autoFinish ? 'checked' : ''}>
                <span>End recording automatically when the workout ends</span></label>` : '';
        // FTMS cannot be told the weight: a short block first learns the one the trainer rides
        const offered = offersCalibration({workout, rideKind, mode, protocol: trainerProtocol,
                                           trainer: isConnected(sensors, 'trainer')});
        const calibrateBox = offered ?
            `<label class="check"><input type="checkbox" name="calibrate" ${calibrate ? 'checked' : ''}>
                <span>Calibrate the trainer first (${calibration.erg} s ERG, then ${calibration.free} s free),
                so the first free step switches smoothly</span></label>` : '';
        this.innerHTML = start + calibrateBox + finish;
    }
}

customElements.define('ride-auto', RideAuto);

// The start button's content. Pedalling at the start power sweeps a dark fill across it
// from the left; the fill carries its own copy of the label in light text, clipped to the
// same edge, so every letter has the right contrast on either side of the edge.
class StartCharge extends UIView {
    props() { return ['autoStartCharge']; }
    config() {
        const content = `${icon('play')}<span class="start-charge--label"></span>`;
        this.innerHTML = `<span class="start-charge--base">${content}</span>
            <span class="start-charge--fill" aria-hidden="true">${content}</span>`;
        this.fill = this.querySelector('.start-charge--fill');
        this.labels = this.querySelectorAll('.start-charge--label');
    }
    render() {
        const charge = Math.min(1, Math.max(0, this.data.autoStartCharge ?? 0));
        const label = charge > 0 ? 'Keep pedalling' : 'Start ride';
        this.labels.forEach((el) => { if(el.textContent !== label) el.textContent = label; });
        this.fill.style.clipPath = `inset(0 ${(1 - charge) * 100}% 0 0)`;
    }
}

customElements.define('start-charge', StartCharge);

class RideTitle extends UIView {
    props() { return ['workout', 'rideKind']; }
    render() {
        this.textContent = equals(this.data.rideKind, 'free') ? 'Free ride' : (this.data.workout?.meta?.name ?? 'Ride');
    }
}

customElements.define('ride-title', RideTitle);

class AppPreferences extends UIView {
    props() { return ['measurement', 'powerTolerance', 'volume']; }
    config() {
        this.addEventListener('change', (e) => {
            if(e.target.name === 'tolerance') xf.dispatch('ui:power-tolerance-set', parseInt(e.target.value));
        }, this.signal);
    }
    render() {
        const { measurement = 'metric', powerTolerance = 7, volume = 0 } = this.data;
        const metric = !equals(measurement, 'imperial');
        this.innerHTML = `<div class="stack">
            <div class="pref"><span><span class="pref--name">Units</span>
                <span class="muted">${metric ? 'Kilometres, kilograms, °C' : 'Miles, pounds, °F'}</span></span>
                <button class="btn btn--ghost" data-action="measurement-switch"
                    aria-label="Switch to ${metric ? 'imperial' : 'metric'} units">${metric ? 'Use imperial' : 'Use metric'}</button></div>
            <label class="pref"><span><span class="pref--name">Pacing tolerance</span>
                <span class="muted">How far outside the target range still counts as close, in % of FTP</span></span>
                <span class="input-unit"><input name="tolerance" type="number" min="1" max="30" value="${powerTolerance}"><span>%</span></span></label>
            <div class="pref"><span><span class="pref--name">Sound</span><span class="muted">Volume ${volume}%</span></span>
                <span class="row">
                    <button class="btn btn--icon btn--ghost" data-action="volume-down" aria-label="Quieter">${icon('minus')}</button>
                    <button class="btn btn--icon btn--ghost" data-action="volume-up" aria-label="Louder">${icon('plus')}</button>
                    <button class="btn btn--icon btn--ghost" data-action="volume-mute" aria-label="Mute">${icon('mute')}</button>
                </span></div>
        </div>`;
    }
}

customElements.define('app-preferences', AppPreferences);
