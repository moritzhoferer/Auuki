/**
 * @jest-environment jsdom
 */

import { xf } from '../../src/functions.js';
import '../../src/views/riders.js';

const frame = () => new Promise(resolve => window.requestAnimationFrame(resolve));

const riders = [
    {id: 'a', name: 'Demo', hasPin: true},
    {id: 'b', name: 'Guest', hasPin: false},
];

function record(name) {
    const calls = [];
    xf.sub(name, (value) => calls.push(value));
    return calls;
}

async function mount() {
    document.body.innerHTML = `<rider-picker></rider-picker><rider-pin></rider-pin>`;
    xf.dispatch('db:riders', {riders});
    await frame();
    return {
        $picker: document.querySelector('rider-picker'),
        $pin: document.querySelector('rider-pin'),
    };
}

describe('<rider-picker> and <rider-pin>', () => {
    test('a rider with a PIN opens the PIN sheet instead of logging in', async () => {
        const sheets = record('ui:sheet');
        const picks = record('ui:rider:pick');
        const { $picker, $pin } = await mount();

        $picker.querySelector('[data-rider="a"]').click();

        expect(sheets.at(-1)).toBe('pin');
        expect(picks).toHaveLength(0);
        expect($pin.querySelector('label span').textContent).toBe('PIN for Demo');
        expect($picker.querySelector('form')).toBeNull();
    });

    test('a rider without a PIN logs in right away', async () => {
        const picks = record('ui:rider:pick');
        const { $picker } = await mount();

        $picker.querySelector('[data-rider="b"]').click();

        expect(picks.at(-1)).toEqual({id: 'b'});
    });

    test('submitting the PIN logs in that rider', async () => {
        const picks = record('ui:rider:pick');
        const { $picker, $pin } = await mount();

        $picker.querySelector('[data-rider="a"]').click();
        $pin.querySelector('input[name="pin"]').value = '1234';
        $pin.querySelector('form').dispatchEvent(new Event('submit', {bubbles: true, cancelable: true}));

        expect(picks.at(-1)).toEqual({id: 'a', pin: '1234'});
    });

    test('a wrong PIN shows the error in the sheet', async () => {
        const sheets = record('ui:sheet');
        const { $pin } = await mount();

        xf.dispatch('rider:login-failed', {id: 'a', error: 'Wrong PIN'});

        expect(sheets.at(-1)).toBe('pin');
        const $error = $pin.querySelector('.form-error');
        expect($error.hidden).toBe(false);
        expect($error.textContent).toBe('Wrong PIN');
    });

    test('closing the sheet clears the typed PIN', async () => {
        const { $picker, $pin } = await mount();

        $picker.querySelector('[data-rider="a"]').click();
        $pin.querySelector('input[name="pin"]').value = '1234';
        xf.dispatch('db:sheet', {sheet: ''});

        expect($pin.querySelector('input[name="pin"]').value).toBe('');
    });
});
