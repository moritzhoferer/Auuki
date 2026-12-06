/**
 * @jest-environment jsdom
 */

import { stepWindow, toWindow, windowLabel, RollingPower } from '../../src/models/power-window.js';

describe('Power Window', () => {
    test('uses PowerAvg from the step when given', () => {
        expect(stepWindow({duration: 60}, {duration: 60, poweravg: 3})).toBe(3);
        expect(stepWindow({duration: 20}, {duration: 20, poweravg: 30})).toBe(30);
        expect(stepWindow({duration: 600}, {duration: 600, poweravg: 0})).toBe(0);
        expect(stepWindow({duration: 600}, {duration: 600, poweravg: 1})).toBe(0);
    });

    test('defaults to 10s, and 3s for intervals under 30s', () => {
        expect(stepWindow({duration: 180}, {duration: 180})).toBe(10);
        expect(stepWindow({duration: 30}, {duration: 30})).toBe(10);
        expect(stepWindow({duration: 29}, {duration: 29})).toBe(3);
        expect(stepWindow({distance: 1000}, {distance: 1000})).toBe(10);
    });

    test('ramps use the interval duration, not the 10s sub-steps', () => {
        const ramp = {duration: 480, steps: [{duration: 10, power: 0.4}, {duration: 10, power: 0.45}]};
        expect(stepWindow(ramp, ramp.steps[1])).toBe(10);
    });

    test('toWindow and labels', () => {
        expect(toWindow('10')).toBe(10);
        expect(toWindow(120)).toBe(60);
        expect(toWindow('x')).toBe(0);
        expect(windowLabel(0)).toBe('instant');
        expect(windowLabel(3)).toBe('3 s');
    });

    test('rolling average over the last n samples', () => {
        const r = new RollingPower(5);
        expect(r.avg(3)).toBe(0);
        [100, 200, 300, 400, 500, 600].forEach((x) => r.push(x));
        expect(r.avg(3)).toBe(500);
        expect(r.avg(10)).toBe(400); // only 5 kept
        r.push(NaN);
        expect(r.avg(1)).toBe(600);
    });
});

describe('PowerWindow controller', () => {
    const { xf } = require('../../src/functions.js');
    const { PowerWindow } = require('../../src/models/power-window.js');

    const set = (key, value) => xf.dispatch(`db:${key}`, {[key]: value});

    let windows, values, pw;
    beforeAll(() => {
        windows = [];
        values  = [];
        xf.sub('powerWindow', (w) => windows.push(w));
        xf.sub('powerDisplay', (v) => values.push(v));
        pw = new PowerWindow();
    });

    const workout = {intervals: [
        {duration: 480, steps: [{duration: 480, power: 0.44}]},
        {duration: 60,  steps: [{duration: 60,  power: 0.78, poweravg: 30}]},
        {duration: 20,  steps: [{duration: 20,  power: 1.2}]},
        {duration: 120, steps: [{duration: 120, power: 0.4}]},
    ]};

    test('follows the workout steps', () => {
        set('workout', workout);
        set('workoutStatus', 'started');
        set('intervalIndex', 0);
        expect(pw.window).toBe(10);

        set('intervalIndex', 1);
        expect(pw.window).toBe(30);   // PowerAvg from the file

        set('intervalIndex', 2);
        expect(pw.window).toBe(3);    // under 30s

        set('intervalIndex', 3);
        expect(pw.window).toBe(10);
    });

    test('10s outside a workout', () => {
        set('intervalIndex', 2);
        expect(pw.window).toBe(3);
        set('workoutStatus', 'stopped');
        expect(pw.window).toBe(10);
        set('workoutStatus', 'started');
    });

    test('averages the last n seconds of power', () => {
        set('intervalIndex', 2); // 3s
        [100, 100, 100, 400, 400, 400].forEach((p) => set('power1s', p));
        expect(values.at(-1)).toBe(400);
        set('intervalIndex', 0); // 10s → average of all 6
        expect(values.at(-1)).toBe(250);
    });

    test('PowerAvg 0 shows instant power', () => {
        set('workout', {intervals: [{duration: 60, steps: [{duration: 60, power: 1, poweravg: 0}]}]});
        set('intervalIndex', 0);
        expect(pw.window).toBe(0);
        set('power', 523);
        expect(values.at(-1)).toBe(523);
    });
});
});
