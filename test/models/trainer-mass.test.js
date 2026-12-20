/**
 * @jest-environment jsdom
 */

import { steadyStretch, massFrom, addSample, solveMass, forgetStoredMass, minSamples,
       } from '../../src/models/trainer-mass.js';

const sent = {crr: 0.004, wind: 0.26};
// a trainer on the road it is sent, with its own mass: power at this slope (%) and speed (m/s)
const trainer = (mass) => (slope, v) => v * mass * 9.81 * (sent.crr + slope / 100) + sent.wind * v ** 3;

function learn(road, points, noise = () => 0) {
    let fit = null;
    for(const [slope, kmh] of points) {
        const v = kmh / 3.6;
        fit = addSample(fit, {power: road(slope, v) + noise(), speed: v, grade: slope, ...sent});
    }
    return fit;
}

describe('trainer mass', () => {
    test('the mass an FTMS trainer rides, from steady seconds on one slope', () => {
        // the Kickr Core: its own 68 kg, whatever the app's profile says
        const fit = learn(trainer(68), Array.from({length: 30}, () => [3.6, 15]));
        expect(solveMass(fit)).toBeCloseTo(68, 1);
    });

    test('noise in the power moves it little', () => {
        let i = 0;
        const noise = () => [4, -3, 2, -5, 1, 3, -2][i++ % 7];
        const fit = learn(trainer(68), Array.from({length: 40}, (_, k) => [[3.6, 2.0][k % 2], 15 + k % 5]), noise);
        expect(Math.abs(solveMass(fit) - 68)).toBeLessThan(1.5);
    });

    test('one reading gives it: the mass behind the power at this slope and speed', () => {
        const v = 18.6 / 3.6;
        expect(massFrom({power: trainer(68)(2.0, v), speed: v, grade: 2.0, ...sent})).toBeCloseTo(68, 5);
    });

    test('too flat to tell: the mass makes too little of the power there', () => {
        const v = 30 / 3.6;
        expect(massFrom({power: trainer(68)(0.4, v), speed: v, grade: 0.4, ...sent})).toBeNull();
        const fit = learn(trainer(68), Array.from({length: 30}, () => [0.4, 30]));
        expect(fit).toBeNull();
        expect(solveMass(fit)).toBeNull();
    });

    test('not before enough steady seconds', () => {
        const fit = learn(trainer(68), Array.from({length: minSamples - 1}, () => [3, 15]));
        expect(solveMass(fit)).toBeNull();
    });

    test('a mass no rider and bike can be is no mass', () => {
        const fit = learn(trainer(250), Array.from({length: 30}, () => [3, 15]));
        expect(solveMass(fit)).toBeNull();
    });

    test('the newer seconds count more: a changed setting is followed', () => {
        let fit = learn(trainer(83), Array.from({length: 200}, () => [3, 15]));
        const v = 15 / 3.6;
        for(let i = 0; i < 600; i++) {
            fit = addSample(fit, {power: trainer(68)(3, v), speed: v, grade: 3, ...sent});
        }
        expect(Math.abs(solveMass(fit) - 68)).toBeLessThan(1);
    });

    test('a steady stretch: same slope, the wheel neither speeding up nor slowing down', () => {
        const second = (speed) => ({power: 130, cadence: 85, slope: 2, speed});
        expect(steadyStretch(Array.from({length: 6}, () => second(5)))).toEqual({power: 130, speed: 5, grade: 2});
        expect(steadyStretch(Array.from({length: 6}, (_, i) => second(5 + i * 0.1)))).toBeNull();
        expect(steadyStretch(Array.from({length: 5}, () => second(5)))).toBeNull();
    });

    test('a light gear on a steep slope counts: slow, and the mass makes most of the power', () => {
        // the first free minute of 2026-12-20: 6.1 % at 10.5 km/h, about 133 W on a 68 kg Kickr
        const v = 10.5 / 3.6;
        const power = trainer(68)(6.1, v);
        const stretch = steadyStretch(Array.from({length: 6}, () => ({power, cadence: 75, slope: 6.1, speed: v})));
        expect(stretch).not.toBeNull();
        expect(massFrom({...stretch, ...sent})).toBeCloseTo(68, 1);
        // stopping: the wheel still turns, but no power and no cadence
        expect(steadyStretch(Array.from({length: 6}, () => ({power: 0, cadence: 0, slope: 6.1, speed: v})))).toBeNull();
    });

    test('nothing is kept from an earlier ride: the setting may have changed since', () => {
        localStorage.setItem('trainerRoad:kickr', JSON.stringify({mass: 83, n: 40}));
        localStorage.setItem('trainerMass:kickr', JSON.stringify({n: 30, xx: 1, xy: 68}));
        localStorage.setItem('trainerMass:other', '{}');
        forgetStoredMass('kickr');
        expect(localStorage.getItem('trainerRoad:kickr')).toBeNull();
        expect(localStorage.getItem('trainerMass:kickr')).toBeNull();
        expect(localStorage.getItem('trainerMass:other')).toBe('{}');
    });
});
