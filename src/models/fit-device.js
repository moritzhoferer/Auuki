//
// The device a recorded FIT file says it was made on.
//
// Garmin Connect shows the device by looking up manufacturer + product in its own
// catalog; free text like product_name is not shown there. So there are two choices:
//
// - 'garmin': pose as a Garmin Edge 1030, so Garmin Connect computes its full set of
//   metrics (training effect, load, status). The file says Edge 1030.
// - 'auuki':  the honest identity, the FIT 'development' manufacturer, with the app,
//   browser and operating system in product_name. Garmin shows an unknown device and
//   may compute fewer metrics; other tools can read the product name.
//

const fitDevices = ['garmin', 'auuki'];
const defaultFitDevice = 'garmin';

const garminEdge = Object.freeze({
    manufacturer:     1,    // garmin
    product:          3570, // edge 1030
    serial_number:    3313379353,
    software_version: 29,   // edge 1030
});

const development = 255; // FIT manufacturer 'development'
const productNameSize = 32; // bytes in the file, the last one ends the string

// String -> String
function browserName(ua = '') {
    if(/Edg\//.test(ua))                 return 'Edge';
    if(/OPR\/|Opera/.test(ua))           return 'Opera';
    if(/SamsungBrowser\//.test(ua))      return 'Samsung Internet';
    if(/Firefox\/|FxiOS\//.test(ua))     return 'Firefox';
    if(/Chrome\/|CriOS\//.test(ua))      return 'Chrome';
    if(/Safari\//.test(ua))              return 'Safari';
    return '';
}

// String -> String
function osName(ua = '') {
    if(/Android/.test(ua))               return 'Android';
    if(/iPhone|iPad|iPod/.test(ua))      return 'iOS';
    if(/CrOS/.test(ua))                  return 'ChromeOS';
    if(/Windows/.test(ua))               return 'Windows';
    if(/Mac OS X|Macintosh/.test(ua))    return 'macOS';
    if(/Linux/.test(ua))                 return 'Linux';
    return '';
}

// String -> String
// 'Auuki (Chrome, macOS)', ASCII and short enough for the product_name field
function productName(ua = '') {
    const parts = [browserName(ua), osName(ua)].filter(Boolean);
    const name  = parts.length ? `Auuki (${parts.join(', ')})` : 'Auuki';
    return name.replace(/[^\x20-\x7E]/g, '').slice(0, productNameSize - 1);
}

function userAgent() {
    return (typeof navigator !== 'undefined' && navigator.userAgent) || '';
}

// -> Int
// a serial number for this browser install, made once and kept in localStorage,
// so rides from different installs don't share one made-up device
const serialKey = 'fitSerial';

function installSerial() {
    try {
        const stored = parseInt(window.localStorage.getItem(serialKey));
        if(stored > 0 && stored <= 0xFFFFFFFE) return stored;

        const serial = 1 + (crypto.getRandomValues(new Uint32Array(1))[0] % 0xFFFFFFFE);
        window.localStorage.setItem(serialKey, String(serial));
        return serial;
    } catch(e) {
        return 0; // invalid for uint32z: the field is left out
    }
}

// String -> {manufacturer, product, serial_number, software_version, product_name?}
function fitDeviceIdentity(choice = defaultFitDevice, ua = userAgent(), serial) {
    if(choice !== 'auuki') return garminEdge;

    return {
        manufacturer:     development,
        product:          0,
        serial_number:    serial ?? installSerial(),
        software_version: 0,
        product_name:     productName(ua),
    };
}

export {
    fitDevices,
    defaultFitDevice,
    garminEdge,
    productNameSize,
    browserName,
    osName,
    productName,
    fitDeviceIdentity,
};
