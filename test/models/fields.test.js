import { fieldByKey } from '../../src/models/fields.js';

describe('distance format', () => {
    const format = (meters, measurement = 'metric') => fieldByKey('distance').format(meters, {measurement});

    test('one decimal below 100 km, whole kilometres once rounding reaches 100', () => {
        expect(format(24649)).toBe('24.6');
        expect(format(24650)).toBe('24.7');
        expect(format(99949)).toBe('99.9');
        expect(format(99950)).toBe('100');
        expect(format(100000)).toBe('100');
        expect(format(123600)).toBe('124');
    });

    test('miles use the same precision after conversion', () => {
        expect(format(80467, 'imperial')).toBe('50.0');
        expect(format(160934, 'imperial')).toBe('100');
    });

    test('no distance yet', () => {
        expect(format(0)).toBe('--');
        expect(format(undefined)).toBe('--');
    });
});
