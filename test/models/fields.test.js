import { fieldByKey } from '../../src/models/fields.js';

describe('distance format', () => {
    const format = (meters, measurement = 'metric') => fieldByKey('distance').format(meters, {measurement});

    test('never more than five characters: two decimals below 100, one below 1000, none above', () => {
        expect(format(17960)).toBe('17.96');
        expect(format(99990)).toBe('99.99');
        expect(format(99996)).toBe('100.0');
        expect(format(123456)).toBe('123.5');
        expect(format(999949)).toBe('999.9');
        expect(format(999960)).toBe('1000');
        expect(format(1234567)).toBe('1235');
    });

    test('miles follow the same steps', () => {
        expect(format(160934, 'imperial')).toBe('100.0');
    });

    test('no distance yet', () => {
        expect(format(0)).toBe('--');
        expect(format(undefined)).toBe('--');
    });
});
