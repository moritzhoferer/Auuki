import { xf, equals, exists } from '../functions.js';
import { isToday } from '../utils.js';
import { UIView, icon, html, duration } from './ui.js';
import { models } from '../models/models.js';
import { workoutDuration, profileBlocks, intervalTarget, ftpWatts, intervalRows, intervalColumns } from '../models/profile.js';
import { completion, todaysPlan } from '../models/plan.js';
import { trainerLogEnabled } from '../trainer-log.js';

//
// Workout views, all built from the same two templates:
//   profileSvg(workout, ftp)   the workout's shape
//   workoutCard(workout, ...)  name, meta and shape, the whole card opens the ready check
//

function profileSvg(workout, ftp, className = '') {
    const total = workoutDuration(workout);
    const blocks = profileBlocks(workout, ftp);
    if(total <= 0 || blocks.length === 0) return '';
    const scale = Math.max(1.2, ...blocks.map(b => b.intensity));
    const rects = blocks.map(b => {
        const h = 100 * b.intensity / scale;
        const zone = models.ftp.percentageToZone(b.intensity);
        return `<rect data-zone="${zone}" data-interval="${b.interval}" x="${(1000 * b.start / total).toFixed(1)}" y="${(100 - h).toFixed(1)}"
            width="${Math.max(1, 1000 * b.duration / total - 1.5).toFixed(1)}" height="${h.toFixed(1)}"/>`;
    }).join('');
    return `<svg class="profile ${className}" viewBox="0 0 1000 100" preserveAspectRatio="none" aria-hidden="true">${rects}</svg>`;
}

function weekday(dateString) {
    if(!dateString) return '';
    if(isToday(dateString)) return 'Today';
    return new Date(dateString).toLocaleDateString(undefined, {weekday: 'short', day: 'numeric'});
}

// 'Custom' is the .zwo parser's placeholder for a missing category, not worth showing
function workoutMeta(workout) {
    const parts = [];
    const total = workoutDuration(workout) || workout?.meta?.duration;
    if(total) parts.push(duration(total));
    const category = workout?.meta?.category;
    if(category && category !== 'Custom') parts.push(category);
    return parts.join(' · ');
}

// done: a completion from models/plan.js, the workout was ridden
// The whole card opens the ready check: the workout's name is one real button stretched over it (.workout-card--hit).
function workoutCard(workout, ftp, action, {when = '', primary = false, done = null} = {}) {
    const name = workout?.meta?.name || 'Workout';
    const whenText = when ?
        `<span class="workout-card--when">${html(when)}</span> · ` : '';
    const meta = done ? doneMeta(done, primary) : html(workoutMeta(workout));
    const target = `data-action="${action}" data-param="${html(workout.id)}"`;
    return `<article class="card workout-card ${primary && !done ? 'card--primary' : ''} ${done ? 'workout-card--done' : ''}">
        <header class="workout-card--head">
            <h3 class="workout-card--name"><button class="workout-card--hit workout-card--open" ${target}>${html(name)}</button></h3>
            <span class="workout-card--meta">${whenText}${meta}</span>
        </header>
        ${profileSvg(workout, ftp)}
    </article>`;
}

// ✓ Done (100%), the share of the planned time only on the large card
function doneMeta({status, ride, planned}, detail = false) {
    const label = status === 'done' ? 'Done' : 'Partly done';
    const share = detail && planned > 0 ? ` (${Math.round(100 * ride.duration / planned)}%)` : '';
    return `<span class="status status--${status === 'done' ? 'ok' : 'partly'}">${icon('check')} ${label}${share}</span>`;
}


//
// <today-card>  today's planned workout, or a nudge
//
class TodayCard extends UIView {
    props() { return ['planned', 'plannedStatus', 'rider', 'ftp', 'rides']; }
    render() {
        const { planned = [], plannedStatus, rider, ftp, rides = [] } = this.data;
        const today = todaysPlan(planned, rides);

        if(today) {
            this.innerHTML = workoutCard(today.plan, ftp, 'ride:planned', {when: 'Today', primary: true, done: today.done});
            return;
        }

        let text = 'Nothing planned for today.';
        let extra = '';
        if(!rider?.intervals?.connected) {
            text = 'Connect Intervals.icu to see your planned workouts here.';
            extra = `<button class="btn btn--ghost" data-action="account:connect" data-param="intervals">Connect Intervals.icu</button>`;
        } else if(equals(plannedStatus, 'loading')) {
            text = 'Loading your plan…';
        } else if(equals(plannedStatus, 'error')) {
            text = "Couldn't load your plan from Intervals.icu.";
            extra = `<button class="btn btn--ghost" data-action="planned:refresh">Try again</button>`;
        }

        this.innerHTML = `<article class="card card--primary today-empty">
            <p><span class="workout-card--when">Today</span> · ${html(text)}</p>
            ${extra ? `<div class="row">${extra}</div>` : ''}
        </article>`;
    }
}

customElements.define('today-card', TodayCard);


//
// <planned-list>  the plan from Intervals.icu: today, the next 7 days behind "More"
//
class PlannedList extends UIView {
    props() { return ['planned', 'plannedStatus', 'ftp', 'rider', 'rides']; }
    config() {
        this.more = false;
        this.addEventListener('click', (e) => {
            if(!e.target.closest('.planned-more')) return;
            this.more = !this.more;
            this.render();
        }, this.signal);
    }
    render() {
        const { planned = [], ftp, rider, rides = [] } = this.data;
        if(!rider?.intervals?.connected) {
            this.innerHTML = `<p class="muted">Connect Intervals.icu in settings to see your plan.</p>`;
            return;
        }
        const card = (w) => workoutCard(w, ftp, 'ride:planned',
            {when: weekday(w.meta?.startDateLocal), done: completion(w, rides)});
        const today = planned.filter(w => isToday(w.meta?.startDateLocal));
        const later = planned.filter(w => !isToday(w.meta?.startDateLocal));
        // the toggle is the last tile of the grid; a plain button once the grid is one column
        const toggle = later.length ? `<button class="btn btn--ghost planned-more" aria-expanded="${this.more}"
                aria-label="${this.more ? 'Show only today' : `Show ${later.length} more in the next 7 days`}">
                <span>${this.more ? 'Less' : `${later.length} more`}</span>${icon('chevron', 'planned-more--chevron')}</button>` : '';
        const cards = [...today, ...(this.more ? later : [])].map(card).join('');
        this.innerHTML = `${today.length ? '' : `<p class="muted">Nothing planned for today.</p>`}
            ${cards || toggle ? `<div class="card-grid">${cards}${toggle}</div>` : ''}`;
    }
}

customElements.define('planned-list', PlannedList);


// workouts for testing the app with the trainer log (src/trainer-log.js), not for training
const developmentCategory = 'Development';

//
// <library-list>  built-in and uploaded workouts, with search and category; the Development
// ones only while the trainer log is on
//
class LibraryList extends UIView {
    props() { return ['workouts', 'ftp']; }
    config() {
        this.query = '';
        this.category = '';
        this.innerHTML = `<div class="row library-filters">
                <label class="field"><span>Search</span><input type="search" class="library-search" placeholder="Sweet spot"></label>
                <label class="field"><span>Type</span><select class="library-category"><option value="">All</option></select></label>
            </div>
            <div class="card-grid library-items"></div>`;
        this.$items = this.querySelector('.library-items');
        this.$category = this.querySelector('.library-category');
        this.querySelector('.library-search').addEventListener('input', (e) => {
            this.query = e.target.value.trim().toLowerCase();
            this.renderItems();
        }, this.signal);
        this.$category.addEventListener('change', (e) => {
            this.category = e.target.value;
            this.renderItems();
        }, this.signal);
    }
    workouts() {
        const development = trainerLogEnabled();
        return (this.data.workouts ?? []).filter(w => development || !equals(w.meta?.category, developmentCategory));
    }
    render() {
        const categories = [...new Set(this.workouts().map(w => w.meta?.category).filter(Boolean))].sort();
        this.$category.innerHTML = `<option value="">All</option>` +
            categories.map(c => `<option ${equals(c, this.category) ? 'selected' : ''}>${html(c)}</option>`).join('');
        this.renderItems();
    }
    renderItems() {
        const items = this.workouts().filter(w => {
            const name = (w.meta?.name ?? '').toLowerCase();
            return (!this.query || name.includes(this.query) ||
                    (w.meta?.description ?? '').toLowerCase().includes(this.query)) &&
                   (!this.category || equals(w.meta?.category, this.category));
        });
        this.$items.innerHTML = items.length ?
            items.map(w => workoutCard(w, this.data.ftp, 'ride:library')).join('') :
            `<p class="muted">No workout matches.</p>`;
    }
}

customElements.define('library-list', LibraryList);


//
// <workout-preview>  the ready check: what you're about to ride
//
class WorkoutPreview extends UIView {
    props() { return ['workout', 'ftp', 'rideKind', 'mode']; }
    config() {
        // the highlight follows the mouse: an interval is shown only while the pointer is on it
        this.hovered  = null;
        const indexOf = (e) => {
            const $el = e.target.closest?.('[data-interval]');
            return $el && this.contains($el) ? Number($el.dataset.interval) : null;
        };
        this.addEventListener('pointerover', (e) => {
            if(e.pointerType !== 'mouse') return;
            const index = indexOf(e);
            if(index !== null) this.show(index);
        }, this.signal);
        this.addEventListener('pointerout', (e) => {
            if(e.pointerType !== 'mouse') return;
            // the gaps between bars and rows keep the last interval, only leaving the profile or table clears it
            const area = '.profile, .interval-table tbody';
            const $from = e.target.closest?.(area);
            if($from && !$from.contains(e.relatedTarget)) this.show(null);
        }, this.signal);
    }
    render() {
        const { workout, ftp, rideKind } = this.data;
        if(equals(rideKind, 'free')) {
            this.innerHTML = `<h2 class="preview--name">Free ride</h2>
                <p class="muted">No workout: set your own target with − and +, or pedal in slope mode.</p>`;
            return;
        }
        const intervals = workout?.intervals ?? [];
        this.rows = intervalRows(workout, ftp);
        // one column per measure the workout targets, primary measures first; fixed for the whole workout
        this.columns = intervalColumns(workout, ftp);
        this.hovered = null;
        this.innerHTML = `<h2 class="preview--name">${html(workout?.meta?.name ?? 'Workout')}</h2>
            <p class="muted">${html(workoutMeta(workout))}${intervals.length ? ` · ${intervals.length} intervals` : ''}</p>
            ${profileSvg(workout, ftp, 'profile--large profile--interactive')}
            <p class="preview--first" aria-live="polite" ${readoutAttrs(this.columns)}></p>
            ${this.rows.length ? `<details class="preview--intervals"><summary>Intervals</summary>${intervalTable(this.rows, this.columns)}</details>` : ''}
            ${workout?.meta?.description ? `<details class="preview--description"><summary>Description</summary><p>${html(ftpWatts(workout.meta.description, ftp))}</p></details>` : ''}`;
        this.$readout = this.querySelector('.preview--first');
        this.show(null);
    }
    show(index) {
        this.hovered = index;
        this.querySelector('.profile')?.classList.toggle('has-active', index !== null);
        this.querySelectorAll('[data-interval]').forEach($el => {
            $el.classList.toggle('active', Number($el.dataset.interval) === index);
        });
        if(this.$readout) this.$readout.innerHTML = this.readout(index);
    }
    // the line under the profile: the shown interval, or how the workout starts
    readout(index) {
        const rows = this.rows ?? [];
        // nothing shown: the first interval, in the same columns, so the line never changes shape
        const row = rows[index] ?? rows[0];
        if(!row) return '';
        // fixed columns, so the line keeps still while the pointer moves over the profile
        // an interval without any target: 'own pace' in the first column
        const free = (this.columns ?? []).every(c => !row.values[c.key]);
        return `<span class="readout--time">${clock(row.duration)}</span>` +
            (this.columns ?? []).map((c, i) => `<span class="readout--value">${
                html(row.values[c.key] || (free && i === 0 ? 'own pace' : ''))}</span>`).join('') +
            `<span class="readout--label">${html(row.label)}</span>`;
    }
}

// Int -> String, seconds as m:ss or h:mm:ss
function clock(seconds = 0) {
    const s = Math.round(seconds);
    const h = Math.floor(s / 3600);
    const m = Math.floor(s % 3600 / 60);
    const ss = String(s % 60).padStart(2, '0');
    return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}

// readout widths per column, in ch
const readoutWidth = {power: 12, heartRate: 11, cadence: 11, slope: 7};

// the readout line's grid: the same columns as the table
function readoutAttrs(columns = []) {
    const track = ['6ch', ...columns.map(c => `${readoutWidth[c.key] ?? 10}ch`), 'minmax(0, 1fr)'].join(' ');
    return `style="--readout-cols: ${track}"`;
}

// columns are the workout's measures, named after them, primary first (models/targets.js)
function intervalTable(rows, columns = []) {
    const body = rows.map(row => `<tr data-interval="${row.index}">
            <td class="num">${clock(row.duration)}</td>
            ${columns.map(c => `<td class="num">${html(row.values[c.key] || '–')}</td>`).join('')}
            <td class="preview--label">${html(row.label)}</td>
        </tr>`).join('');
    return `<div class="table-scroll"><table class="interval-table">
        <thead><tr><th class="num">Length</th>${columns.map(c => `<th class="num">${html(c.title)}</th>`).join('')}<th></th></tr></thead>
        <tbody>${body}</tbody></table></div>`;
}

customElements.define('workout-preview', WorkoutPreview);


//
// <file-picker>  a real button that opens the file dialog (.zwo, intervals.icu .json, .fit course)
//
class FilePicker extends HTMLElement {
    connectedCallback() {
        const label = this.getAttribute('label') ?? 'Upload file';
        this.innerHTML = `<button class="${this.getAttribute('button-class') ?? 'btn'}" type="button"
                aria-label="${html(this.getAttribute('aria') ?? 'Load a .zwo or intervals.icu .json workout, or a .fit course')}">
                ${this.hasAttribute('icon') ? icon('upload') : ''}<span>${html(label)}</span></button>
            <input type="file" accept=".zwo,.json,.fit" multiple hidden>`;
        const $input = this.querySelector('input');
        this.querySelector('button').addEventListener('click', () => $input.click());
        $input.addEventListener('change', () => {
            if($input.files.length) xf.dispatch('ui:workout:upload', $input.files);
            $input.value = '';
        });
    }
}

customElements.define('file-picker', FilePicker);

export { profileSvg, workoutCard, workoutMeta };
