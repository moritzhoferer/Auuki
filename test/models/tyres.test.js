import { tyres, tyreById, circumference, defaultTyre } from '../../src/models/tyres.js';

describe('tyres', () => {
    test('road, gravel and mtb groups with unique ids', () => {
        expect(tyres.map(g => g.group)).toEqual(['Road', 'Gravel', 'MTB']);
        const ids = tyres.flatMap(g => g.sizes.map(t => t.id));
        expect(new Set(ids).size).toBe(ids.length);
    });

    test('circumference in metres', () => {
        expect(circumference('700x25')).toBeCloseTo(2.105);
        expect(circumference('29x2.3')).toBeCloseTo(2.326);
    });

    test('unknown size falls back to the default', () => {
        expect(tyreById('nope')).toBeUndefined();
        expect(circumference('nope')).toBe(circumference(defaultTyre));
    });
});
