import { CSCMeasurement } from '../../src/ble/cscs/cycling-speed-cadence-measurement.js';

// flags, wheel revs (Uint32), wheel time (Uint16, 1/1024 s), crank revs (Uint16), crank time (Uint16)
function packet({wheel, crank}) {
    const flags = (wheel ? 1 : 0) | (crank ? 2 : 0);
    const size = 1 + (wheel ? 6 : 0) + (crank ? 4 : 0);
    const view = new DataView(new ArrayBuffer(size));
    let i = 0;
    view.setUint8(i, flags); i += 1;
    if(wheel) { view.setUint32(i, wheel.revs, true); view.setUint16(i + 4, wheel.time, true); i += 6; }
    if(crank) { view.setUint16(i, crank.revs, true); view.setUint16(i + 2, crank.time, true); }
    return view;
}

describe('CSC measurement', () => {
    test('wheel revolutions per second from a wheel-only sensor', () => {
        const csc = CSCMeasurement();
        csc.decode(packet({wheel: {revs: 100, time: 0}}));
        // 4 revs in 1 s
        const data = csc.decode(packet({wheel: {revs: 104, time: 1024}}));
        expect(data.wheelRevsPerSecond).toBeCloseTo(4);
        expect(data.cadence).toBeUndefined();
    });

    test('cadence only from a crank-only sensor', () => {
        const csc = CSCMeasurement();
        csc.decode(packet({crank: {revs: 10, time: 0}}));
        const data = csc.decode(packet({crank: {revs: 11, time: 683}})); // 1 rev in 2/3 s
        expect(data.cadence).toBe(90);
        expect(data.wheelRevsPerSecond).toBeUndefined();
    });

    test('a combo sensor gives both', () => {
        const csc = CSCMeasurement();
        csc.decode(packet({wheel: {revs: 0, time: 0}, crank: {revs: 0, time: 0}}));
        const data = csc.decode(packet({wheel: {revs: 8, time: 2048}, crank: {revs: 3, time: 2048}}));
        expect(data.wheelRevsPerSecond).toBeCloseTo(4);
        expect(data.cadence).toBe(90);
    });

    test('wheel revs survive the 64 s event time rollover', () => {
        const csc = CSCMeasurement();
        csc.decode(packet({wheel: {revs: 500, time: 65024}})); // 63.5 s
        // after the wrap RevsOverTime holds the last value for a few packets (as for cadence)
        let data;
        for(let n = 1; n <= 4; n++) {
            data = csc.decode(packet({wheel: {revs: 500 + 4 * n, time: (65024 + 1024 * n) % 65536}}));
        }
        expect(data.wheelRevsPerSecond).toBeCloseTo(4);
    });
});
