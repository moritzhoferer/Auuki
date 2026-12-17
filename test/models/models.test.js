/**
 * @jest-environment jsdom
 */

import { xf } from '../../src/functions.js';
import { models } from '../../src/models/models.js';

// Date.now = jest.fn(() => endTime);

describe('power1s', () => {
    const db = {
        power: 0,
        power1s: 0,
    };

    xf.create(db);

    xf.reg('power', (x, db) => db.power = x);
    xf.reg('power1s', (power, db) => db.power1s = power);

    const power1s = new models.PropInterval({
        prop: 'db:power',
        effect: 'power1s',
        interval: 1000,
    });

    jest.useFakeTimers();

    test('test 180', () => {
        // first tick
        xf.dispatch('power', 180);
        jest.advanceTimersByTime(250);
        expect(models.power1s.state).toBe(0);
        expect(models.power1s.accumulator).toBe(180);
        expect(models.power1s.count).toBe(1);

        xf.dispatch('power', 180);
        jest.advanceTimersByTime(250);
        expect(models.power1s.state).toBe(0);
        expect(models.power1s.accumulator).toBe(2*180);
        expect(models.power1s.count).toBe(2*1);

        xf.dispatch('power', 180);
        jest.advanceTimersByTime(250);
        expect(models.power1s.state).toBe(0);
        expect(models.power1s.accumulator).toBe(3*180);
        expect(models.power1s.count).toBe(3*1);

        xf.dispatch('power', 180);
        jest.advanceTimersByTime(250);
        models.power1s.onInterval();
        expect(models.power1s.state).toBe(180);
        expect(models.power1s.accumulator).toBe(0);
        expect(models.power1s.count).toBe(0);
        expect(db.power1s).toBe(180);

        // second tick
        xf.dispatch('power', 100);
        jest.advanceTimersByTime(500);
        expect(models.power1s.state).toBe(180);
        expect(models.power1s.accumulator).toBe(100);
        expect(models.power1s.count).toBe(1);
        expect(db.power1s).toBe(180);

        xf.dispatch('power', 100);
        jest.advanceTimersByTime(500);
        models.power1s.onInterval();
        expect(models.power1s.state).toBe(100);
        expect(models.power1s.accumulator).toBe(0);
        expect(models.power1s.count).toBe(0);
        expect(db.power1s).toBe(100);
    });

    test('stop', () => {
        // third tick
        xf.dispatch('power', 0);
        jest.advanceTimersByTime(500);
        expect(models.power1s.state).toBe(100);
        expect(models.power1s.accumulator).toBe(0);
        expect(models.power1s.count).toBe(1);

        xf.dispatch('power', 0);
        jest.advanceTimersByTime(500);
        expect(models.power1s.accumulator).toBe(0);
        expect(models.power1s.count).toBe(2);
        models.power1s.onInterval();
        expect(models.power1s.state).toBe(0);
        expect(models.power1s.accumulator).toBe(0);
        expect(models.power1s.count).toBe(0);
        expect(db.power1s).toBe(0);
    });

    test('start again', () => {
        // third tick
        xf.dispatch('power', 180);
        jest.advanceTimersByTime(500);
        expect(models.power1s.state).toBe(0);
        expect(models.power1s.accumulator).toBe(180);
        expect(models.power1s.count).toBe(1);

        xf.dispatch('power', 180);
        jest.advanceTimersByTime(500);
        expect(models.power1s.accumulator).toBe(2*180);
        expect(models.power1s.count).toBe(2);
        models.power1s.onInterval();
        expect(models.power1s.state).toBe(180);
        expect(models.power1s.accumulator).toBe(0);
        expect(models.power1s.count).toBe(0);
        expect(db.power1s).toBe(180);
    });

    test('stop mid interval', () => {
        // fourth tick
        xf.dispatch('power', 180);
        jest.advanceTimersByTime(250);
        expect(models.power1s.state).toBe(180);
        expect(models.power1s.accumulator).toBe(180);
        expect(models.power1s.count).toBe(1);

        xf.dispatch('power', 180);
        jest.advanceTimersByTime(250);
        expect(models.power1s.state).toBe(180);
        expect(models.power1s.accumulator).toBe(2*180);
        expect(models.power1s.count).toBe(2);

        xf.dispatch('power', 0);
        jest.advanceTimersByTime(250);
        expect(models.power1s.state).toBe(180);
        expect(models.power1s.accumulator).toBe(2*180);
        expect(models.power1s.count).toBe(3);

        xf.dispatch('power', 0);
        jest.advanceTimersByTime(250);
        expect(models.power1s.state).toBe(180);
        expect(models.power1s.accumulator).toBe(2*180);
        expect(models.power1s.count).toBe(4);
        models.power1s.onInterval();
        expect(models.power1s.state).toBe(90);
        expect(models.power1s.accumulator).toBe(0);
        expect(models.power1s.count).toBe(0);
        expect(db.power1s).toBe(90);

        // fifth tick
        xf.dispatch('power', 0);
        jest.advanceTimersByTime(500);
        expect(models.power1s.state).toBe(90);
        expect(models.power1s.accumulator).toBe(0);
        expect(models.power1s.count).toBe(1);

        xf.dispatch('power', 0);
        jest.advanceTimersByTime(500);
        expect(models.power1s.state).toBe(90);
        expect(models.power1s.accumulator).toBe(0);
        expect(models.power1s.count).toBe(2);
        models.power1s.onInterval();
        expect(models.power1s.state).toBe(0);
        expect(models.power1s.accumulator).toBe(0);
        expect(models.power1s.count).toBe(0);
        expect(db.power1s).toBe(0);
    });
});


test('session restore retains workout intensity and the active pacing range', () => {
    const targets = {intensity: 110, powerTarget: 220, powerTargetRange: {low: 210, high: 230}};
    const session = models.session.dbToSession(targets);
    const restored = {};
    models.session.sessionToDb(restored, session);
    expect(restored).toMatchObject(targets);
});

describe('Workout: intervals.icu JSON', () => {
    // demo values only
    const doc = {ftp: 250, description: 'Demo', steps: [
        {text: 'Steady', duration: 600,
         power: {start: 180, end: 190, units: 'w', target: '30s'},
         hr: {start: 60, end: 70, units: '%hr'},
         _power: {value: 185, start: 180, end: 190},
         _hr: {value: 120, start: 110, end: 130}},
    ]};
    const zwoFile = '<workout_file><name>From ZWO</name><workout><SteadyState Duration="300" Power="0.5"/></workout></workout_file>';

    test('parse reads a .json download, named after the file', () => {
        const workout = models.workout.parse(JSON.stringify(doc), 'Steady_ride.json');
        expect(workout.meta.name).toBe('Steady ride');
        expect(workout.intervals[0].steps[0]).toMatchObject({powerLow: 180, powerHigh: 190, poweravg: 30, heartRateLow: 110, heartRateHigh: 130});
    });

    test('parse still reads .zwo', () => {
        expect(models.workout.parse(zwoFile).meta.name).toBe('From ZWO');
    });

    // the same workout as intervals.icu's .zwo export: 180-190 W at FTP 250
    const matchingZwo = '<workout_file><name>Steady</name><ftpOverride>250</ftpOverride><workout>' +
        '<SteadyState Duration="600" PowerLow="0.72" PowerHigh="0.76"/></workout></workout_file>';

    test('a synced event prefers workout_doc when it matches the .zwo', () => {
        const workout = models.workout.fromIntervalsEvent({
            id: 7, name: 'Planned', start_date_local: '2026-12-17T00:00:00',
            workout_doc: doc, workout_file_base64: btoa(matchingZwo),
        });
        expect(workout.meta.name).toBe('Planned');
        expect(workout.meta.planned).toBe(true);
        expect(workout.intervals_id).toBe(7);
        expect(workout.intervals[0].steps[0].heartRateHigh).toBe(130);
    });

    test('a synced event without steps falls back to the .zwo', () => {
        for(const workout_doc of [undefined, {steps: []}]) {
            const workout = models.workout.fromIntervalsEvent({
                id: 8, name: 'Planned', start_date_local: '', workout_doc, workout_file_base64: btoa(zwoFile),
            });
            expect(workout.meta.name).toBe('From ZWO');
            expect(workout.intervals[0].duration).toBe(300);
        }
    });
});

describe('Workout: intervals.icu sync falls back to the .zwo', () => {
    const zwoFile = '<workout_file><name>From ZWO</name><ftpOverride>250</ftpOverride><workout>' +
        '<SteadyState Duration="600" PowerLow="0.72" PowerHigh="0.76"/>' +
        '<SteadyState Duration="300" Power="0.5"/></workout></workout_file>';
    const step = (extra = {}) => ({duration: 600, power: {start: 180, end: 190, units: 'w'},
                                   _power: {value: 185, start: 180, end: 190}, ...extra});
    const easy = {duration: 300, power: {value: 125, units: 'w'}, _power: {value: 125}};
    const event = (workout_doc, workout_file_base64 = btoa(zwoFile)) =>
        ({id: 1, name: 'Planned', start_date_local: '', workout_doc, workout_file_base64});
    let warn;

    beforeEach(() => { warn = jest.spyOn(console, 'warn').mockImplementation(() => {}); });
    afterEach(() => warn.mockRestore());

    test('the JSON matches: JSON, with heart rate', () => {
        const doc = {ftp: 250, steps: [step({hr: {start: 60, end: 70, units: '%hr'}, _hr: {start: 110, end: 130}}), easy]};
        const workout = models.workout.fromIntervalsEvent(event(doc));
        expect(workout.meta.name).toBe('Planned');
        expect(workout.intervals[0].steps[0].heartRateLow).toBe(110);
        expect(warn).not.toHaveBeenCalled();
    });

    test('the JSON reader throws: .zwo', () => {
        // a getter that throws stands in for any bug in the reader
        const doc = {ftp: 250, steps: [easy]};
        Object.defineProperty(doc.steps, 0, {get() { throw new Error('boom'); }});
        const workout = models.workout.fromIntervalsEvent(event(doc));
        expect(workout.meta.name).toBe('From ZWO');
        expect(warn.mock.calls[0][0]).toMatch(/could not read the JSON \(boom\)/);
    });

    test('the JSON lost its power targets: .zwo', () => {
        const doc = {ftp: 250, steps: [{duration: 600, watts: {start: 180, end: 190}}, easy]};
        const workout = models.workout.fromIntervalsEvent(event(doc));
        expect(workout.meta.name).toBe('From ZWO');
        expect(warn.mock.calls[0][0]).toMatch(/interval 1 targets 0–0 W, the .zwo 180–190 W/);
    });

    test('the JSON has another duration or interval count: .zwo', () => {
        let workout = models.workout.fromIntervalsEvent(event({ftp: 250, steps: [step({duration: 540}), easy]}));
        expect(workout.meta.name).toBe('From ZWO');
        expect(warn.mock.calls[0][0]).toMatch(/interval 1 lasts 540 s, in the .zwo 600 s/);

        workout = models.workout.fromIntervalsEvent(event({ftp: 250, steps: [step()]}));
        expect(workout.meta.name).toBe('From ZWO');
        expect(warn.mock.calls[1][0]).toMatch(/1 intervals, the .zwo has 2/);
    });

    test('steps led by heart rate alone are not compared by power', () => {
        const doc = {ftp: 250, steps: [step(), {duration: 300, hr: {start: 120, end: 130, units: 'bpm'}}]};
        const workout = models.workout.fromIntervalsEvent(event(doc));
        expect(workout.meta.name).toBe('Planned');
        expect(workout.intervals[1].steps[0]).toMatchObject({power: 0, heartRateLow: 120});
    });

    test('a broken .zwo: the JSON alone', () => {
        const doc = {ftp: 250, steps: [step(), easy]};
        const workout = models.workout.fromIntervalsEvent(event(doc, '%%%not base64'));
        expect(workout.meta.name).toBe('Planned');
    });

    test('both broken: this workout is left out, the rest of the plan loads', () => {
        const broken = {ftp: 250, steps: [easy]};
        Object.defineProperty(broken.steps, 0, {get() { throw new Error('boom'); }});
        const plan = models.workout.fromIntervalsResponse([
            event(broken, '%%%not base64'),
            event({ftp: 250, steps: [step(), easy]}),
        ]);
        expect(plan.length).toBe(1);
        expect(plan[0].meta.name).toBe('Planned');
        expect(warn.mock.calls.some(([m]) => /neither the JSON nor the .zwo/.test(m))).toBe(true);
    });
});
