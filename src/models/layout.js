//
// Ride screen layout on the row grid (docs/design/PRINCIPLES.md §6).
// Pure: takes the size of the ride grid's content box and the fields to show,
// returns where each tile goes. The view only writes the result into CSS.
//

const unit = 64;            // one row
const gap = 8;              // between rows and between tiles in a row
const row = unit + gap;     // 72
const columnGap = 12;       // between the two columns in wide
const wideFrom = 668;       // content width for two columns (a 700 px screen)
const rightShare = 1 / 2.2; // columns are 1.2fr 1fr
// m: a five-character value ("88.88", "1234") at 52 px is 135 px plus 28 px padding
const minField = {s: 104, m: 164};
const fieldRows = {s: 1, m: 2};
// rows each step needs: its content is 196, 249, 320 and 452 px high (n rows = n × 72 − 8)
const pacingSteps = [7, 5, 4, 3];
const stepName = {3: 's', 4: 'm', 5: 'l', 7: 'xl'};
// the column width each step needs for a four-digit power (up to 1999 W); the unit is on the status line
const pacingWidth = {3: 192, 4: 264, 5: 360, 7: 580};
const pacingFits = (step, width) => width >= pacingWidth[step];
// the least any ride shows: interval (or elapsed) 2 rows + the smallest pacing box
const minRows = 2 + pacingSteps.at(-1);
const minUnit = 32;         // below this rows are not shrunk any further

// Number -> Int
const rowsFor = (height) => Math.max(0, Math.floor((height + gap) / row));

// Number, Number -> Int, how many tiles of min width fit next to each other
const perRow = (width, min) => Math.max(1, Math.floor((width + gap) / (min + gap)));

// a block of field tiles of one size
function group(size, fields, width) {
    const cols = Math.min(perRow(width, minField[size]), Math.max(1, fields.length));
    return {size, fields, cols, span: fields.length ? Math.ceil(fields.length / cols) * fieldRows[size] : 0};
}

const pacing = (row, span) => ({key: 'pacing', col: 1, row, span, step: stepName[span]});
const fieldsItem = (col, row, g) => ({key: 'fields', col, row, span: g.span, size: g.size, cols: g.cols, fields: g.fields});

// narrow: one column, top to bottom. The pacing box starts at S and grows in turns with
// the fields and the profile, so a tall phone shows more than one big number.
function narrow(rows, width, kind, primary, secondary) {
    const workout = kind !== 'free';
    const cols = perRow(width, minField.s);
    const fieldRowsFor = (n) => Math.ceil(n / cols);
    // the smallest pacing box next to as many primary field rows as fit
    const fit = (profileMin) => {
        let fr = fieldRowsFor(primary.length);
        while(2 + pacingSteps.at(-1) + fr + profileMin > rows && fr > 0) fr--;
        return 2 + pacingSteps.at(-1) + fr + profileMin <= rows ? fr : undefined;
    };
    let profile = workout ? 1 : 0;
    let fr = fit(profile);
    if(fr === undefined && profile) {
        // too short even for one profile row: drop the profile before anything overflows
        profile = 0;
        fr = fit(0);
    }
    fr ??= 0;
    let p = pacingSteps.at(-1);
    let fields = primary.slice(0, fr * cols);

    const used = () => 2 + p + fieldRowsFor(fields.length) + profile;
    const free = () => rows - used();
    const growPacing = (to) => { if(to > p && to - p <= free() && pacingFits(to, width)) p = to; };
    const growProfile = (to) => { if(workout && profile && to > profile && to - profile <= free()) profile = to; };
    const addTotals = () => {
        // only once every primary field is shown; whole rows of totals, as many as fit
        if(fields.length < primary.length || !secondary.length) return;
        const all = [...primary, ...secondary];
        const have = fieldRowsFor(fields.length);
        const extra = Math.min(fieldRowsFor(all.length) - have, free());
        if(extra > 0) fields = all.slice(0, (have + extra) * cols);
    };
    // the order things get the spare rows in
    growPacing(4);
    growProfile(2);
    addTotals();
    growPacing(5);
    growProfile(3);
    growPacing(7);
    // a row nobody else can use: the profile drawing stretches into it (never above 4)
    growProfile(Math.min(4, profile + free()));

    const items = [];
    let r = 1;
    items.push({key: workout ? 'interval' : 'elapsed', col: 1, row: r, span: 2, next: workout}); r += 2;
    items.push(pacing(r, p)); r += p;
    if(fields.length) {
        const g = group('s', fields, width);
        items.push(fieldsItem(1, r, g)); r += g.span;
    }
    if(profile) { items.push({key: 'profile', col: 1, row: r, span: profile}); r += profile; }
    return {rows, wide: false, items, spare: Math.max(0, rows - (r - 1))};
}

// wide: interval + pacing on the left; up next, fields, profile on the right
function wide(rows, width, kind, primary, secondary) {
    const workout = kind !== 'free';
    const right = (width - columnGap) * rightShare;
    const left = (width - columnGap) - right;
    const p = pacingSteps.find(x => 2 + x <= rows && pacingFits(x, left)) ?? pacingSteps.at(-1);
    // a row left under the pacing box goes to the interval above it: that block has no
    // border, so the room reads as space around the countdown, not as an empty box
    const head = rows - 2 - p >= 1 ? 3 : 2;
    const items = [
        {key: workout ? 'interval' : 'elapsed', col: 1, row: 1, span: head, next: false},
        pacing(head + 1, p),
    ];

    const top = workout ? 1 : 0;      // up next
    const bottom = workout ? 2 : 0;   // profile, at least 2 rows
    const avail = rows - top - bottom;
    const options = [
        [group('m', [...primary, ...secondary], right)],
        [group('m', primary, right), group('s', secondary, right)],
        [group('s', [...primary, ...secondary], right)],
        [group('m', primary, right)],
        [group('s', primary, right)],
    ];
    const total = (o) => o.reduce((a, g) => a + g.span, 0);
    let groups = options.find(o => total(o) <= avail);
    if(!groups) {
        // not even the small primary fields fit: show as many rows as there is room for
        const cols = perRow(right, minField.s);
        groups = [group('s', primary.slice(0, Math.max(0, avail) * cols), right)];
    }

    let r = 1;
    if(workout) items.push({key: 'next', col: 2, row: r++, span: 1});
    for(const g of groups) {
        if(!g.span) continue;
        items.push(fieldsItem(2, r, g)); r += g.span;
    }
    if(workout) {
        const profile = rows - (r - 1) - bottom >= 1 ? 3 : 2;
        items.push({key: 'profile', col: 2, row: r, span: profile}); r += profile;
    }
    const used = Math.max(head + p, r - 1);
    return {rows, wide: true, items, spare: Math.max(0, rows - used)};
}

// strip: a short, wide window, like a browser split stacked under a video. The app bar
// is a rail on the left (app.css) and the grid is one row of columns:
//   workout: interval | pacing over the mode and target bar | fields | profile
//   free:    elapsed  | pacing over the mode and target bar | fields
// Two grid rows: everything spans both, except pacing (row 1) and the bar (row 2, one unit).
// stripQuery is repeated in app.css: keep the two the same.
const stripQuery = '(max-height: 559px) and (min-aspect-ratio: 12/5)';
const stripShares = {workout: [0.9, 1.15, 1.35, 1.1], free: [0.8, 1.1, 2.2]};

function strip(height, width, kind, primary, secondary) {
    const workout = kind !== 'free';
    const all = [...primary, ...secondary];
    // no fields (no sensor yet): the other columns share their room
    const fieldCol = all.length ? 2 : -1;
    const shares = stripShares[workout ? 'workout' : 'free'].filter((_, i) => i !== 2 || all.length);
    const total = shares.reduce((a, s) => a + s, 0);
    const inner = width - columnGap * (shares.length - 1);
    const widths = shares.map(s => inner * s / total);

    // the pacing box gets what the bar leaves; its step is the biggest whose content fits
    const pacingHeight = height - unit - gap;
    const step = pacingSteps.find(x => x * row - gap <= pacingHeight && pacingFits(x, widths[1])) ??
                 pacingSteps.at(-1);

    // fields fill their column: as many columns as fit, then the tiles spread evenly
    // (9 fields in 4 columns become 3 × 3), the rows stretch to the height. Tiles two
    // rows high or more use the M size.
    const fieldRowsMax = Math.max(1, rowsFor(height));
    const colsMax = fieldCol < 0 ? 1 : perRow(widths[fieldCol], minField.s);
    const fieldRows = Math.max(1, Math.min(fieldRowsMax, Math.ceil(all.length / colsMax)));
    const cols = Math.min(colsMax, Math.max(1, Math.ceil(all.length / fieldRows)));
    const fields = all.slice(0, cols * fieldRows);
    const size = (height + gap) / fieldRows >= 2 * row ? 'm' : 's';

    const items = [
        {key: workout ? 'interval' : 'elapsed', col: 1, row: 1, span: 2, next: workout},
        {key: 'pacing', col: 2, row: 1, span: 1, step: stepName[step]},
        {key: 'bar', col: 2, row: 2, span: 1},
    ];
    if(fields.length) {
        items.push({key: 'fields', col: 3, row: 1, span: 2, size, cols, rows: fieldRows, fields});
    }
    if(workout) items.push({key: 'profile', col: shares.length, row: 1, span: 2});
    return {
        rows: 2, wide: false, strip: true, columns: shares, items, spare: 0,
        compact: pacingHeight < pacingSteps.at(-1) * row - gap,
    };
}

// {width, height, kind: 'workout'|'free', primary: [field], secondary: [field], strip: bool}
// -> {rows, unit, wide, strip, items: [{key, col, row, span, step?, size?, cols?, fields?, next?}], spare}
// width and height are the ride grid's content box. secondary (ride totals) joins the fields when there is room.
// unit is the row height in px: 64, or less on screens too short for minRows (phone in landscape).
// strip (the window matches stripQuery) puts everything in one row of columns, see strip().
function rideLayout({width, height, kind = 'workout', primary = [], secondary = [], strip: isStrip = false} = {}) {
    if(isStrip) return {...strip(height, width, kind, primary, secondary), unit};
    let rows = rowsFor(height);
    let rowUnit = unit;
    if(rows < minRows) {
        rows = minRows;
        rowUnit = Math.max(minUnit, Math.floor((height + gap) / minRows) - gap);
    }
    const layout = width >= wideFrom ?
        wide(rows, width, kind, primary, secondary) :
        narrow(rows, width, kind, primary, secondary);
    return {...layout, unit: rowUnit};
}

export {
    rideLayout,
    stripQuery,
    rowsFor,
    perRow,
    unit,
    gap,
    row,
    columnGap,
    wideFrom,
    minRows,
};
