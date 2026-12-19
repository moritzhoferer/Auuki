/**
 * @jest-environment jsdom
 */

import { steadyStretch, addSample, solveRoad, restoreRoadFit, backupRoadFit, minSamples,
       } from '../../src/models/trainer-road.js';

// a trainer road: power at this slope (%) and speed (m/s), for the 83 kg it is told or its own
const trainer = ({crr, wind, mass = 83}) => (slope, v) => v * mass * 9.81 * (crr + slope / 100) + wind * v ** 3;

function learn(road, points) {
    let fit = null;
    for(const [slope, kmh] of points) {
        fit = addSample(fit, {power: road(slope, kmh / 3.6), speed: kmh / 3.6, grade: slope, mass: 83});
    }
    return fit;
}

// free riding: speeds from 15 to 38 km/h on three slopes
const ride = [];
for(let i = 0; i < 40; i++) ride.push([[2.6, 1.1, -0.2][i % 3], 15 + (i * 7) % 24]);

describe('trainer road', () => {
    test('the rolling and air resistance a trainer rides, from steady seconds on a slope', () => {
        // the FE-C trainer of 2026-12-17: half the air it was sent
        const road = solveRoad(learn(trainer({crr: 0.0045, wind: 0.128}), ride));
        expect(road.crr).toBeCloseTo(0.0045, 4);
        expect(road.wind).toBeCloseTo(0.128, 3);
    });

    test('the mass the trainer applies on a slope, when it is not the one it is told', () => {
        // the Kickr Core over FTMS, both rides of 2026-12-18: 67 kg where 83 kg was sent
        const road = solveRoad(learn(trainer({crr: 0.0043, wind: 0.137, mass: 67.4}), ride));
        expect(road.mass).toBeCloseTo(67.4, 0);
        expect(road.crr).toBeCloseTo(0.0043, 3);
        expect(road.wind).toBeCloseTo(0.137, 2);
    });

    test('one slope only: the mass told', () => {
        const road = solveRoad(learn(trainer({crr: 0.004, wind: 0.2}), ride.map(([, kmh]) => [1.5, kmh])));
        expect(road.mass).toBe(83);
        expect(road.wind).toBeCloseTo(0.2, 2);
    });

    test('a road kept from before the mass was learned: learned again', () => {
        localStorage.setItem('trainerRoad:trainer-a', JSON.stringify({mass: 83, n: 40, vv: 1, vv3: 1, v3v3: 1, vy: 1, v3y: 1}));
        expect(restoreRoadFit('trainer-a')).toBeNull();
        localStorage.clear();
    });

    test('not before enough seconds', () => {
        expect(solveRoad(learn(trainer({crr: 0.004, wind: 0.26}), ride.slice(0, minSamples - 1)))).toBeNull();
    });

    test('one speed only: rolling and air cannot be told apart, the air at the sent rolling', () => {
        const road = solveRoad(learn(trainer({crr: 0.004, wind: 0.2}), ride.map(([s]) => [s, 25])));
        expect(road.crr).toBe(0.004);
        expect(road.wind).toBeCloseTo(0.2, 2);
    });

    test('an implausible road is no road', () => {
        expect(solveRoad(learn(trainer({crr: 0.004, wind: 2}), ride))).toBeNull();
    });

    test('another rider weight: learned anew', () => {
        const fit = learn(trainer({crr: 0.004, wind: 0.26}), ride);
        const other = addSample(fit, {power: 200, speed: 8, grade: 0, mass: 95});
        expect(other.n).toBe(1);
    });

    test('a steady stretch: one slope, the wheel neither speeding up nor slowing down', () => {
        const second = (speed, slope = 2) => ({power: 150, speed, slope, cadence: 85});
        expect(steadyStretch([6, 6.02, 6.04, 6.03, 6.05, 6.06].map(v => second(v)))).toEqual(
            {power: 150, speed: expect.closeTo(6.03, 2), grade: 2});
        expect(steadyStretch([6, 6.2, 6.4, 6.6, 6.8, 7].map(v => second(v)))).toBeNull();
        expect(steadyStretch([6, 6, 6, 6, 6].map(v => second(v)))).toBeNull();
        expect(steadyStretch([...[6, 6, 6].map(v => second(v)), ...[6, 6, 6].map(v => second(v, 3))])).toBeNull();
    });

    test('kept per trainer', () => {
        localStorage.clear();
        const fit = learn(trainer({crr: 0.004, wind: 0.26}), ride);
        backupRoadFit('trainer-a', fit);
        expect(restoreRoadFit('trainer-a')).toEqual(fit);
        expect(restoreRoadFit('trainer-b')).toBeNull();
        localStorage.clear();
    });
});
