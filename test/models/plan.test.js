import { completion, todaysPlan } from '../../src/models/plan.js';

function localDay(offset = 0) {
    const d = new Date();
    d.setDate(d.getDate() + offset);
    const pad = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T00:00:00`;
}

function plan(id, name = 'Easy spin', offset = 0) {
    return {id: `uuid-${id}`, intervals_id: id, intervals: [{duration: 600}, {duration: 3000}],
        meta: {name, planned: true, startDateLocal: localDay(offset)}};
}

const noon = (offset = 0) => new Date(`${localDay(offset).slice(0, 10)}T12:00:00`).getTime();

describe('completion', () => {
    test('a linked ride of 80% or more is done', () => {
        const ride = {plannedId: '1', plannedDuration: 3600, duration: 2880, timestamp: noon()};
        expect(completion(plan(1), [ride])).toMatchObject({status: 'done', ride, planned: 3600});
    });

    test('50-79% is partly done, below 50% still to do', () => {
        expect(completion(plan(1), [{plannedId: '1', duration: 1800}])?.status).toBe('partly');
        expect(completion(plan(1), [{plannedId: '1', duration: 1790}])).toBeNull();
    });

    test('takes the best of several rides', () => {
        const rides = [{plannedId: '1', duration: 1900}, {plannedId: '1', duration: 3600}];
        expect(completion(plan(1), rides).ride).toBe(rides[1]);
    });

    test('a ride linked to another plan does not count, even with the same name', () => {
        expect(completion(plan(1), [{plannedId: '2', name: 'Easy spin', duration: 3600, timestamp: noon()}])).toBeNull();
    });

    test('an unlinked ride counts by name and day', () => {
        expect(completion(plan(1), [{name: 'Easy spin', duration: 3600, timestamp: noon()}])?.status).toBe('done');
        expect(completion(plan(1), [{name: 'Easy spin', duration: 3600, timestamp: noon(-1)}])).toBeNull();
        expect(completion(plan(1), [{name: 'Free ride', duration: 3600, timestamp: noon()}])).toBeNull();
    });
});

describe('todaysPlan', () => {
    test('nothing planned today', () => {
        expect(todaysPlan([plan(1, 'Tomorrow', 1)], [])).toBeNull();
    });

    test('an open plan comes first', () => {
        const plans = [plan(1, 'Morning'), plan(2, 'Evening')];
        const result = todaysPlan(plans, [{plannedId: '1', duration: 3600}]);
        expect(result.plan).toBe(plans[1]);
        expect(result.done).toBeNull();
    });

    test('all done: the first one, with its completion', () => {
        const plans = [plan(1)];
        const result = todaysPlan(plans, [{plannedId: '1', duration: 3600}]);
        expect(result.plan).toBe(plans[0]);
        expect(result.done.status).toBe('done');
    });
});
