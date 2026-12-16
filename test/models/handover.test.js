/**
 * @jest-environment jsdom
 */

import { xf } from '../../src/functions.js';
import { isFreeStep, leadInPhase, matchedSlope, needsCorrection, slopeCorrection,
         roadSpeed, development, gearSlope, settledPower, handoverText, freeSteps, restoreOffset, backupOffset, road, } from '../../src/models/handover.js';
import { Handover } from '../../src/handover.js';
import { windResistance } from '../../src/physics.js';

// the power the road model gives at this slope and speed, the inverse of matchedSlope
function roadPower(slope, kmh, weight = 75) {
    const v = kmh / 3.6;
    return v * (weight + road.equipment) * road.g * (road.crr + slope / 100) + road.wind * v ** 3;
}

describe('free steps', () => {
    test('a step without power, or led by another measure, is free', () => {
        expect(isFreeStep({duration: 300, power: 0})).toBe(true);
        expect(isFreeStep({duration: 300})).toBe(true);
        expect(isFreeStep({duration: 300, power: 0.8, primary: 'heartRate'})).toBe(true);
        expect(isFreeStep({duration: 300, power: 0.8})).toBe(false);
        expect(isFreeStep({duration: 300, power: 0.8, primary: 'power'})).toBe(false);
        expect(isFreeStep(undefined)).toBe(false);
    });

    test('a workout: count and time of its free steps', () => {
        const workout = {intervals: [
            {steps: [{duration: 600, power: 0.6}]},
            {steps: [{duration: 300, power: 0}, {duration: 600, power: 0.5}]},
            {steps: [{duration: 1200, power: 0}]},
        ]};
        expect(freeSteps(workout)).toEqual({count: 2, duration: 1500, all: false});
        expect(freeSteps({intervals: [{steps: [{duration: 60, power: 0}]}]}).all).toBe(true);
        expect(freeSteps(undefined)).toEqual({count: 0, duration: 0, all: false});
    });
});

describe('lead-in phases', () => {
    test('15 to 9 s: choose a gear, 8 to 1 s: steady on the slope', () => {
        expect(leadInPhase(20)).toBe('none');
        expect(leadInPhase(15)).toBe('gear');
        expect(leadInPhase(9)).toBe('gear');
        expect(leadInPhase(8)).toBe('steady');
        expect(leadInPhase(1)).toBe('steady');
        expect(leadInPhase(0)).toBe('none');
    });

    test('the cue fits one line', () => {
        expect(handoverText('gear', 12)).toBe('◆ Free in 12 s · shift now');
        expect(handoverText('steady', 6)).toBe('◆ Free in 6 s · ride steady');
        expect(handoverText('free', 0)).toBe('◆ Free · your pace');
        expect(handoverText('none', 0)).toBe('');
    });
});

describe('matched slope', () => {
    test('the slope at which this power at this speed stays the same', () => {
        for(const [power, kmh] of [[200, 30], [150, 25], [300, 28], [250, 20]]) {
            const slope = matchedSlope({power, speed: kmh / 3.6, weight: 75});
            // rounded to 0.1 %: within a few watts
            expect(Math.abs(roadPower(slope, kmh) - power)).toBeLessThan(power * 0.03);
        }
    });

    test('an easy gear at speed is a slight downhill, a big gear at low speed a climb', () => {
        expect(matchedSlope({power: 150, speed: 32 / 3.6, weight: 75})).toBeLessThan(0);
        expect(matchedSlope({power: 250, speed: 15 / 3.6, weight: 75})).toBeGreaterThan(4);
    });

    test('no speed or no power: no slope (the caller rides a flat road)', () => {
        expect(matchedSlope({power: 200, speed: 0, weight: 75})).toBe(null);
        expect(matchedSlope({power: 0, speed: 30 / 3.6, weight: 75})).toBe(null);
    });

    test('the remembered offset is added', () => {
        const base = matchedSlope({power: 200, speed: 25 / 3.6, weight: 75});
        expect(matchedSlope({power: 200, speed: 25 / 3.6, weight: 75, offset: -1})).toBeCloseTo(base - 1, 5);
    });
});

describe('correction', () => {
    test('only beyond ±10 %, about one gear', () => {
        expect(needsCorrection(215, 200)).toBe(false);
        expect(needsCorrection(185, 200)).toBe(false);
        expect(needsCorrection(225, 200)).toBe(true);
        expect(needsCorrection(170, 200)).toBe(true);
    });

    test('the slope change that brings the measured power back', () => {
        const slope = matchedSlope({power: 200, speed: 25 / 3.6, weight: 75});
        const measured = roadPower(slope, 25) + 40;      // the trainer gives 40 W more
        const delta = slopeCorrection({measured, expected: 200, speed: 25 / 3.6, weight: 75});
        expect(delta).toBeLessThan(0);
        expect(Math.abs(roadPower(slope + delta, 25) + 40 - 200)).toBeLessThan(5);
    });

    test('the offset is remembered and limited', () => {
        localStorage.clear();
        expect(restoreOffset('trainer-a')).toBe(0);
        backupOffset('trainer-a', -1.24);
        expect(restoreOffset('trainer-a')).toBe(-1.2);
        backupOffset('trainer-a', 12);
        expect(restoreOffset('trainer-a')).toBe(5);
        expect(restoreOffset('trainer-b')).toBe(0);
        localStorage.clear();
    });
});

describe('gear from power and cadence', () => {
    // 36-24 on a 2.1 m tyre: 3.15 m per crank turn
    const light = 36 / 24 * 2.1;
    const kmh = (metres, rpm) => metres * rpm / 60 * 3.6;

    test('the speed at which a power holds on a slope, the inverse of the road power', () => {
        expect(roadSpeed({power: roadPower(0, 16), grade: 0, weight: 75}) * 3.6).toBeCloseTo(16, 1);
        expect(roadSpeed({power: roadPower(4, 16), grade: 4, weight: 75}) * 3.6).toBeCloseTo(16, 1);
        expect(roadSpeed({power: roadPower(-3, 40), grade: -3, weight: 75}) * 3.6).toBeCloseTo(40, 1);
        expect(roadSpeed({power: 0, grade: 0})).toBeNull();
    });

    test('the metres per crank turn from power and cadence on a known slope', () => {
        // spun out on a flat road in 36-24 at 116 rpm
        const power = roadPower(0, kmh(light, 116));
        expect(development({power, cadence: 116, grade: 0, weight: 75})).toBeCloseTo(light, 2);
        expect(development({power, cadence: 0, grade: 0, weight: 75})).toBeNull();
    });

    test('the slope that holds the ERG power at the ERG cadence in that gear', () => {
        const grade = gearSlope({power: 192, cadence: 84, development: light, weight: 75});
        // about 4 % in 36-24 at 84 rpm, 15.9 km/h
        expect(grade).toBeGreaterThan(3.5);
        expect(grade).toBeLessThan(4.5);
        expect(Math.abs(roadPower(grade, kmh(light, 84)) - 192)).toBeLessThan(5);
        expect(gearSlope({power: 192, cadence: 84, development: 0})).toBeNull();
    });
});

describe('handover', () => {
    const handover = new Handover();
    let modes, slopes, cues;

    const set = (values) => {
        for(const [prop, value] of Object.entries(values)) xf.dispatch(`db:${prop}`, {[prop]: value});
    };
    // the timer: seconds left in the step, then the next step. power: watts, or the watts
    // the trainer gives on the last slope sent
    const ride = (from, to, power = 200) => {
        for(let s = from; s >= to; s--) {
            set({power1s: typeof power === 'function' ? power(slopes.at(-1)) : power});
            xf.dispatch('handover:tick', s);
        }
    };

    beforeAll(() => {
        xf.sub('handover:mode',       x => modes.push(x));
        xf.sub('ui:slope-target-set', x => slopes.push(x));
        xf.sub('handover:cue',        x => cues.push(x));
    });

    beforeEach(() => {
        localStorage.clear();
        modes = []; slopes = []; cues = [];
        xf.dispatch('watch:stopped');
        modes = []; cues = [];
        set({mode: 'erg', weight: 75, power1s: 200});
        xf.dispatch('ble:controllable:connected', 'trainer-a');
        xf.dispatch('ble:controllable:speed', 30 / 3.6);
    });

    test('ERG holds until −8 s, then the matched slope; the free step changes nothing', () => {
        xf.dispatch('handover:step', {step: {duration: 300, power: 0.8}, next: {duration: 1200, power: 0}});
        ride(20, 9);
        expect(modes).toEqual([]);
        expect(cues.at(-1)).toEqual({phase: 'gear', seconds: 9});

        ride(8, 8);
        expect(modes).toEqual(['sim']);
        expect(slopes.at(-1)).toBe(matchedSlope({power: 200, speed: 30 / 3.6, weight: 75}));
        expect(cues.at(-1)).toEqual({phase: 'steady', seconds: 8});

        ride(7, 1);
        const count = slopes.length;
        xf.dispatch('handover:step', {step: {duration: 1200, power: 0}, next: {duration: 600, power: 0.5}});
        expect(modes).toEqual(['sim']);
        expect(slopes.length).toBe(count);
        expect(cues.at(-1)).toEqual({phase: 'free', seconds: 0});
    });

    test('within ±10 % at −4 s: no correction', () => {
        xf.dispatch('handover:step', {step: {duration: 300, power: 0.8}, next: {duration: 1200, power: 0}});
        ride(10, 8);
        ride(7, 1, 210);
        expect(slopes.length).toBe(1);
        expect(restoreOffset('trainer-a')).toBe(0);
    });

    test('off by more than 10 %: corrections at −4 and −1 s, remembered for the next handover', () => {
        xf.dispatch('handover:step', {step: {duration: 300, power: 0.8}, next: {duration: 1200, power: 0}});
        ride(10, 8);
        ride(7, 5, 250);
        expect(slopes.length).toBe(1);
        ride(4, 4, 250);
        expect(slopes.length).toBe(2);
        expect(slopes[1]).toBeLessThan(slopes[0]);
        ride(3, 2, 250);
        expect(slopes.length).toBe(2);
        ride(1, 1, 250);
        expect(slopes.length).toBe(3);
        expect(slopes[2]).toBeLessThan(slopes[1]);
        expect(restoreOffset('trainer-a')).toBeCloseTo(slopes[2] - slopes[0], 1);
    });

    test('on the corrected slope within ±10 % at −1 s: no second correction', () => {
        // the trainer's road gives 40 W more than the app's at the speed it reports
        const trainer = (slope) => roadPower(slope, 30) + 40;
        xf.dispatch('handover:step', {step: {duration: 300, power: 0.8}, next: {duration: 1200, power: 0}});
        ride(10, 8);
        ride(7, 1, trainer);
        expect(slopes.length).toBe(2);
        expect(Math.abs(trainer(slopes.at(-1)) - 200)).toBeLessThan(20);
    });

    test('the rider sets the slope in the lead-in: no correction over it', () => {
        xf.dispatch('handover:step', {step: {duration: 300, power: 0.8}, next: {duration: 1200, power: 0}});
        ride(10, 8);
        xf.dispatch('ui:slope-target-inc');
        const count = slopes.length;
        ride(7, 1, 260);
        expect(slopes.length).toBe(count);
    });

    test('back to ERG at the next power step', () => {
        xf.dispatch('handover:step', {step: {duration: 300, power: 0.8}, next: {duration: 60, power: 0}});
        ride(10, 1);
        xf.dispatch('handover:step', {step: {duration: 60, power: 0}, next: {duration: 600, power: 0.5}});
        xf.dispatch('handover:step', {step: {duration: 600, power: 0.5}, next: undefined});
        expect(modes).toEqual(['sim', null]);
    });

    test('a free first step starts flat even while pedalling', () => {
        xf.dispatch('handover:step', {step: {duration: 300, power: 0}, next: {duration: 600, power: 0.5}});
        expect(modes).toEqual(['sim']);
        expect(slopes.at(-1)).toBe(0);
    });

    test('course grades take effect at their own boundaries', () => {
        const course = {duration: 60, power: 0, slope: 3};
        xf.dispatch('handover:step', {step: {duration: 60, power: 0.8}, next: course});
        ride(15, 1);
        expect(slopes).toEqual([]);
        xf.dispatch('handover:step', {step: course});
        xf.dispatch('handover:step', {step: {...course, slope: 5}});
        expect(modes).toEqual(['sim']);
        expect(slopes).toEqual([3, 5]);
    });

    test('speed that appears late does not turn a flat fallback into a correction', () => {
        xf.dispatch('ble:controllable:speed', 0);
        xf.dispatch('handover:step', {step: {duration: 60, power: 0.8}, next: {duration: 30, power: 0}});
        ride(8, 8);
        xf.dispatch('ble:controllable:speed', 30 / 3.6);
        ride(7, 1, 250);
        expect(slopes).toEqual([0]);
        expect(restoreOffset('trainer-a')).toBe(0);
    });

    test('a trainer that reports a speed made from power: the gear corrects the slope', () => {
        // ERG at 192 W in 36-24 at 84 rpm, the trainer says 33 km/h: the matched slope is a flat road
        const light = 36 / 24 * 2.1;
        const wheel = (rpm) => light * rpm / 60 * 3.6;
        xf.dispatch('ble:controllable:speed', 33 / 3.6);
        set({cadence: 84});
        xf.dispatch('handover:step', {step: {duration: 90, power: 0.65}, next: {duration: 60, power: 0}});
        ride(10, 9, 192);
        ride(8, 8, 192);
        const flat = slopes.at(-1);
        expect(Math.abs(flat)).toBeLessThan(1);

        // the rider spins out: high cadence, little power on that slope in that gear
        set({cadence: 116});
        ride(7, 4, roadPower(flat, wheel(116)));
        const corrected = slopes.at(-1);
        expect(slopes.length).toBe(2);
        expect(corrected).toBeGreaterThan(3.5);
        // back at 84 rpm on it, the ERG power again: no second correction
        set({cadence: 84});
        ride(3, 1, (slope) => roadPower(slope, wheel(84)));
        expect(slopes.length).toBe(2);
        expect(Math.abs(roadPower(corrected, wheel(84)) - 192)).toBeLessThan(10);
        // remembered, so the next handover in this gear is right from the switch
        expect(restoreOffset('trainer-a')).toBeCloseTo(corrected - flat, 0);
    });

    test('a trainer that eases into the slope: the power it settles at counts', () => {
        expect(settledPower([150, 120, 105])).toBeCloseTo(90, 0);
        expect(settledPower([150, 120, 125])).toBe(125);  // not settling: the last second
        expect(settledPower([100, 100, 100])).toBe(100);
        expect(settledPower([90])).toBe(90);
    });

    test('no trainer speed but cadence: the gear corrects the flat road, nothing remembered', () => {
        const light = 36 / 24 * 2.1;
        xf.dispatch('ble:controllable:speed', 0);
        set({cadence: 84});
        xf.dispatch('handover:step', {step: {duration: 90, power: 0.65}, next: {duration: 60, power: 0}});
        ride(8, 8, 192);
        expect(slopes).toEqual([0]);
        set({cadence: 116});
        ride(7, 4, roadPower(0, light * 116 / 60 * 3.6));
        expect(slopes.length).toBe(2);
        expect(slopes[1]).toBeGreaterThan(3);
        expect(restoreOffset('trainer-a')).toBe(0);
    });

    test('a short step before: switch at once, no correction', () => {
        xf.dispatch('handover:step', {step: {duration: 7, power: 0.8}, next: {duration: 300, power: 0}});
        expect(modes).toEqual(['sim']);
        ride(6, 1, 260);
        expect(slopes.length).toBe(1);
    });

    test('resistance or slope chosen: no handover', () => {
        set({mode: 'sim'});
        xf.dispatch('handover:step', {step: {duration: 300, power: 0.8}, next: {duration: 300, power: 0}});
        ride(10, 1);
        xf.dispatch('handover:step', {step: {duration: 300, power: 0}, next: undefined});
        expect(modes).toEqual([]);
    });

    test('the rider leaves ERG during a free step: the trainer follows their mode', () => {
        xf.dispatch('handover:step', {step: {duration: 300, power: 0}, next: undefined});
        expect(modes).toEqual(['sim']);
        set({mode: 'resistance'});
        expect(modes).toEqual(['sim', null]);
    });

    test('stop ends the handover', () => {
        xf.dispatch('handover:step', {step: {duration: 300, power: 0}, next: undefined});
        xf.dispatch('watch:stopped');
        expect(modes).toEqual(['sim', null]);
        expect(cues.at(-1)).toEqual({phase: 'none', seconds: 0});
    });
});

describe('road model', () => {
    test('trainers get the virtual road air drag, ½ · 1.275 kg/m³ · 0.4 m²', () => {
        expect(windResistance).toBe(0.26);
        expect(road.wind).toBe(windResistance);
    });
});
