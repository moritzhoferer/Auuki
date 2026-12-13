import { xf, exists } from '../functions.js';
import { ControlMode, } from '../ble/enums.js';

function Keyboard() {

    const isKeyUp    = (code) => code === 'ArrowUp';
    const isKeyDown  = (code) => code === 'ArrowDown';
    const isKeyE     = (code) => code === 'KeyE';
    const isKeyR     = (code) => code === 'KeyR';
    const isKeyS     = (code) => code === 'KeyS';
    const isKeyL     = (code) => code === 'KeyL';
    const isKeyB     = (code) => code === 'KeyB';
    const isKeySpace = (code) => code === 'Space';

    window.addEventListener('keydown', onKeydown.bind(this));

    function onKeydown(e) {
        let keyCode = e.keyCode;
        let code = e.code;

        if(e.isComposing ||
            keyCode === 229 ||
            e.ctrlKey ||
            e.shiftKey ||
            e.altKey ||
            exists(e.target.form)) {
            return;
        }
        // shortcuts are for the ride screen; a focused control keeps its own keys
        if(document.body.dataset.screen !== 'ride' ||
           document.querySelector('dialog[open]') ||
           e.target.closest?.('input, select, textarea, [contenteditable]') ||
           (isKeySpace(code) && e.target.closest?.('button, a'))) {
            return;
        }

        if(isKeyUp(code)) {
            e.preventDefault();
            xf.dispatch('key:up');
        }
        if(isKeyDown(code)) {
            e.preventDefault();
            xf.dispatch('key:down');
        }
        if(isKeyS(code)) {
            xf.dispatch('key:s');
        }
        if(isKeyR(code)) {
            xf.dispatch('key:r');
        }
        if(isKeyE(code)) {
            xf.dispatch('key:e');
        }
        if(isKeyL(code)) {
            xf.dispatch('key:l');
        }
        if(isKeyB(code)) {
            xf.dispatch('key:b');
        }
        if(isKeySpace(code)) {
            e.preventDefault();
            xf.dispatch('key:space');
        }
    }
}


// a free ride without a smart trainer: nothing to steer (see views/ride.js)
function trainerLocked() {
    return document.body.hasAttribute('data-trainer-locked');
}

function KeyboardControls() {
    let chosen = ControlMode.erg;
    let override = null;
    // a free step in ERG rides in slope: the arrows set the slope the trainer rides
    let mode = ControlMode.erg;
    xf.sub('db:mode', x => { chosen = x; mode = override ?? chosen; });
    xf.sub('db:modeOverride', x => { override = x; mode = override ?? chosen; });

    // Modes Inc/Dec
    xf.sub('key:up', e => {
        if(trainerLocked()) return;
        if(mode === ControlMode.erg) {
            // a workout in ERG: the arrows scale the workout (intensity), like the stepper
            xf.dispatch(document.body.dataset.rideKind === 'workout' ? 'ui:intensity-inc' : 'ui:power-target-inc');
        }
        if(mode === ControlMode.resistance) {
            xf.dispatch('ui:resistance-target-inc');
        }
        if(mode === ControlMode.sim) {
            xf.dispatch('ui:slope-target-inc');
        }
    });
    xf.sub('key:down', e => {
        if(trainerLocked()) return;
        if(mode === ControlMode.erg) {
            // a workout in ERG: the arrows scale the workout (intensity), like the stepper
            xf.dispatch(document.body.dataset.rideKind === 'workout' ? 'ui:intensity-dec' : 'ui:power-target-dec');
        }
        if(mode === ControlMode.resistance) {
            xf.dispatch('ui:resistance-target-dec');
        }
        if(mode === ControlMode.sim) {
            xf.dispatch('ui:slope-target-dec');
        }
    });

    // Modes
    xf.sub('key:e', e => {
        if(trainerLocked()) return;
        xf.dispatch('ui:mode-set', ControlMode.erg);
    });
    xf.sub('key:r', e => {
        if(trainerLocked()) return;
        xf.dispatch('ui:mode-set', ControlMode.resistance);
    });
    xf.sub('key:s', e => {
        if(trainerLocked()) return;
        xf.dispatch('ui:mode-set', ControlMode.sim);
    });

    // Watch
    xf.sub('key:space', e => {
        xf.dispatch('ui:ride:toggle');
    });
    xf.sub('key:l', e => {
        xf.dispatch('ui:watchLap');
    });
    xf.sub('key:b', e => {
        if(document.body.dataset.rideKind === 'free') return;
        xf.dispatch('ui:watchBack');
    });
}

Keyboard();
KeyboardControls();

export { Keyboard, KeyboardControls };
