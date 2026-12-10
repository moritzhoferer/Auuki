/**
 * @jest-environment jsdom
 */

import { fit } from '../../src/fit/fit.js';
import { appData } from '../fit/data.js';
import {
    browserName, osName, productName, fitDeviceIdentity, garminEdge,
} from '../../src/models/fit-device.js';

const mac = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const edge = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0';
const android = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';
const iphone = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1';

describe('fit device', () => {
    test('browser and os from the user agent', () => {
        expect([browserName(mac), osName(mac)]).toEqual(['Chrome', 'macOS']);
        expect([browserName(edge), osName(edge)]).toEqual(['Edge', 'Windows']);
        expect([browserName(android), osName(android)]).toEqual(['Chrome', 'Android']);
        expect([browserName(iphone), osName(iphone)]).toEqual(['Safari', 'iOS']);
    });

    test('product name', () => {
        expect(productName(mac)).toBe('Auuki (Chrome, macOS)');
        expect(productName('')).toBe('Auuki');
    });

    test('garmin is the default identity', () => {
        expect(fitDeviceIdentity()).toBe(garminEdge);
        expect(fitDeviceIdentity('garmin', mac)).toBe(garminEdge);
    });

    test('auuki identity', () => {
        expect(fitDeviceIdentity('auuki', mac, 1234)).toEqual({
            manufacturer: 255,
            product: 0,
            serial_number: 1234,
            software_version: 0,
            product_name: 'Auuki (Chrome, macOS)',
        });
    });

    test('install serial is made once and kept', () => {
        window.localStorage.removeItem('fitSerial');
        const first = fitDeviceIdentity('auuki', mac).serial_number;
        expect(first).toBeGreaterThan(0);
        expect(fitDeviceIdentity('auuki', mac).serial_number).toBe(first);
    });

    test('the encoded file carries the identity', () => {
        const device = fitDeviceIdentity('auuki', mac, 1234);
        const view = fit.localActivity.encode({records: appData.records, laps: appData.laps, device});
        const fileId = fit.FITjs.decode(view).find(m => m.type === 'data' && m.name === 'file_id');

        expect(fileId.fields).toMatchObject({
            manufacturer: 255,
            product: 0,
            serial_number: 1234,
            product_name: 'Auuki (Chrome, macOS)',
        });
    });

    test('garmin identity keeps the Edge 1030 file id', () => {
        const view = fit.localActivity.encode({records: appData.records, laps: appData.laps});
        const fileId = fit.FITjs.decode(view).find(m => m.type === 'data' && m.name === 'file_id');

        expect(fileId.fields).toMatchObject({manufacturer: 1, product: 3570});
        expect(fileId.fields.product_name).toBeUndefined();
    });
});
