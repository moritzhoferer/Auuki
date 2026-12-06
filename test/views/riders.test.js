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

describe('PIN settings', () => {
    async function mountSettings(rider) {
        document.body.innerHTML = `<rider-pin-settings></rider-pin-settings><rider-delete></rider-delete>
            <dialog><h2></h2><rider-pin-change></rider-pin-change></dialog>`;
        xf.dispatch('db:rider', {rider});
        await frame();
        return {
            $settings: document.querySelector('rider-pin-settings'),
            $delete: document.querySelector('rider-delete'),
            $change: document.querySelector('rider-pin-change'),
        };
    }
    const submit = ($el) => $el.querySelector('form').dispatchEvent(new Event('submit', {bubbles: true, cancelable: true}));
    const fill = ($el, values) => Object.entries(values).forEach(([k, v]) => { $el.querySelector(`input[name="${k}"]`).value = v; });

    test('without a PIN only Set PIN is offered and needs no current PIN', async () => {
        const pins = record('ui:rider:pin');
        const { $settings, $change } = await mountSettings({name: 'Demo', hasPin: false});

        expect($settings.querySelector('[data-pin="remove"]')).toBeNull();
        $settings.querySelector('[data-pin="set"]').click();
        expect($change.querySelector('input[name="current"]')).toBeNull();

        fill($change, {pin: '1234', repeat: '1234'});
        submit($change);
        expect(pins.at(-1)).toEqual({mode: 'set', current: undefined, pin: '1234'});
    });

    test('removing the PIN asks for the current PIN', async () => {
        const pins = record('ui:rider:pin');
        const { $settings, $change } = await mountSettings({name: 'Demo', hasPin: true});

        $settings.querySelector('[data-pin="remove"]').click();
        expect(document.querySelector('dialog h2').textContent).toBe('Remove PIN');
        expect($change.querySelector('input[name="pin"]')).toBeNull();

        fill($change, {current: '1234'});
        submit($change);
        expect(pins.at(-1)).toEqual({mode: 'remove', current: '1234', pin: undefined});
    });

    test('new PINs that differ are not sent', async () => {
        const pins = record('ui:rider:pin');
        const { $settings, $change } = await mountSettings({name: 'Demo', hasPin: true});

        $settings.querySelector('[data-pin="change"]').click();
        fill($change, {current: '1234', pin: '5678', repeat: '5679'});
        submit($change);

        expect(pins).toHaveLength(0);
        expect($change.querySelector('.form-error').hidden).toBe(false);
    });

    test('a wrong current PIN shows the error and clears the field', async () => {
        const { $settings, $change } = await mountSettings({name: 'Demo', hasPin: true});

        $settings.querySelector('[data-pin="remove"]').click();
        fill($change, {current: '0000'});
        xf.dispatch('rider:pin-failed', 'Wrong PIN');

        expect($change.querySelector('.form-error').textContent).toBe('Wrong PIN');
        expect($change.querySelector('input[name="current"]').value).toBe('');
    });

    test('deleting a rider with a PIN goes through the PIN sheet', async () => {
        const pins = record('ui:rider:pin');
        const { $delete, $change } = await mountSettings({name: 'Demo', hasPin: true});

        expect($delete.querySelector('confirm-button')).toBeNull();
        $delete.querySelector('[data-pin="delete"]').click();
        fill($change, {current: '1234'});
        submit($change);
        expect(pins.at(-1)).toEqual({mode: 'delete', current: '1234', pin: undefined});
    });
});
