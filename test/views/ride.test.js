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
        [255, 'near', '▼ SLIGHTLY LOW · push',     undefined],
        [350, 'out',  '▲ TOO HIGH · ease off',     100],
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
