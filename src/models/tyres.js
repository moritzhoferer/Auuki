//
// Wheel circumference by tyre size, for speed from a wheel (hub) sensor.
// Values in mm, rounded from the published wheel size charts (ETRTO based);
// real rolling circumference differs by tyre model and pressure by ~1%.
//

const tyres = [
    {group: 'Road', sizes: [
        {id: '700x23', label: '700 × 23 mm', mm: 2096},
        {id: '700x25', label: '700 × 25 mm', mm: 2105},
        {id: '700x28', label: '700 × 28 mm', mm: 2136},
        {id: '700x30', label: '700 × 30 mm', mm: 2146},
        {id: '700x32', label: '700 × 32 mm', mm: 2155},
    ]},
    {group: 'Gravel', sizes: [
        {id: '700x35',  label: '700 × 35 mm',  mm: 2168},
        {id: '700x38',  label: '700 × 38 mm',  mm: 2180},
        {id: '700x40',  label: '700 × 40 mm',  mm: 2200},
        {id: '700x45',  label: '700 × 45 mm',  mm: 2242},
        {id: '650bx47', label: '650b × 47 mm', mm: 2110},
    ]},
    {group: 'MTB', sizes: [
        {id: '27.5x2.1',  label: '27.5 × 2.1"',  mm: 2148},
        {id: '27.5x2.25', label: '27.5 × 2.25"', mm: 2182},
        {id: '29x2.1',    label: '29 × 2.1"',    mm: 2288},
        {id: '29x2.2',    label: '29 × 2.2"',    mm: 2298},
        {id: '29x2.3',    label: '29 × 2.3"',    mm: 2326},
    ]},
];

const defaultTyre = '700x25';

function tyreById(id) {
    return tyres.flatMap(g => g.sizes).find(t => t.id === id);
}

// metres
function circumference(id) {
    return (tyreById(id) ?? tyreById(defaultTyre)).mm / 1000;
}

export {
    tyres,
    defaultTyre,
    tyreById,
    circumference,
};
