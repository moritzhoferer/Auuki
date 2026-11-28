/**
 * @jest-environment jsdom
 */
import { db } from '../../src/db.js';
import { xf } from '../../src/functions.js';
import { models } from '../../src/models/models.js';
import indexedDB from 'fake-indexeddb';

test('startup resolves saved wheel speed against current connections and keeps the rider pick', async () => {
    const pick = {speed: 'cadence'};
    models.sources.backup({...db.sources, pick, virtualState: 'speed'});
    window.indexedDB = indexedDB;
    const ready = new Promise(resolve => xf.sub('app:ready', resolve, {once: true}));
    xf.dispatch('app:start');
    await ready;
    expect(db.sources).toMatchObject({pick, virtualState: 'power'});
});
