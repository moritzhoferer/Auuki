import { isNumber, xf } from '../functions.js';

function UserData(args = {}) {
    const defaults = {
        userWeight: 75,
        bikeWeight: 8,
    };

    let _userWeight = args.userWeight ?? defaults.userWeight;
    let _bikeWeight = args.bikeWeight ?? defaults.bikeWeight;

    function userWeight() {
        return _userWeight;
    }

    function bikeWeight() {
        return _bikeWeight;
    }

    // x: Int
    // weight in grams 75000 -> 75 kg
    function setUserWeight(x) {
        if(isNumber(x)) {
            _userWeight = x / 1000;
        } else {
            throw 'invalid userWeight';
        }
    }

    // x: Int
    // weight in grams 8000 -> 8 kg
    function setBikeWeight(x) {
        if(isNumber(x)) {
            _bikeWeight = x / 1000;
        } else {
            throw 'invalid bikeWeight';
        }
    }

    return {
        userWeight,
        bikeWeight,
        setUserWeight,
    };
}

const userData = UserData();

// the rider's weight from their profile, so the trainer's road and the app's have one mass
xf.sub('db:weight', kg => { if(kg > 0) userData.setUserWeight(kg * 1000); });

export {
    UserData,
    userData,
};

