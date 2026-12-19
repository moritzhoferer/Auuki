/**
 * @jest-environment jsdom
 */

import { xf } from '../../src/functions.js';
import '../../src/views/workouts.js';

const frame = () => new Promise(resolve => window.requestAnimationFrame(resolve));

const workout = (name, category) => ({meta: {name, category, description: ''}, intervals: []});

describe('<library-list>', () => {
    async function list() {
        document.body.innerHTML = '<library-list></library-list>';
        xf.dispatch('db:workouts', {workouts: [workout('Sweet Spot 3x10', 'Sweet Spot'),
                                              workout('Free Ride Transition Check', 'Development')]});
        await frame();
        const el = document.querySelector('library-list');
        return {
            names: [...el.querySelectorAll('.library-items')].map(n => n.textContent).join(' '),
            types: [...el.querySelectorAll('.library-category option')].map(o => o.textContent),
        };
    }

    afterEach(() => localStorage.clear());

    test('Development workouts are hidden while the trainer log is off', async () => {
        const {names, types} = await list();
        expect(names).toContain('Sweet Spot 3x10');
        expect(names).not.toContain('Free Ride Transition Check');
        expect(types).toEqual(['All', 'Sweet Spot']);
    });

    test('and shown, with their type, while it is on', async () => {
        localStorage.setItem('trainerLog', '1');
        const {names, types} = await list();
        expect(names).toContain('Free Ride Transition Check');
        expect(types).toEqual(['All', 'Development', 'Sweet Spot']);
    });
});
