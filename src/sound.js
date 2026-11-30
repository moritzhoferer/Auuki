import { equals, exists, xf } from './functions.js';

function Sound(args) {
    let volume  = args.volume ?? 0;
    let audioContext;
    let oscillator;
    let abortController;

    function start() {
        abortController = new AbortController();
        let signal = { signal: abortController.signal };

        xf.sub(`db:volume`, x => {
            volume = x;
        }, signal);

        xf.sub('watch:started', _ => {
            if(!exists(audioContext)) {
                audioContext = new AudioContext();
            }
        }, signal);

        xf.sub('watch:beep', _ => {
            interval();
        }, signal);

        xf.sub('watch:paused', _ => {
            if(exists(oscillator)) {
                audioContext.suspend();
            }
        }, signal);

        xf.sub('watch:started', _ => {
            if(exists(audioContext) && exists(oscillator)) {
                if(equals(audioContext.state, 'suspended')) {
                    audioContext.resume();
                }
            }
        }, signal);
    }

    function stop() {
        abortController.abort();
    }

    // one standart triange wave,
    // gain is turned up and down to produce beeps,
    function interval() {
        const options = {
            type: 'triangle',
        };
        oscillator = new OscillatorNode(audioContext, options);
        const gainNode = audioContext.createGain();

        const high = volume / 100;
        const low = 0;
        const time = audioContext.currentTime;

        gainNode.gain.setTargetAtTime(low,  time, 0);
        gainNode.gain.setTargetAtTime(high, time+0.84, 0.001);
        gainNode.gain.setTargetAtTime(low,  time+1.00, 0.001);
        gainNode.gain.setTargetAtTime(high, time+1.84, 0.001);
        gainNode.gain.setTargetAtTime(low,  time+2.00, 0.001);
        gainNode.gain.setTargetAtTime(high, time+2.84, 0.001);
        gainNode.gain.setTargetAtTime(low,  time+3.00, 0.001);
        gainNode.gain.setTargetAtTime(high, time+3.84, 0.001);
        gainNode.gain.setTargetAtTime(low,  time+4.00, 0.001);

        oscillator.frequency.setValueAtTime(523.25 /* C5 */, time);
        oscillator.frequency.setValueAtTime(880 /* A5 */, time+3.74);

        oscillator.connect(gainNode).connect(audioContext.destination);

        oscillator.start(time);
        oscillator.stop(time + 4.15);
    }

    return Object.freeze({
        start,
        stop,
        interval,
    });
}

export { Sound };
