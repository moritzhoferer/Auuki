/**
 * @jest-environment jsdom
 */

import { xf } from '../../src/functions.js';
import { isFreeStep, leadInPhase, matchedSlope, needsCorrection, slopeCorrection,
         roadSpeed, development, gearSlope, settledPower, handoverText, freeSteps,
         wheelSpeed, learnedGear, restoreGear, backupGear, road, ergStretch, speedFollowsFlywheel,
         offersCalibration, withCalibration,
         } from '../../src/models/handover.js';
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

describe('calibration before the workout', () => {
    const workout = {meta: {name: 'Test'}, intervals: [
        {duration: 600, steps: [{duration: 600, power: 0.6}]},
        {duration: 300, steps: [{duration: 300}]},
    ]};
    const ride = {workout, rideKind: 'workout', mode: 'erg', protocol: 'ftms', trainer: true};

    test('offered in ERG for a workout with a free step, on a trainer that cannot be told the weight', () => {
        expect(offersCalibration(ride)).toBe(true);
        // FE-C and Wahoo's protocol are told the weight: nothing to learn
        expect(offersCalibration({...ride, protocol: 'fec'})).toBe(false);
        expect(offersCalibration({...ride, protocol: 'wcps'})).toBe(false);
        expect(offersCalibration({...ride, trainer: false})).toBe(false);
        expect(offersCalibration({...ride, mode: 'sim'})).toBe(false);
        expect(offersCalibration({...ride, rideKind: 'free'})).toBe(false);
        expect(offersCalibration({...ride, workout: {intervals: [workout.intervals[0]]}})).toBe(false);
        // no power step at all: no handover to calibrate
        expect(offersCalibration({...ride, workout: {intervals: [workout.intervals[1]]}})).toBe(false);
    });

    test('45 s ERG at 50 % FTP, then 45 s free, in front of the workout, once', () => {
        const calibrated = withCalibration(workout);
        // two intervals: each counts down on its own, and the free part shows as the next one
        expect(calibrated.intervals.length).toBe(4);
        const [erg, free] = calibrated.intervals.slice(0, 2);
        expect(erg).toMatchObject({duration: 45, steps: [{duration: 45, power: 0.5}]});
        expect(isFreeStep(erg.steps[0])).toBe(false);
        expect(free).toMatchObject({duration: 45, steps: [{duration: 45}]});
        expect(isFreeStep(free.steps[0])).toBe(true);
        expect(calibrated.intervals.slice(2)).toEqual(workout.intervals);
        expect(calibrated.meta).toEqual(workout.meta);
        expect(withCalibration(calibrated)).toBe(calibrated);
        // the workout chosen stays as it was
        expect(workout.intervals.length).toBe(2);
    });
});

describe('lead-in phases', () => {
    test('10 to 6 s: the cue, 5 to 1 s: steady on the slope', () => {
        expect(leadInPhase(11)).toBe('none');
        expect(leadInPhase(10)).toBe('gear');
        expect(leadInPhase(6)).toBe('gear');
        expect(leadInPhase(5)).toBe('steady');
        expect(leadInPhase(1)).toBe('steady');
        expect(leadInPhase(0)).toBe('none');
    });

    test('the cue fits one line', () => {
        expect(handoverText('gear', 12)).toBe('◆ Free in 12 s · keep your gear');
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

    test('the wheel speed is cadence × gear, never without either', () => {
        expect(wheelSpeed({gear: light, cadence: 84}) * 3.6).toBeCloseTo(kmh(light, 84), 5);
        expect(wheelSpeed({gear: light, cadence: 0})).toBeNull();
        expect(wheelSpeed({gear: null, cadence: 84})).toBeNull();
        expect(wheelSpeed({gear: 40, cadence: 84})).toBeNull();
    });

    test('the gear from the seconds on one slope, once the trainer settled', () => {
        const second = (rpm, slope = 3) => ({power: roadPower(slope, kmh(light, rpm)), cadence: rpm, slope});
        const settling = [second(110), second(100), second(95)];
        expect(learnedGear([...settling, second(90), second(90), second(91)], 75)).toBeNull();
        expect(learnedGear([...settling, second(90), second(92), second(91), second(90)], 75)).toBeCloseTo(light, 1);
        // a shift within the seconds: no gear from them
        const shifted = {...second(90), power: roadPower(3, kmh(light * 1.2, 90))};
        expect(learnedGear([...settling, second(90), second(90), shifted, shifted], 75)).toBeNull();
    });

    test('the gear is kept per trainer, only a plausible one', () => {
        localStorage.clear();
        expect(restoreGear('trainer-a')).toBeNull();
        backupGear('trainer-a', 4.22);
        backupGear('trainer-a', 30);
        expect(restoreGear('trainer-a')).toBe(4.22);
        expect(restoreGear('trainer-b')).toBeNull();
        localStorage.clear();
    });
});

describe('a trainer speed in ERG: the flywheel or made from power', () => {
    const steady = (power, kmh) => Array.from({length: 6}, () => ({power, speed: kmh / 3.6}));

    test('a steady stretch: power and speed hold for 6 s', () => {
        expect(ergStretch(steady(130, 26))).toEqual({power: 130, speed: expect.closeTo(26 / 3.6, 5)});
        expect(ergStretch([...steady(130, 26).slice(1), {power: 160, speed: 26 / 3.6}])).toBeNull();
        expect(ergStretch([...steady(130, 26).slice(1), {power: 130, speed: 28 / 3.6}])).toBeNull();
        expect(ergStretch(steady(130, 26).slice(1))).toBeNull();
    });

    test('two speeds no road gives for two powers: the flywheel', () => {
        const pair = (a, b) => speedFollowsFlywheel([{power: a[0], speed: a[1]}, {power: b[0], speed: b[1]}]);
        // the same power at another speed
        expect(pair([130, 26], [131, 18])).toBe(true);
        // more power at the same speed: shifted down
        expect(pair([140, 26], [172, 26])).toBe(true);
        // more power at less speed
        expect(pair([140, 26], [160, 24])).toBe(true);
        // made from power: a little more speed for more power, as on any road
        expect(pair([130, 26], [131, 25.5])).toBe(false);
        expect(pair([130, 26], [200, 31])).toBe(false);
        expect(pair([80, 20], [120, 24.5])).toBe(false);
    });

    test('the warm-up of the 20-minute FTP test: learned whether the rider shifts or not', () => {
        // 250 W FTP: ramp, endurance, fast pedalling at 100 rpm, easy; 6 s each a stretch
        const powers = [113, 125, 138, 150, 163, 163, 169, 138, 169, 138];
        const made = powers.map(p => ({power: p, speed: roadSpeed({power: p, grade: 0, weight: 75})}));
        expect(speedFollowsFlywheel(made)).toBe(false);
        // the same gear at 90 rpm, 100 rpm in fast pedalling, 85 rpm easy
        const cadences = [90, 90, 90, 90, 90, 90, 100, 85, 100, 85];
        expect(speedFollowsFlywheel(powers.map((p, i) => ({power: p, speed: 0.05 * cadences[i]})))).toBe(true);
        // shifted down for fast pedalling: the speed stays
        expect(speedFollowsFlywheel(powers.map(p => ({power: p, speed: 7})))).toBe(true);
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
            xf.dispatch('watch:elapsed', 0);
            xf.dispatch('handover:tick', s);
        }
    };

    beforeAll(() => {
        xf.sub('handover:mode',       x => modes.push(x));
        // the db keeps the slope sent, and tells
        xf.sub('ui:slope-target-set', x => { slopes.push(x); set({slopeTarget: x}); });
        xf.sub('handover:cue',        x => cues.push(x));
    });

    beforeEach(() => {
        localStorage.clear();
        modes = []; slopes = []; cues = [];
        xf.dispatch('watch:stopped');
        modes = []; cues = [];
        set({mode: 'erg', weight: 75, power1s: 200, cadence: 0, slopeTarget: 0, sources: {}});
        xf.dispatch('ble:controllable:disconnected');
        // stopping and disconnecting keep the trainer's gear and road: a fresh trainer each test
        localStorage.clear();
        xf.dispatch('ble:controllable:connected', 'trainer-a');
        xf.dispatch('ble:controllable:speed', 30 / 3.6);
    });

    test('ERG holds until −5 s, then the matched slope; the free step changes nothing', () => {
        xf.dispatch('handover:step', {step: {duration: 300, power: 0.8}, next: {duration: 1200, power: 0}});
        ride(20, 6);
        expect(modes).toEqual([]);
        expect(cues.at(-1)).toEqual({phase: 'gear', seconds: 6});

        ride(5, 5);
        expect(modes).toEqual(['sim']);
        expect(slopes.at(-1)).toBe(matchedSlope({power: 200, speed: 30 / 3.6, weight: 75}));
        expect(cues.at(-1)).toEqual({phase: 'steady', seconds: 5});

        ride(4, 1);
        const count = slopes.length;
        xf.dispatch('handover:step', {step: {duration: 1200, power: 0}, next: {duration: 600, power: 0.5}});
        expect(modes).toEqual(['sim']);
        expect(slopes.length).toBe(count);
        expect(cues.at(-1)).toEqual({phase: 'free', seconds: 0});
    });

    test('within ±10 % at −4 s: no correction', () => {
        xf.dispatch('handover:step', {step: {duration: 300, power: 0.8}, next: {duration: 1200, power: 0}});
        ride(10, 5);
        ride(4, 1, 210);
        expect(slopes.length).toBe(1);
    });

    test('no gear yet, off by more than 10 %: corrections at −3 and −1 s', () => {
        xf.dispatch('handover:step', {step: {duration: 300, power: 0.8}, next: {duration: 1200, power: 0}});
        ride(10, 5);
        ride(4, 4, 250);
        expect(slopes.length).toBe(1);
        ride(3, 3, 250);
        expect(slopes.length).toBe(2);
        expect(slopes[1]).toBeLessThan(slopes[0]);
        ride(2, 2, 250);
        expect(slopes.length).toBe(2);
        ride(1, 1, 250);
        expect(slopes.length).toBe(3);
        expect(slopes[2]).toBeLessThan(slopes[1]);
    });

    test('on the corrected slope within ±10 % at −1 s: no second correction', () => {
        // the trainer's road gives 40 W more than the app's at the speed it reports
        const trainer = (slope) => roadPower(slope, 30) + 40;
        xf.dispatch('handover:step', {step: {duration: 300, power: 0.8}, next: {duration: 1200, power: 0}});
        ride(10, 5);
        ride(4, 1, trainer);
        expect(slopes.length).toBe(2);
        expect(Math.abs(trainer(slopes.at(-1)) - 200)).toBeLessThan(20);
    });

    test('the rider sets the slope in the lead-in: no correction over it', () => {
        xf.dispatch('handover:step', {step: {duration: 300, power: 0.8}, next: {duration: 1200, power: 0}});
        ride(10, 5);
        xf.dispatch('ui:slope-target-inc');
        const count = slopes.length;
        ride(4, 1, 260);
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
        ride(5, 5);
        xf.dispatch('ble:controllable:speed', 30 / 3.6);
        ride(4, 1, 250);
        expect(slopes).toEqual([0]);
    });

    test('no gear yet, a trainer that reports a speed made from power: the gear corrects the slope', () => {
        // ERG at 192 W in 36-24 at 84 rpm, the trainer says 33 km/h: the matched slope is a flat road
        const light = 36 / 24 * 2.1;
        const wheel = (rpm) => light * rpm / 60 * 3.6;
        xf.dispatch('ble:controllable:speed', 33 / 3.6);
        set({cadence: 84});
        xf.dispatch('handover:step', {step: {duration: 90, power: 0.65}, next: {duration: 60, power: 0}});
        ride(10, 6, 192);
        ride(5, 5, 192);
        const flat = slopes.at(-1);
        expect(Math.abs(flat)).toBeLessThan(1);

        // the rider spins out: high cadence, little power on that slope in that gear
        set({cadence: 116});
        ride(4, 3, roadPower(flat, wheel(116)));
        const corrected = slopes.at(-1);
        expect(slopes.length).toBe(2);
        expect(corrected).toBeGreaterThan(3.5);
        // back at 84 rpm on it, the ERG power again: no second correction
        set({cadence: 84});
        ride(2, 1, (slope) => roadPower(slope, wheel(84)));
        expect(slopes.length).toBe(2);
        expect(Math.abs(roadPower(corrected, wheel(84)) - 192)).toBeLessThan(10);
    });

    test('a trainer that eases into the slope: the power it settles at counts', () => {
        expect(settledPower([150, 120, 105])).toBeCloseTo(90, 0);
        expect(settledPower([150, 120, 125])).toBe(125);  // not settling: the last second
        expect(settledPower([100, 100, 100])).toBe(100);
        expect(settledPower([90])).toBe(90);
    });

    test('no gear and no trainer speed but cadence: the gear corrects the flat road', () => {
        const light = 36 / 24 * 2.1;
        xf.dispatch('ble:controllable:speed', 0);
        set({cadence: 84});
        xf.dispatch('handover:step', {step: {duration: 90, power: 0.65}, next: {duration: 60, power: 0}});
        ride(5, 5, 192);
        expect(slopes).toEqual([0]);
        set({cadence: 116});
        ride(4, 3, roadPower(0, light * 116 / 60 * 3.6));
        expect(slopes.length).toBe(2);
        expect(slopes[1]).toBeGreaterThan(3);
    });

    // the ride of 2026-12-17: ERG at 194 W, 88 rpm, the trainer reports the flat-road speed of
    // that power (31 km/h); the rider rode the free steps at about 4.2 m per crank turn
    const gear = 4.22;
    const wheelKmh = (rpm, metres = gear) => metres * rpm / 60 * 3.6;
    // a free step on 3.1 % at 90 rpm: the trainer gives what the road asks at the wheel speed
    // the trainer told the mass (FE-C): its road is the one sent
    const connect = (protocol) => {
        xf.dispatch('ble:controllable:disconnected');
        xf.dispatch('ble:controllable:protocol', protocol);
        xf.dispatch('ble:controllable:connected', 'trainer-a');
    };

    const rideFree = (seconds, rpm = 90, slope = 3.1) => {
        set({cadence: rpm});
        xf.dispatch('ui:slope-target-set', slope);
        for(let s = 0; s < seconds; s++) {
            set({power1s: roadPower(slope, wheelKmh(rpm))});
            xf.dispatch('watch:elapsed', 0);
        }
    };

    test('the gear is learned on a slope, and kept for the trainer', () => {
        set({mode: 'sim'});
        rideFree(10);
        expect(restoreGear('trainer-a')).toBeCloseTo(gear, 1);
        set({mode: 'erg'});
    });

    test('in ERG nothing is learned: the power says nothing about the gear', () => {
        set({cadence: 88});
        xf.dispatch('handover:step', {step: {duration: 300, power: 0.8}, next: {duration: 600, power: 0.6}});
        ride(30, 1, 194);
        expect(restoreGear('trainer-a')).toBeNull();
    });

    test('with a gear: straight to the slope that holds the ERG power at the wheel speed, no ramp', () => {
        backupGear('trainer-a', gear);
        connect('fec');
        xf.dispatch('ble:controllable:speed', 31 / 3.6);   // made from power: ignored
        set({cadence: 88});
        xf.dispatch('handover:step', {step: {duration: 90, power: 0.65}, next: {duration: 60, power: 0}});
        ride(10, 6, 194);
        ride(5, 5, 194);
        expect(modes).toEqual(['sim']);
        const slope = slopes.at(-1);
        expect(slope).toBe(matchedSlope({power: 194, speed: wheelKmh(88) / 3.6, weight: 75}));
        // 2.2 % at 22.3 km/h, where the ERG power holds: not a flat road to spin out on
        expect(slope).toBeCloseTo(2.2, 1);
        expect(Math.abs(roadPower(slope, wheelKmh(88)) - 194)).toBeLessThan(194 * 0.03);
        // the rider is in that gear: the power holds on the slope, and it stays
        ride(4, 1, (slope) => roadPower(slope, wheelKmh(88)));
        expect(slopes).toEqual([slope]);
    });

    test('a gear saved from another ride, another gear ridden: corrected from power and cadence', () => {
        // the Kickr Core of 2026-12-18, first switch: 5.7 m saved, 2.6 m ridden, 81 rpm at 130 W
        const ridden = (kmh) => (slope) => roadPower(slope, kmh);
        backupGear('trainer-a', 5.7);
        connect('fec');
        const kmh = 2.6 * 81 / 60 * 3.6;
        set({cadence: 81});
        xf.dispatch('handover:step', {step: {duration: 60, power: 0.5}, next: {duration: 60, power: 0}});
        ride(5, 5, 130);
        expect(slopes.at(-1)).toBe(matchedSlope({power: 130, speed: 5.7 * 81 / 60, weight: 75}));
        expect(ridden(kmh)(slopes.at(-1))).toBeLessThan(130 * 0.5);
        // −3 s: the power on that slope at 81 rpm is the 2.6 m gear, the slope for it
        ride(4, 3, ridden(kmh));
        expect(slopes.length).toBe(2);
        expect(Math.abs(ridden(kmh)(slopes.at(-1)) - 130)).toBeLessThan(130 * 0.05);
        ride(2, 1, ridden(kmh));
        expect(slopes.length).toBe(2);
    });

    test('the gear of the free step before carries to the next switch', () => {
        xf.dispatch('handover:step', {step: {duration: 60, power: 0}, next: {duration: 90, power: 0.65}});
        rideFree(20, 90, 3.1);
        xf.dispatch('handover:step', {step: {duration: 90, power: 0.65}, next: {duration: 60, power: 0}});
        set({cadence: 88});
        ride(20, 5, 194);
        expect(Math.abs(roadPower(slopes.at(-1), wheelKmh(88)) - 194)).toBeLessThan(194 * 0.03);
    });

    // the Kickr Core over FTMS: the road it is sent, with its own 68 kg from the Wahoo app
    const kickr = (slope, kmh) => {
        const v = kmh / 3.6;
        return v * 68 * road.g * (road.crr + slope / 100) + road.wind * v ** 3;
    };

    test('FTMS, its mass not known yet: switch at the cue, the power on the slope gives the mass', () => {
        // the second switch of 2026-12-19: 130 W at 18.6 km/h, the slope for 83 kg left 102 W
        const switches = [];
        xf.sub('handover:switch', x => switches.push(x));
        connect('ftms');
        xf.dispatch('ble:controllable:speedReal', true);
        xf.dispatch('ble:controllable:speed', 18.6 / 3.6);
        set({cadence: 86});
        xf.dispatch('handover:step', {step: {duration: 60, power: 0.5}, next: {duration: 60, power: 0}});
        ride(11, 11, 130);
        expect(modes).toEqual([]);
        ride(10, 10, 130);
        expect(modes).toEqual(['sim']);
        const first = slopes.at(-1);
        expect(first).toBe(matchedSlope({power: 130, speed: 18.6 / 3.6, weight: 75}));
        expect(kickr(first, 18.6)).toBeLessThan(130 * 0.9);
        // settling: nothing to tell from the first seconds
        ride(9, 6, (slope) => kickr(slope, 18.6));
        expect(slopes.length).toBe(1);
        // −5 s: the power gives 68 kg, and the slope for it lands before the free step
        ride(5, 5, (slope) => kickr(slope, 18.6));
        expect(slopes.length).toBe(2);
        expect(Math.abs(kickr(slopes.at(-1), 18.6) - 130)).toBeLessThan(130 * 0.02);
        expect(switches.at(-1)).toMatchObject({source: 'correction'});
        expect(switches.at(-1).mass).toBeCloseTo(68, 0);
        ride(4, 1, (slope) => kickr(slope, 18.6));
        expect(slopes.length).toBe(2);
    });

    test('FTMS: the mass is learned on a slope and the next switch matches it straight away', () => {
        const masses = [];
        xf.sub('handover:mass', x => masses.push(x));
        connect('ftms');
        expect(masses.at(-1)).toEqual({mass: 83, known: false, protocol: 'ftms'});
        xf.dispatch('ble:controllable:speedReal', true);
        // the first free minute of 2026-12-19: 3.6 % at 15 km/h
        set({mode: 'sim', cadence: 86});
        xf.dispatch('ui:slope-target-set', 3.6);
        xf.dispatch('ble:controllable:speed', 15 / 3.6);
        for(let s = 0; s < 30; s++) {
            set({power1s: kickr(3.6, 15)});
            xf.dispatch('watch:elapsed', 0);
        }
        set({mode: 'erg'});
        expect(masses.at(-1).known).toBe(true);
        expect(masses.at(-1).mass).toBeCloseTo(68, 0);
        // learned for this ride, not kept: the setting may change in the trainer's own app
        expect(localStorage.getItem('trainerMass:trainer-a')).toBeNull();

        // the third switch: 130 W at 24.1 km/h, at −5 s and on the Kickr's road, nothing to correct
        slopes = []; modes = [];
        xf.dispatch('ble:controllable:speed', 24.1 / 3.6);
        xf.dispatch('handover:step', {step: {duration: 90, power: 0.5}, next: {duration: 60, power: 0}});
        ride(10, 6, 130);
        expect(modes).toEqual([]);
        ride(5, 5, 130);
        expect(modes).toEqual(['sim']);
        ride(4, 1, (slope) => kickr(slope, 24.1));
        expect(slopes.length).toBe(1);
        expect(Math.abs(kickr(slopes[0], 24.1) - 130)).toBeLessThan(130 * 0.02);
    });

    test('FTMS: a new workout or a reconnect starts with the mass not known', () => {
        const masses = [];
        xf.sub('handover:mass', x => masses.push(x));
        localStorage.setItem('trainerMass:trainer-a', JSON.stringify({n: 30, xx: 1, xy: 68}));
        const learn = () => {
            set({mode: 'sim', cadence: 86});
            xf.dispatch('ui:slope-target-set', 3.6);
            xf.dispatch('ble:controllable:speed', 15 / 3.6);
            for(let s = 0; s < 30; s++) {
                set({power1s: kickr(3.6, 15)});
                xf.dispatch('watch:elapsed', 0);
            }
            set({mode: 'erg'});
            expect(masses.at(-1).known).toBe(true);
        };
        // a mass saved by an earlier version is dropped
        connect('ftms');
        expect(localStorage.getItem('trainerMass:trainer-a')).toBeNull();
        expect(masses.at(-1)).toEqual({mass: 83, known: false, protocol: 'ftms'});
        learn();
        xf.dispatch('workout:started');
        expect(masses.at(-1)).toEqual({mass: 83, known: false, protocol: 'ftms'});
        learn();
        connect('ftms');
        expect(masses.at(-1)).toEqual({mass: 83, known: false, protocol: 'ftms'});
    });

    test('FTMS, nothing learned yet: the switch on the trainer\'s speed is corrected from its mass', () => {
        // like the first switch of 2026-12-20: no flywheel, no gear, 130 W at 21.2 km/h; the
        // slope for the 83 kg told leaves the Kickr's 68 kg light
        const switches = [];
        xf.sub('handover:switch', x => switches.push(x));
        connect('ftms');
        set({cadence: 76});
        xf.dispatch('ble:controllable:speed', 21.2 / 3.6);
        xf.dispatch('handover:step', {step: {duration: 60, power: 0.5}, next: {duration: 60, power: 0}});
        ride(11, 11, 130);
        ride(10, 10, 130);
        expect(switches.at(-1)).toMatchObject({source: 'trainer-speed'});
        expect(kickr(slopes.at(-1), 21.2)).toBeLessThan(130 * 0.95);
        ride(9, 6, (slope) => kickr(slope, 21.2));
        expect(slopes.length).toBe(1);
        // −5 s: the power gives 68 kg, and the slope for it
        ride(5, 5, (slope) => kickr(slope, 21.2));
        expect(slopes.length).toBe(2);
        expect(Math.abs(kickr(slopes.at(-1), 21.2) - 130)).toBeLessThan(130 * 0.02);
        expect(switches.at(-1)).toMatchObject({source: 'correction'});
        expect(switches.at(-1).mass).toBeCloseTo(68, 0);
        ride(4, 1, (slope) => kickr(slope, 21.2));
        expect(slopes.length).toBe(2);
    });

    test('FE-C is told the mass: nothing to learn, the switch at −5 s', () => {
        const masses = [];
        xf.sub('handover:mass', x => masses.push(x));
        connect('fec');
        expect(masses.at(-1)).toEqual({mass: 83, known: true, protocol: 'fec'});
        xf.dispatch('ble:controllable:speedReal', true);
        set({mode: 'sim', cadence: 86});
        xf.dispatch('ui:slope-target-set', 3.6);
        xf.dispatch('ble:controllable:speed', 15 / 3.6);
        for(let s = 0; s < 30; s++) {
            set({power1s: roadPower(3.6, 15)});
            xf.dispatch('watch:elapsed', 0);
        }
        set({mode: 'erg'});
        expect(localStorage.getItem('trainerMass:trainer-a')).toBeNull();
        slopes = []; modes = [];
        xf.dispatch('handover:step', {step: {duration: 90, power: 0.5}, next: {duration: 60, power: 0}});
        ride(10, 6, 130);
        expect(modes).toEqual([]);
        ride(5, 5, 130);
        expect(modes).toEqual(['sim']);
    });

    test('a trainer that says its speed is the flywheel (FE-C): that speed, every gear', () => {
        // the trainer log of 2026-12-17: 120 W in ERG, the FE-C speed follows each shift
        connect('fec');
        xf.dispatch('ble:controllable:speedReal', true);
        for(const [kmh, rpm] of [[19.5, 60], [27.6, 69], [37.3, 71]]) {
            slopes = []; modes = [];
            xf.dispatch('ble:controllable:speed', kmh / 3.6);
            set({cadence: rpm});
            xf.dispatch('handover:step', {step: {duration: 90, power: 0.5}, next: {duration: 60, power: 0}});
            ride(5, 5, 120);
            expect(slopes).toEqual([matchedSlope({power: 120, speed: kmh / 3.6, weight: 75})]);
            // straight to it, no correction after
            ride(4, 1, 90);
            expect(slopes.length).toBe(1);
            xf.dispatch('watch:stopped');
        }
        // a big gear at 120 W is a descent, a light one a climb: the same resistance either way
        expect(matchedSlope({power: 120, speed: 37.3 / 3.6, weight: 75})).toBeLessThan(0);
        expect(matchedSlope({power: 120, speed: 19.5 / 3.6, weight: 75})).toBeGreaterThan(0);
    });

    test('a trainer speed made from power is not taken as the wheel', () => {
        xf.dispatch('ble:controllable:speedReal', false);
        xf.dispatch('ble:controllable:speed', 31 / 3.6);
        set({cadence: 88});
        backupGear('trainer-a', gear);
        xf.dispatch('ble:controllable:disconnected');
        xf.dispatch('ble:controllable:connected', 'trainer-a');
        xf.dispatch('handover:step', {step: {duration: 90, power: 0.65}, next: {duration: 60, power: 0}});
        ride(5, 5, 194);
        expect(slopes.at(-1)).toBe(matchedSlope({power: 194, speed: wheelKmh(88) / 3.6, weight: 75}));
    });

    test('a speed that follows the gear in ERG is the flywheel: the Kickr Core of 2026-12-18', () => {
        // FTMS has no flag for it. In ERG at 130 W the speed was 26 km/h, then 18 after a shift.
        const flags = [];
        xf.sub('handover:flywheel', x => flags.push(x));
        xf.dispatch('ble:controllable:speedReal', false);
        backupGear('trainer-a', 6);
        xf.dispatch('ble:controllable:disconnected');
        xf.dispatch('ble:controllable:connected', 'trainer-a');
        set({cadence: 89});
        const erg = (kmh, seconds) => {
            xf.dispatch('ble:controllable:speed', kmh / 3.6);
            for(let s = 0; s < seconds; s++) { set({power1s: 130}); xf.dispatch('watch:elapsed', 0); }
        };
        erg(26, 30);
        expect(flags.at(-1)).toBe(false);
        erg(18.6, 12);
        expect(flags.at(-1)).toBe(true);
        expect(localStorage.getItem('handoverFlywheel:trainer-a')).toBe('1');

        // the switch takes the real 18.6 km/h, not the 6 m gear of the last free step (33 km/h)
        xf.dispatch('handover:step', {step: {duration: 60, power: 0.5}, next: {duration: 60, power: 0}});
        ride(5, 5, 130);
        expect(slopes.at(-1)).toBe(matchedSlope({power: 130, speed: 18.6 / 3.6, weight: 75}));
    });

    test('a wheel speed sensor is the wheel speed', () => {
        set({sources: {virtualState: 'speed'}, speed: 22 / 3.6, cadence: 88});
        xf.dispatch('handover:step', {step: {duration: 90, power: 0.65}, next: {duration: 60, power: 0}});
        ride(5, 5, 194);
        expect(slopes.at(-1)).toBe(matchedSlope({power: 194, speed: 22 / 3.6, weight: 75}));
    });

    test('a short step before: switch at once, no correction', () => {
        xf.dispatch('handover:step', {step: {duration: 4, power: 0.8}, next: {duration: 300, power: 0}});
        expect(modes).toEqual(['sim']);
        ride(3, 1, 260);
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
