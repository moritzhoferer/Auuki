import { rideLayout, rowsFor, minRows } from '../../src/models/layout.js';

// screen size -> the ride grid's content box, as in docs/design/ride-v2/ride-v3-mockup.html:
// header 48, grid padding 10 top and bottom, 12 (narrow) or 16 (wide) at the sides
const box = (w, h) => ({width: w - (w < 700 ? 24 : 32), height: h - 48 - 20});

const few = ['heartRate', 'cadence'];
const many = ['heartRate', 'cadence', 'smo2', 'thb', 'coreBodyTemperature', 'skinTemperature'];
const totals = ['powerAvg', 'kcal', 'distance', 'speedVirtual'];

const layout = (w, h, primary, kind = 'workout') => rideLayout({...box(w, h), kind, primary, secondary: totals});
const item = (l, key) => l.items.find(i => i.key === key);
const fieldGroups = (l) => (item(l, 'fields')?.groups ?? []).map(i => `${i.size}${i.span}`);

// one line per screen: pacing step and rows, field groups, profile rows
const summary = (l) => [
    `${item(l, 'power').step}${item(l, 'power').span}`,
    fieldGroups(l).join('+') || '-',
    item(l, 'profile')?.span ?? '-',
].join(' ');

describe('rowsFor', () => {
    test('n rows take n × 72 − 8 px', () => {
        expect(rowsFor(64)).toBe(1);
        expect(rowsFor(135)).toBe(1);
        expect(rowsFor(136)).toBe(2);
        expect(rowsFor(0)).toBe(0);
    });

    test('rows of the mockup screens', () => {
        expect(rowsFor(box(400, 880).height)).toBe(11);
        expect(rowsFor(box(400, 800).height)).toBe(10);
        expect(rowsFor(box(800, 700).height)).toBe(8);
        expect(rowsFor(box(1440, 900).height)).toBe(11);
    });
});

describe('rideLayout matches the v3 mockup', () => {
    test.each([
        [400, 880, few,  'm4 s1 2'],
        [400, 880, many, 'm4 s2 1'],
        [400, 800, few,  'm4 s1 1'],
        [400, 800, many, 's3 s2 1'],
        [800, 700, few,  'm4 m6 2'],
        [800, 700, many, 'm4 s4 3'],
        [1440, 900, few,  'xl7 m4 3'],
        [1440, 900, many, 'xl7 m8 3'],
    ])('%i × %i, %j', (w, h, primary, expected) => {
        expect(summary(layout(w, h, primary))).toBe(expected);
    });

    test('narrow: interval with next card, trainer bar, pacing, fields, profile in one column', () => {
        const l = layout(400, 880, many);
        expect(l.wide).toBe(false);
        expect(l.items.map(i => [i.key, i.col, i.row, i.span])).toEqual([
            ['context', 1, 1, 3],
            ['trainer', 1, 4, 1],
            ['power', 1, 5, 4],
            ['fields', 1, 9, 2],
            ['profile', 1, 11, 1],
        ]);
        expect(item(l, 'fields').groups[0]).toMatchObject({size: 's', cols: 3, fields: many});
        expect(l.spare).toBe(0);
    });

    test('narrow adds ride totals before the pacing box grows past M', () => {
        const l = layout(400, 950, few);
        expect(item(l, 'fields').groups[0]).toMatchObject({cols: 3, fields: [...few, ...totals]});
        expect(item(l, 'power').step).toBe('m');
    });

    test('a tall narrow screen shares the room: pacing L, all fields, the rest to the profile', () => {
        // 400 × 1100: 13 rows
        const l = layout(400, 1100, few);
        expect(l.rows).toBe(14);
        expect(summary(l)).toBe('l5 s2 3');
        expect(l.spare).toBe(0);
    });

    test('a pacing step is only used when its number fits the column width', () => {
        // room for 1999 W. 800 × 800 has the rows for XL, but its left column (412 px) is too narrow
        expect(item(layout(800, 800, few), 'power').step).toBe('l');
        expect(item(layout(1024, 800, few), 'power').step).toBe('l');
        expect(item(layout(1440, 900, few), 'power').step).toBe('xl');
        // a 360 px phone stops at M however tall it is, a 400 px one gets L
        expect(item(layout(360, 1200, few), 'power').step).toBe('m');
        expect(item(layout(400, 1200, few), 'power').step).toBe('l');
    });

    test('narrow ride totals wait until every sensor field is shown', () => {
        const l = layout(400, 760, many);
        expect(item(l, 'fields').groups[0].fields.some(f => totals.includes(f))).toBe(false);
    });

    test('wide keeps context, trainer and power together, with metrics above the profile', () => {
        const l = layout(800, 700, few);
        expect(l.wide).toBe(true);
        expect(l.items.map(i => [i.key, i.col, i.row, i.span])).toEqual([
            ['context', 1, 1, 3],
            ['trainer', 1, 4, 1],
            ['power', 1, 5, 4],
            ['fields', 2, 1, 6],
            ['profile', 2, 7, 2],
        ]);
        expect(item(l, 'fields').groups[0]).toMatchObject({size: 'm', cols: 2, fields: [...few, ...totals]});
    });

    test('wide: a row left under the pacing box goes to the interval, never inside the box', () => {
        for(const [w, h] of [[800, 700], [1024, 768], [1440, 900], [1920, 1080]]) {
            const l = layout(w, h, few);
            const p = item(l, 'power');
            expect(p.row + p.span - 1).toBe(Math.min(l.rows, item(l, 'context').span + 1 + p.span));
            expect([3, 4]).toContain(item(l, 'context').span);
            expect(item(l, 'trainer').row).toBe(item(l, 'context').span + 1);
        }
    });

    test('1440 with few sensors leaves the profile below the metrics', () => {
        const l = layout(1440, 900, few);
        expect(item(l, 'fields').groups[0]).toMatchObject({size: 'm', cols: 3, fields: [...few, ...totals]});
        expect(l.spare).toBe(0);
        const right = l.items.filter(i => i.col === 2);
        expect(Math.max(...right.map(i => i.row + i.span - 1))).toBe(7);
    });
});

describe('rideLayout edge cases', () => {
    test('no sensor fields: the ride totals still show', () => {
        const l = layout(400, 880, []);
        expect(summary(l)).toBe('m4 s1 2');
        expect(item(l, 'fields').groups[0].fields).toEqual(totals.slice(0, 3));
        expect(summary(rideLayout({...box(400, 880), primary: [], secondary: []}))).toBe('l5 - 2');
    });

    test('free ride: elapsed instead of interval, no up next and no profile', () => {
        const n = layout(400, 880, few, 'free');
        expect(n.items.map(i => i.key)).toEqual(['context', 'trainer', 'power', 'fields']);
        expect(item(n, 'power').step).toBe('l');

        const w = layout(1440, 900, few, 'free');
        expect(w.items.map(i => i.key)).toEqual(['context', 'trainer', 'power', 'fields']);
        expect(item(w, 'fields').row).toBe(1);
    });

    test('fields are dropped by rows before the pacing box goes below S', () => {
        const l = layout(400, 640, many);
        expect(summary(l)).toBe('s3 - 1');
        expect(item(l, 'fields')).toBeUndefined();
    });

    test.each([400, 560, 700, 800, 1024, 1440, 1920])('nothing runs past the last row at %i px wide', (w) => {
        for(let h = 700; h <= 1400; h += 10) {
            for(const primary of [[], few, many]) {
                const l = layout(w, h, primary);
                const bottom = Math.max(...l.items.map(i => i.row + i.span - 1));
                expect(bottom).toBeLessThanOrEqual(l.rows);
                expect(l.spare).toBe(l.rows - bottom);
            }
        }
    });

    test('a short narrow workout drops the profile instead of running into the controls', () => {
        // 400 × 500: 368 px, five rows
        const l = layout(400, 500, few);
        expect(l.rows).toBe(minRows);
        expect(l.unit).toBe(54);   // seven rows do not fit at 64 px
        expect(summary(l)).toBe('s3 - -');
    });

    test('rows shrink below 64 px only when even the smallest layout does not fit', () => {
        expect(layout(400, 880, few).unit).toBe(64);
        const l = layout(800, 360, few);   // a phone in landscape: 228 px
        expect(l.rows).toBe(minRows);
        expect(l.unit).toBe(Math.floor((292 + 8) / minRows) - 8);
    });

    test.each([400, 560, 700, 800, 1024, 1440])('short screens fit in the grid at %i px wide', (w) => {
        for(let h = 340; h <= 700; h += 10) {
            for(const kind of ['workout', 'free']) {
                for(const primary of [[], few, many]) {
                    const l = layout(w, h, primary, kind);
                    const bottom = Math.max(...l.items.map(i => i.row + i.span - 1));
                    expect(bottom).toBeLessThanOrEqual(l.rows);
                    expect(l.rows * l.unit + (l.rows - 1) * 8).toBeLessThanOrEqual(box(w, h).height);
                }
            }
        }
    });
});

describe('rideLayout strip (short, wide window)', () => {
    // the window minus the 56 px rail and the grid padding (16 at the sides, 10 top and bottom)
    const stripBox = (w, h) => ({width: w - 56 - 32, height: h - 20});
    const stripLayout = (w, h, primary, kind = 'workout') =>
        rideLayout({...stripBox(w, h), kind, primary, secondary: totals, strip: true});
    const keys = (l) => l.items.map(i => [i.key, i.col, i.row, i.span]);

    test('workout: interval over the trainer bar | pacing | fields | profile', () => {
        const l = stripLayout(1366, 300, many);
        expect(l.strip).toBe(true);
        expect(l.columns).toHaveLength(4);
        expect(keys(l)).toEqual([
            ['context', 1, 1, 1],
            ['trainer', 1, 2, 1],
            ['power', 2, 1, 2],
            ['fields', 3, 1, 2],
            ['profile', 4, 1, 2],
        ]);
        expect(item(l, 'power').step).toBe('m');
        expect(l.compact).toBe(false);
    });

    test('all fields fit in their column, totals included', () => {
        const l = stripLayout(1366, 300, many);
        expect(item(l, 'fields').groups[0]).toMatchObject({cols: 3, rows: 4, size: 's', fields: [...many, ...totals]});
    });

    test('few fields: fewer rows, M when a tile gets two rows', () => {
        const l = stripLayout(1512, 360, few);
        // 2 sensor fields + 4 totals: 3 × 2, each tile 170 px high, so M
        expect(item(l, 'fields').groups[0]).toMatchObject({cols: 3, rows: 2, size: 'm'});
        // free ride without totals yet: two fields, each two rows high
        const two = rideLayout({...stripBox(1512, 360), kind: 'free', primary: few, strip: true});
        expect(item(two, 'fields').groups[0]).toMatchObject({cols: 2, rows: 1, size: 'm'});
    });

    test('a taller strip gets a bigger pacing box', () => {
        expect(item(stripLayout(1920, 260, many), 'power').step).toBe('s');
        expect(item(stripLayout(1920, 430, many), 'power').step).toBe('l');
    });

    test('fields spread evenly over the columns that fit', () => {
        // 5 sensor fields + 4 totals = 9: four columns fit, 3 × 3 spreads them evenly
        expect(item(stripLayout(1920, 430, many.slice(0, 5)), 'fields').groups[0]).toMatchObject({cols: 3, rows: 3});
    });

    test('free ride: elapsed over the trainer bar | pacing | fields, no profile', () => {
        const l = stripLayout(1512, 360, many, 'free');
        expect(l.columns).toHaveLength(3);
        expect(keys(l).map(k => k[0])).toEqual(['context', 'trainer', 'power', 'fields']);
    });

    test('too short for the smallest pacing box: compact', () => {
        expect(stripLayout(1366, 260, many).compact).toBe(false);
        expect(stripLayout(1366, 200, many).compact).toBe(true);
    });
});

test('strip without fields: the other columns share the room', () => {
    const l = rideLayout({width: 1278, height: 280, kind: 'workout', primary: [], secondary: [], strip: true});
    expect(l.columns).toHaveLength(3);
    expect(l.items.map(i => [i.key, i.col])).toEqual([['context', 1], ['trainer', 1], ['power', 2], ['profile', 3]]);
});
