import { xf, equals } from '../functions.js';
import { UIView, icon, html } from './ui.js';
import { tyres } from '../models/tyres.js';
import { sensors, sharedMetrics, providers, isConnected, connectedCount } from '../models/sensors.js';

//
// <sensor-badges>  compact status icons, opens the sensors sheet
// <sensor-list>    one row per sensor type: status, name, battery, connect
//

xf.sub('ui:sensor:switch', (source) => xf.dispatch(`ui:${source}:switch`));
// Di2: which lever is + (harder / next interval) depends on the E-TUBE setup
xf.sub('ui:sensor:di2-swap', (value) => xf.dispatch('sources', {di2Swap: value === 'on'}));
xf.sub('ui:sensor:source', (value) => xf.dispatch('sources:pick', value));

function statusText(entry, sensor) {
    if(entry.status === 'connecting') return entry.reconnecting ? 'Reconnecting…' : 'Connecting…';
    if(entry.status !== 'on') return 'Not connected';
    const parts = [entry.name || 'Connected'];
    // what a cadence/speed sensor turned out to send
    if(sensor?.detect) parts.push((entry.measures ?? []).join(' + ') || 'waiting for data');
    if(entry.battery >= 0) parts.push(`battery ${entry.battery}%`);
    if(entry.via) parts.push(entry.via);
    return parts.join(' · ');
}

class SensorBadges extends UIView {
    props() { return ['sensors']; }
    config() {
        this.limit = parseInt(this.getAttribute('limit') ?? '7');
    }
    render() {
        const status = this.data.sensors ?? {};
        // connected first, then the rest in their usual order
        const ordered = [...sensors].sort((a, b) =>
            Number(isConnected(status, b.id)) - Number(isConnected(status, a.id)));
        const shown = ordered.slice(0, this.limit);

        // one button: every icon opens the same sheet, so they share one 44 px target
        // and can sit close together
        const on = sensors.filter(s => isConnected(status, s.id)).map(s => s.label);
        const label = `Sensors: ${connectedCount(status)} of ${sensors.length} connected${on.length ? ` (${on.join(', ')})` : ''}`;
        // the generic sensors icon is only needed while no sensor icon lights up:
        // once one is connected (or connecting) tapping it opens the same sheet
        const active = sensors.some(s => ['on', 'connecting'].includes(status[s.id]?.status));
        this.innerHTML = `<button class="sensor-status" data-action="sheet" data-param="sensors" aria-label="${html(label)}">
            ${shown.map(sensor => `<span class="sensor-status--icon" data-status="${status[sensor.id]?.status ?? 'off'}">${icon(sensor.icon)}</span>`).join('')}
            ${active ? '' : `<span class="sensor-status--more">${icon('sensors')}</span>`}
        </button>`;
    }
}

customElements.define('sensor-badges', SensorBadges);

class SensorList extends UIView {
    props() { return ['sensors', 'sources', 'tyre']; }
    render() {
        const status = this.data.sensors ?? {};

        const row = (sensor) => {
            const entry = status[sensor.id] ?? {};
            const on = entry.status === 'on';
            // while a dropped sensor is looked for, Connect stays usable to pick one by hand
            const busy = entry.status === 'connecting' && !entry.reconnecting;
            const bleBtn = `<button class="btn ${on ? 'btn--ghost' : ''}" data-action="sensor:switch" data-param="${sensor.ble}"
                    ${busy ? 'disabled' : ''}
                    aria-label="${on ? 'Disconnect' : 'Connect'} ${html(sensor.label)}${on ? '' : ' over Bluetooth'}">${on ? 'Disconnect' : 'Connect'}</button>`;
            const extra = equals(sensor.id, 'di2') ? this.di2Template() :
                          equals(sensor.id, 'speed') ? this.tyreTemplate() : '';
            return `<li class="sensor-row${extra ? ' sensor-row--wrap' : ''}" data-status="${entry.status ?? 'off'}">
                ${icon(sensor.icon, 'sensor-row--icon')}
                <span class="sensor-row--text">
                    <span class="sensor-row--label">${html(sensor.label)}</span>
                    <span class="sensor-row--status">${html(statusText(entry, sensor))}</span>
                </span>
                <span class="sensor-row--actions">${bleBtn}</span>
                ${extra}
            </li>`;
        };
        const main = sensors.filter(s => !s.more);
        const more = sensors.filter(s => s.more);
        // opens by itself while one of them is in use, otherwise remembers the rider's choice
        const moreInUse = more.some(s => (status[s.id]?.status ?? 'off') !== 'off');

        this.innerHTML = `<ul class="sensor-rows" aria-label="Sensors">${main.map(row).join('')}</ul>
            <details class="sensor-more" ${(this.moreOpen ?? moreInUse) ? 'open' : ''}>
                <summary class="sensor-row">
                    <span class="sensor-row--text">
                        <span class="sensor-row--label">More sensors</span>
                        <span class="sensor-row--status">${html(more.map(s => s.label).join(', '))}</span>
                    </span>
                    ${icon('chevron', 'sensor-more--chevron')}
                </summary>
                <ul class="sensor-rows" aria-label="More sensors">${more.map(row).join('')}</ul>
            </details>
            ${this.sourcesTemplate(status)}`;
    }
    // what each Di2 press does, follows the left/right swap
    di2Template() {
        const swapped = (this.data.sources ?? {}).di2Swap === true;
        const [plus, minus] = swapped ? ['Left', 'Right'] : ['Right', 'Left'];
        return `<div class="di2-help">
            <ul class="di2-legend" aria-label="Di2 buttons">
                <li><b>${plus}:</b> tap + · hold next interval</li>
                <li><b>${minus}:</b> tap − · hold previous</li>
            </ul>
            <button class="btn btn--ghost" data-action="sensor:di2-swap" data-param="${swapped ? 'off' : 'on'}"
                aria-label="Swap sides: make the ${minus.toLowerCase()} lever +">Swap sides</button>
        </div>`;
    }
    // speed = wheel revolutions × circumference, looked up from the tyre size
    tyreTemplate() {
        const current = this.data.tyre;
        return `<label class="tyre-pick field field--inline"><span>Tyre size</span>
            <select name="tyre">
                ${tyres.map(({group, sizes}) => `<optgroup label="${html(group)}">
                    ${sizes.map(t => `<option value="${t.id}" ${equals(t.id, current) ? 'selected' : ''}>${html(t.label)}</option>`).join('')}
                </optgroup>`).join('')}
            </select></label>`;
    }
    // when two connected sensors can provide the same value: Auto (the best one) or a pick
    sourcesTemplate(status) {
        const pick = (this.data.sources ?? {}).pick ?? {};
        const choices = sharedMetrics.map(({metric, label}) => {
            const connected = providers(metric, status);
            if(connected.length < 2) return '';
            const current = pick[metric] ?? 'auto';
            return `<label class="field field--inline"><span>${html(label)}</span>
                <select data-source="${metric}">
                    <option value="auto" ${equals(current, 'auto') ? 'selected' : ''}>Auto (${html(connected[0].label)})</option>
                    ${connected.map(p => `<option value="${p.id}" ${equals(p.id, current) ? 'selected' : ''}>${html(p.label)}</option>`).join('')}
                </select></label>`;
        }).join('');
        return choices ? `<div class="sensor-sources">${choices}</div>` : '';
    }
    config() {
        this.moreOpen = null; // null: follow whether one of them is in use
        // toggle doesn't bubble
        this.addEventListener('toggle', (e) => {
            if(e.target.classList?.contains('sensor-more')) this.moreOpen = e.target.open;
        }, {...this.signal, capture: true});
        this.addEventListener('change', (e) => {
            if(e.target.name === 'tyre') xf.dispatch('ui:tyre-set', e.target.value);
            const metric = e.target.dataset?.source;
            if(metric) xf.dispatch('ui:sensor:source', `${metric}=${e.target.value}`);
        }, this.signal);
    }
}

customElements.define('sensor-list', SensorList);

export { SensorBadges, SensorList };
