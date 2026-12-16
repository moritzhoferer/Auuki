/**
 * @jest-environment jsdom
 */

import { xf } from '../../src/functions.js';
import { models } from '../../src/models/models.js';
import { db } from '../../src/db.js';

describe('Mode is the user choice', () => {

    beforeEach(() => {
        window.localStorage.clear();
    });

    test('mode defaults to erg', () => {
        expect(models.mode.restore()).toBe('erg');
    });

    test('mode is saved and restored', () => {
        models.mode.backup(models.mode.set('sim'));

        expect(window.localStorage.getItem('mode')).toBe('sim');
        expect(models.mode.restore()).toBe('sim');
    });

    test('invalid stored mode falls back to erg', () => {
        window.localStorage.setItem('mode', 'turbo');

        expect(models.mode.set(models.mode.restore())).toBe('erg');
    });

    test('ui:mode-set stores the choice', () => {
        xf.dispatch('ui:mode-set', 'resistance');

        expect(db.mode).toBe('resistance');
        expect(window.localStorage.getItem('mode')).toBe('resistance');

        xf.dispatch('ui:mode-set', 'sim');

        expect(db.mode).toBe('sim');
        expect(window.localStorage.getItem('mode')).toBe('sim');
    });

    test('there is no mode lock', () => {
        expect(db).not.toHaveProperty('lock');
    });
});

describe('the last resistance and slope are kept for the next ride', () => {
    beforeEach(() => {
        window.localStorage.clear();
        xf.dispatch('ui:resistance-target-set', 0);
        xf.dispatch('ui:slope-target-set', 0);
    });

    test('− and + are saved', () => {
        xf.dispatch('ui:resistance-target-inc');
        xf.dispatch('ui:resistance-target-inc');
        xf.dispatch('ui:slope-target-inc');
        xf.dispatch('ui:slope-target-inc');
        xf.dispatch('ui:slope-target-inc');
        expect(models.resistanceTarget.set(models.resistanceTarget.restore())).toBe(10);
        expect(models.slopeTarget.set(models.slopeTarget.restore())).toBe(1.5);
        xf.dispatch('ui:slope-target-dec');
        expect(models.slopeTarget.set(models.slopeTarget.restore())).toBe(1);
    });

    test('slopes set by a workout, course or handover are not saved', () => {
        xf.dispatch('ui:slope-target-inc');
        xf.dispatch('ui:slope-target-set', 6);
        expect(db.slopeTarget).toBe(6);
        expect(models.slopeTarget.set(models.slopeTarget.restore())).toBe(0.5);
    });

    test('nothing saved: 0', () => {
        expect(models.resistanceTarget.set(models.resistanceTarget.restore())).toBe(0);
        expect(models.slopeTarget.set(models.slopeTarget.restore())).toBe(0);
    });

    test('the end of a ride keeps them', () => {
        xf.dispatch('ui:resistance-target-inc');
        xf.dispatch('ui:slope-target-inc');
        models.session.reset(db);
        expect(db.resistanceTarget).toBe(5);
        expect(db.slopeTarget).toBe(0.5);
    });
});
