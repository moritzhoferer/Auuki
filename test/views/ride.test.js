/**
 * @jest-environment jsdom
 */

import { xf } from '../../src/functions.js';
import '../../src/views/ride.js';

const frame = () => new Promise(resolve => window.requestAnimationFrame(resolve));

function setDb(values) {
    for(const [prop, value] of Object.entries(values)) {
        xf.dispatch(`db:${prop}`, {[prop]: value});
    }
}

describe('<pacing-box>', () => {
    let box;

    beforeEach(() => {
        document.body.innerHTML = `
            <pacing-box data-zone="none">
                <div class="rp-pacing--status"></div>
                <span class="rp-pacing--power"></span>
                <span class="rp-pacing--unit"></span>
                <span class="rp-gauge--low"></span><span class="rp-gauge--high"></span>
                <div class="rp-gauge--needle"></div>
                <div class="rp-gauge--avg"></div>
            </pacing-box>`;
        box = document.querySelector('pacing-box');
    });

    test('neutral without a range or while stopped', async () => {
        setDb({powerDisplay: 270, powerTargetRange: {low: 0, high: 0}, watchStatus: 'started'});
        await frame();
        expect(box.dataset.zone).toBe('none');
        expect(box.querySelector('.rp-pacing--power').textContent).toBe('270');

        setDb({powerTargetRange: {low: 265, high: 275}, watchStatus: 'stopped'});
        await frame();
        expect(box.dataset.zone).toBe('none');
    });

    test.each([
        [270, 'in',   '● IN RANGE · hold it',      50],
        [255, 'near', '▼ PUSH · power a bit low', undefined],
        [350, 'out',  '▲ EASE OFF · power too high', 100],
    ])('%i W is %s', async (power, zone, text, needle) => {
        setDb({ftp: 295, powerTolerance: 7, powerTargetRange: {low: 265, high: 275},
               watchStatus: 'started', powerLap: 0, powerDisplay: power});
        await frame();
        expect(box.dataset.zone).toBe(zone);
        expect(box.querySelector('.rp-pacing--status').textContent).toBe(text);
        expect(box.querySelector('.rp-gauge--low').textContent).toBe('265');
        if(needle !== undefined) {
            expect(box.querySelector('.rp-gauge--needle').style.left).toBe(`${needle}%`);
        }
        expect(box.querySelector('.rp-gauge--avg').style.display).toBe('none');
    });

    test('free step lead-in: the cue takes the status line, then the zone again', async () => {
        setDb({ftp: 295, powerTolerance: 7, powerTargetRange: {low: 265, high: 275},
               watchStatus: 'started', powerLap: 0, powerDisplay: 270,
               handover: {phase: 'gear', seconds: 12}});
        await frame();
        const $status = box.querySelector('.rp-pacing--status');
        expect($status.textContent).toBe('◆ Free in 12 s · keep your gear');
        expect(box.hasAttribute('data-handover')).toBe(true);
        expect(box.dataset.zone).toBe('in');

        setDb({powerTargetRange: {low: 0, high: 0}, handover: {phase: 'free', seconds: 0}});
        await frame();
        expect($status.textContent).toBe('◆ Free · your pace');
        expect(box.hasAttribute('data-free')).toBe(true);

        setDb({powerTargetRange: {low: 265, high: 275}, handover: {phase: 'none', seconds: 0}});
        await frame();
        expect($status.textContent).toBe('● IN RANGE · hold it');
        expect(box.hasAttribute('data-handover')).toBe(false);
        expect(box.hasAttribute('data-free')).toBe(false);
    });

    test('unit shows the power averaging', async () => {
        setDb({powerDisplay: 201.6, powerWindow: 30});
        await frame();
        expect(box.querySelector('.rp-pacing--power').textContent).toBe('202');
        expect(box.querySelector('.rp-pacing--unit').textContent).toBe('W · 30 s');

        setDb({powerWindow: 0});
        await frame();
        expect(box.querySelector('.rp-pacing--unit').textContent).toBe('W · instant');
    });

    test('interval average diamond with its own status', async () => {
        setDb({ftp: 295, powerTolerance: 7, powerTargetRange: {low: 265, high: 275},
               watchStatus: 'started', powerDisplay: 270, powerLap: 250});
        await frame();
        const avg = box.querySelector('.rp-gauge--avg');
        expect(avg.style.display).toBe('');
        expect(avg.dataset.zone).toBe('near');
    });
});

describe('<pacing-box> with a cadence target', () => {
    let box;
    const measured = {cadence: 'ble:speedCadenceSensor'};
    const $ = (selector) => box.querySelector(selector);

    beforeEach(() => {
        document.body.innerHTML = `
            <pacing-box data-zone="none">
                <div class="rp-pacing--status"></div>
                <span class="rp-pacing--power"></span>
                <span class="rp-pacing--unit"></span>
                <span class="rp-gauge--low"></span><span class="rp-gauge--high"></span>
                <div class="rp-gauge--needle"></div>
                <div class="rp-gauge--avg"></div>
                <div class="rp-second">
                    <span class="rp-second--number"></span><span class="rp-second--cue"></span>
                    <div class="rp-second--avg"></div><div class="rp-second--needle"></div>
                    <span class="rp-second--range"></span>
                </div>
            </pacing-box>`;
        box = document.querySelector('pacing-box');
    });

    afterEach(() => setDb({cadenceTargetRange: {low: 0, high: 0}, cadenceLap: 0, targetMeasurements: {}}));

    test('no cadence target: no row, power alone', async () => {
        setDb({ftp: 295, powerTolerance: 7, powerTargetRange: {low: 265, high: 275}, powerLap: 0,
               watchStatus: 'started', powerDisplay: 270, cadenceTargetRange: {low: 0, high: 0}});
        await frame();
        expect(box.hasAttribute('data-second')).toBe(false);
        expect(box.dataset.zone).toBe('in');
        expect(box.dataset.powerZone).toBe('in');
    });

    test('cadence off: the box follows cadence, the power keeps its own colour', async () => {
        setDb({ftp: 295, powerTolerance: 7, powerTargetRange: {low: 265, high: 275}, powerLap: 0,
               watchStatus: 'started', powerDisplay: 270, targetMeasurements: measured,
               cadenceTargetRange: {low: 100, high: 110}, cadence: 85, cadenceLap: 0});
        await frame();
        expect(box.hasAttribute('data-second')).toBe(true);
        expect(box.dataset.zone).toBe('out');
        expect(box.dataset.powerZone).toBe('in');
        expect($('.rp-pacing--status').textContent).toBe('▼ SPIN UP · cadence too low');
        expect($('.rp-second').dataset.zone).toBe('out');
        expect($('.rp-second--number').textContent).toBe('85');
        expect($('.rp-second--cue').textContent).toBe('↑');
        expect($('.rp-second--range').textContent).toBe('100–110');
        expect($('.rp-second--needle').style.left).toBe('0%');
        expect($('.rp-second--avg').style.display).toBe('none');
    });

    test('both in range: power status, no cue', async () => {
        setDb({ftp: 295, powerTolerance: 7, powerTargetRange: {low: 265, high: 275}, powerLap: 0,
               watchStatus: 'started', powerDisplay: 270, targetMeasurements: measured,
               cadenceTargetRange: {low: 100, high: 110}, cadence: 105, cadenceLap: 112});
        await frame();
        expect(box.dataset.zone).toBe('in');
        expect($('.rp-pacing--status').textContent).toBe('● IN RANGE · hold it');
        expect($('.rp-second--cue').textContent).toBe('');
        expect($('.rp-second--avg').dataset.zone).toBe('near');
    });

    test('power is worse on a tie and when it is further off', async () => {
        setDb({ftp: 295, powerTolerance: 7, powerTargetRange: {low: 265, high: 275}, powerLap: 0,
               watchStatus: 'started', powerDisplay: 350, targetMeasurements: measured,
               cadenceTargetRange: {low: 100, high: 110}, cadence: 80});
        await frame();
        expect(box.dataset.zone).toBe('out');
        expect($('.rp-pacing--status').textContent).toBe('▲ EASE OFF · power too high');
    });

    test('cadence contributes only while measurements are live', async () => {
        setDb({ftp: 295, powerTolerance: 7, powerTargetRange: {low: 265, high: 275}, powerLap: 0,
               watchStatus: 'started', powerDisplay: 270, sensors: {trainer: {status: 'on'}},
               cadenceTargetRange: {low: 100, high: 110}, cadence: 0});
        await frame();
        expect(box.hasAttribute('data-second')).toBe(true);
        expect(box.dataset.zone).toBe('in');
        expect($('.rp-second--number').textContent).toBe('--');
        expect($('.rp-second--needle').style.display).toBe('none');
        expect($('.rp-second--range').textContent).toBe('100–110');

        setDb({targetMeasurements: measured});
        await frame();
        expect($('.rp-pacing--status').textContent).toBe('▼ SPIN UP · cadence too low');
        expect($('.rp-second--number').textContent).toBe('0');

        setDb({cadence: 80, cadenceLap: 105});
        await frame();
        setDb({targetMeasurements: {}});
        await frame();
        expect(box.dataset.zone).toBe('in');
        expect($('.rp-second--number').textContent).toBe('--');
        expect($('.rp-second--cue').textContent).toBe('');
        expect($('.rp-second--avg').style.display).toBe('none');
    });
});

describe('<next-interval> with a cadence target', () => {
    test('lists both targets, the cadence smaller', async () => {
        document.body.innerHTML = `<next-interval>
            <span class="rp-next--label"></span><span class="rp-next--duration"></span><span class="rp-next--target"></span>
        </next-interval>`;
        setDb({ftp: 200, intensity: 100, intervalIndex: 0, workout: {intervals: [
            {duration: 60, steps: [{duration: 60, power: 0.5}]},
            {duration: 30, steps: [{duration: 30, power: 0.7, powerLow: 0.675, powerHigh: 0.725, cadenceLow: 100, cadenceHigh: 110}]},
        ]}});
        await frame();
        const $target = document.querySelector('.rp-next--target');
        expect($target.textContent).toBe('135–145 W · 100–110 rpm');
        expect($target.querySelector('.rp-next--second').textContent).toBe(' · 100–110 rpm');
    });
});

describe('<pacing-box> with a heart rate target', () => {
    let box;
    const measured = {heartRate: 'ble:heartRateMonitor', cadence: 'ble:speedCadenceSensor'};
    const $ = (selector) => box.querySelector(selector);

    beforeEach(() => {
        document.body.innerHTML = `
            <pacing-box data-zone="none">
                <div class="rp-pacing--status"></div>
                <span class="rp-pacing--power"></span>
                <span class="rp-pacing--unit"></span>
                <span class="rp-gauge--low"></span><span class="rp-gauge--high"></span>
                <div class="rp-gauge--needle"></div>
                <div class="rp-gauge--avg"></div>
                <div class="rp-second" data-kind="cadence">
                    <span class="rp-second--number"></span><span class="rp-second--unit">rpm</span>
                    <span class="rp-second--cue"></span>
                    <div class="rp-second--avg"></div><div class="rp-second--needle"></div>
                    <span class="rp-second--range"></span>
                </div>
            </pacing-box>`;
        box = document.querySelector('pacing-box');
    });

    afterEach(() => setDb({heartRateTargetRange: {low: 0, high: 0}, cadenceTargetRange: {low: 0, high: 0},
                           heartRateLap: 0, cadenceLap: 0, targetMeasurements: {}}));

    test('heart rate too high: the row shows bpm, the box says back off', async () => {
        setDb({ftp: 295, powerTolerance: 7, powerTargetRange: {low: 190, high: 200}, powerLap: 0,
               watchStatus: 'started', powerDisplay: 195, targetMeasurements: measured,
               heartRateTargetRange: {low: 112, high: 135}, heartRate: 150, heartRateLap: 128,
               cadenceTargetRange: {low: 0, high: 0}});
        await frame();
        expect(box.hasAttribute('data-second')).toBe(true);
        expect($('.rp-second').dataset.kind).toBe('heartRate');
        expect($('.rp-second--unit').textContent).toBe('bpm');
        expect($('.rp-second--number').textContent).toBe('150');
        expect($('.rp-second--cue').textContent).toBe('↓');
        expect($('.rp-second--range').textContent).toBe('112–135');
        expect($('.rp-second--avg').dataset.zone).toBe('in');
        expect(box.dataset.zone).toBe('out');
        expect(box.dataset.powerZone).toBe('in');
        expect($('.rp-pacing--status').textContent).toBe('▲ BACK OFF · heart rate too high');
    });

    test('heart rate below the range counts too (full range)', async () => {
        setDb({ftp: 295, powerTolerance: 7, powerTargetRange: {low: 190, high: 200}, powerLap: 0,
               watchStatus: 'started', powerDisplay: 195, targetMeasurements: measured,
               heartRateTargetRange: {low: 112, high: 135}, heartRate: 98});
        await frame();
        expect($('.rp-pacing--status').textContent).toBe('▼ BUILD · heart rate too low');
    });

    test('heart rate wins the slot over cadence; cadence comes back without it', async () => {
        setDb({ftp: 295, powerTolerance: 7, powerTargetRange: {low: 190, high: 200}, powerLap: 0,
               watchStatus: 'started', powerDisplay: 195, targetMeasurements: measured,
               heartRateTargetRange: {low: 112, high: 135}, heartRate: 120,
               cadenceTargetRange: {low: 85, high: 95}, cadence: 90});
        await frame();
        expect($('.rp-second').dataset.kind).toBe('heartRate');
        expect($('.rp-second--number').textContent).toBe('120');

        setDb({heartRateTargetRange: {low: 0, high: 0}});
        await frame();
        expect($('.rp-second').dataset.kind).toBe('cadence');
        expect($('.rp-second--unit').textContent).toBe('rpm');
        expect($('.rp-second--number').textContent).toBe('90');
    });

    test('no heart rate monitor: range and --, no status', async () => {
        setDb({ftp: 295, powerTolerance: 7, powerTargetRange: {low: 190, high: 200}, powerLap: 0,
               watchStatus: 'started', powerDisplay: 195, targetMeasurements: {},
               heartRateTargetRange: {low: 112, high: 135}, heartRate: 0});
        await frame();
        expect($('.rp-second--number').textContent).toBe('--');
        expect(box.dataset.zone).toBe('in');
    });
});

describe('<next-interval> with a heart rate target', () => {
    test('lists the heart rate range', async () => {
        document.body.innerHTML = `<next-interval>
            <span class="rp-next--label"></span><span class="rp-next--duration"></span><span class="rp-next--target"></span>
        </next-interval>`;
        setDb({ftp: 295, intensity: 100, intervalIndex: 0, workout: {intervals: [
            {duration: 60, steps: [{duration: 60, power: 110}]},
            {duration: 1200, steps: [{duration: 1200, power: 195, powerLow: 190, powerHigh: 200, heartRateLow: 112, heartRateHigh: 135}]},
        ]}});
        await frame();
        expect(document.querySelector('.rp-next--target').textContent).toBe('190–200 W · 112–135 bpm');
    });
});

describe('<ride-controls>', () => {
    let events;
    let abort;

    afterEach(() => abort.abort());

    beforeEach(async () => {
        document.body.innerHTML = `<ride-controls></ride-controls>`;
        events = [];
        abort = new AbortController();
        ['ui:ride:toggle', 'ui:ride:finish', 'ui:watchLap', 'ui:watchBack'].forEach(name => {
             xf.sub(name, () => events.push(name), {signal: abort.signal});
        });
        await frame();
    });

    const $ = (selector) => document.querySelector(selector);

    test('buttons are labelled and follow the watch', async () => {
        setDb({watchStatus: 'stopped', rideKind: 'workout'}); await frame();
        expect($('.ride-controls--play').getAttribute('aria-label')).toBe('Start (space)');
        expect($('.ride-controls--skip').disabled).toBe(true);
        expect($('.ride-controls--finish').disabled).toBe(true);

        setDb({watchStatus: 'started'}); await frame();
        expect($('.ride-controls--play').getAttribute('aria-label')).toBe('Pause (space)');
        expect($('.ride-controls--play use').getAttribute('href')).toBe('#icon-pause');
        expect($('.ride-controls--skip').getAttribute('aria-label')).toBe('Skip to the next interval (L)');

        expect($('.ride-controls--back').disabled).toBe(true);   // first interval
        setDb({intervalIndex: 2}); await frame();
        expect($('.ride-controls--back').disabled).toBe(false);

        setDb({rideKind: 'free'}); await frame();
        expect($('.ride-controls--skip').getAttribute('aria-label')).toBe('New lap (L)');
    });

    test('previous and next also work while paused', async () => {
        setDb({watchStatus: 'paused', rideKind: 'workout', intervalIndex: 0}); await frame();
        expect($('.ride-controls--play').getAttribute('aria-label')).toBe('Resume (space)');
        expect($('.ride-controls--skip').disabled).toBe(false);
        expect($('.ride-controls--back').disabled).toBe(true);   // first interval
        setDb({intervalIndex: 1}); await frame();
        expect($('.ride-controls--back').disabled).toBe(false);

        $('.ride-controls--skip').click();
        $('.ride-controls--back').click();
        expect(events).toEqual(['ui:watchLap', 'ui:watchBack']);
    });

    test('clicks dispatch intents', async () => {
        setDb({watchStatus: 'started', rideKind: 'workout'}); await frame();
        $('.ride-controls--play').click();
        setDb({intervalIndex: 1}); await frame();
        $('.ride-controls--skip').click();
        $('.ride-controls--back').click();
        $('.ride-controls--finish').click();
        expect(events).toEqual(['ui:ride:toggle', 'ui:watchLap', 'ui:watchBack', 'ui:ride:finish']);
    });
});

describe('<target-stepper>', () => {
    let events;
    let abort;

    afterEach(() => abort.abort());

    beforeEach(async () => {
        document.body.innerHTML = `<target-stepper></target-stepper>`;
        events = [];
        abort = new AbortController();
        ['ui:intensity-inc', 'ui:intensity-dec', 'ui:power-target-inc', 'ui:slope-target-inc'].forEach(name => {
            xf.sub(name, () => events.push(name), {signal: abort.signal});
        });
        await frame();
    });

    const $ = (selector) => document.querySelector(selector);

    test('ERG in a workout scales the workout instead of setting watts', async () => {
        setDb({mode: 'erg', rideKind: 'workout', intensity: 95, powerTarget: 257}); await frame();
        expect($('.stepper--label').textContent).toBe('Intensity');
        expect($('.stepper--number').textContent).toBe('95');
        expect($('.stepper--unit').textContent).toBe('%');
        $('.stepper--inc').click();
        $('.stepper--dec').click();
        expect(events).toEqual(['ui:intensity-inc', 'ui:intensity-dec']);
    });

    test('free ride ERG and other modes keep their own target', async () => {
        setDb({mode: 'erg', rideKind: 'free', powerTarget: 200, sensors: {trainer: {status: 'on'}}}); await frame();
        expect($('.stepper--label').textContent).toBe('Target');
        expect($('.stepper--number').textContent).toBe('200');
        $('.stepper--inc').click();

        setDb({mode: 'sim', rideKind: 'workout', slopeTarget: 1.5}); await frame();
        expect($('.stepper--label').textContent).toBe('Slope');
        $('.stepper--inc').click();
        expect(events).toEqual(['ui:power-target-inc', 'ui:slope-target-inc']);
    });

    test('a free step in ERG rides in slope: the stepper sets the slope, then intensity again', async () => {
        setDb({mode: 'erg', modeOverride: 'sim', rideKind: 'workout', intensity: 100, slopeTarget: -1.2,
               sensors: {trainer: {status: 'on'}}}); await frame();
        expect($('.stepper--label').textContent).toBe('Slope');
        expect($('.stepper--number').textContent).toBe('-1.2');
        expect($('.stepper--unit').textContent).toBe('%');
        $('.stepper--inc').click();

        setDb({modeOverride: null}); await frame();
        expect($('.stepper--label').textContent).toBe('Intensity');
        $('.stepper--inc').click();
        expect(events).toEqual(['ui:slope-target-inc', 'ui:intensity-inc']);
    });

    test('a free ride ignores a step immediately after trainer disconnect', async () => {
        setDb({mode: 'erg', rideKind: 'free', sensors: {trainer: {status: 'on'}}}); await frame();
        setDb({sensors: {trainer: {status: 'off'}}});
        $('.stepper--inc').click();
        expect(events).toEqual([]);
    });

    test('a free ride without a trainer locks the stepper until one connects', async () => {
        setDb({mode: 'sim', rideKind: 'free', slopeTarget: 2, sensors: {}}); await frame();
        expect($('.stepper--label').textContent).toBe('No trainer');
        expect($('.stepper--inc').disabled).toBe(true);
        $('.stepper--inc').click();
        expect(events).toEqual([]);

        setDb({sensors: {trainer: {status: 'on'}}}); await frame();
        expect($('.stepper--label').textContent).toBe('Slope');
        expect($('.stepper--inc').disabled).toBe(false);
    });
});

describe('trainer lock in the ride bar', () => {
    test('the mode menu is disabled in a free ride without a trainer', async () => {
        document.body.innerHTML = `<footer class="ride-bar"><mode-menu></mode-menu></footer>`;
        const $toggle = document.querySelector('.mode-menu--toggle');

        setDb({rideKind: 'free', sensors: {}}); await frame();
        expect($toggle.disabled).toBe(true);
        expect(document.body.hasAttribute('data-trainer-locked')).toBe(true);

        setDb({sensors: {trainer: {status: 'on'}}}); await frame();
        expect($toggle.disabled).toBe(false);

        setDb({rideKind: 'workout', sensors: {}}); await frame();
        expect($toggle.disabled).toBe(false);
        expect(document.body.hasAttribute('data-trainer-locked')).toBe(false);
    });
});

describe('<mode-menu>', () => {
    const $ = (s) => document.querySelector(s);
    let events;
    const record = (e) => events.push(e.detail.data);

    beforeEach(() => {
        events = [];
        document.body.innerHTML = `<mode-menu></mode-menu>`;
        window.addEventListener('ui:mode-set', record);
    });
    afterEach(() => window.removeEventListener('ui:mode-set', record));

    test('shows the current mode and opens a menu with all three', async () => {
        setDb({mode: 'sim', rideKind: 'workout'}); await frame();
        expect($('.mode-menu--toggle .mode-menu--icon use').getAttribute('href')).toBe('#icon-mode-sim');
        expect($('.mode-menu--toggle').textContent.trim()).toBe('');
        expect($('.mode-menu--toggle').getAttribute('aria-label')).toBe('Trainer mode: Slope. Change mode');
        expect($('.mode-menu--list').hidden).toBe(true);

        $('.mode-menu--toggle').click();
        expect($('.mode-menu--list').hidden).toBe(false);
        expect($('.mode-menu--toggle').getAttribute('aria-expanded')).toBe('true');
        const checked = [...document.querySelectorAll('.mode-menu--item')].map(i => i.getAttribute('aria-checked'));
        expect(checked).toEqual(['false', 'false', 'true']);
    });

    test('a free step in ERG: shows slope, and that ERG returns', async () => {
        setDb({mode: 'erg', modeOverride: 'sim', rideKind: 'workout', sensors: {trainer: {status: 'on'}}}); await frame();
        expect($('.mode-menu--toggle .mode-menu--icon use').getAttribute('href')).toBe('#icon-mode-sim');
        expect($('.mode-menu--toggle').getAttribute('aria-label'))
            .toBe('Trainer mode: Slope for this free step, ERG returns at the next power step. Change mode');
        expect($('mode-menu').hasAttribute('data-handover')).toBe(true);

        setDb({modeOverride: null}); await frame();
        expect($('.mode-menu--toggle .mode-menu--icon use').getAttribute('href')).toBe('#icon-mode-erg');
        expect($('mode-menu').hasAttribute('data-handover')).toBe(false);
    });

    test('shows the icon of the current mode on the button and each mode in the menu', async () => {
        const href = ($el) => $el.querySelector('.mode-menu--icon use').getAttribute('href');
        setDb({mode: 'resistance', rideKind: 'workout'}); await frame();
        expect(href($('.mode-menu--toggle'))).toBe('#icon-mode-resistance');
        const items = [...document.querySelectorAll('.mode-menu--item')].map(href);
        expect(items).toEqual(['#icon-mode-erg', '#icon-mode-resistance', '#icon-mode-sim']);
    });

    test('picking a mode sets it and closes the menu', async () => {
        setDb({mode: 'sim', rideKind: 'workout'}); await frame();
        $('.mode-menu--toggle').click();
        $('.mode-menu--item[data-param="erg"]').click();
        expect(events).toEqual(['erg']);
        expect($('.mode-menu--list').hidden).toBe(true);
    });

    test('Escape closes the menu', async () => {
        setDb({mode: 'erg', rideKind: 'workout'}); await frame();
        $('.mode-menu--toggle').click();
        $('.mode-menu--item').dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape', bubbles: true}));
        expect($('.mode-menu--list').hidden).toBe(true);
    });
});

test('the overlay hide timer runs only while riding', () => {
    document.body.replaceChildren();
    jest.useFakeTimers();
    try {
        setDb({watchStatus: 'started'});
        expect(jest.getTimerCount()).toBe(1);
        for(const watchStatus of ['paused', 'stopped']) {
            setDb({watchStatus});
            expect(jest.getTimerCount()).toBe(0);
        }
    } finally {
        jest.useRealTimers();
    }
});
