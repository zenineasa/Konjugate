/* Copyright © 2026 Zenin Easa Panthakkalakath */

// One signal's readings, kept in time order as they arrive, so that a look at any stretch of them is a search rather than a sort of
// everything received (src/windowSession.mjs). A time has one reading, its latest revision; the good ones are kept in an order of
// their own, since nearly every look is at those. A reading is never changed once kept: a later revision takes its place, so whoever
// holds the earlier one still has what it was.

// How many of `readings` (in time order) are at or before `time`. (`timeOf` for a list of something else.)
export function countUpTo(readings, time, timeOf = (reading) => reading.time) {
    let low = 0;
    let high = readings.length;
    while (low < high) {
        const middle = (low + high) >> 1;
        if (timeOf(readings[middle]) <= time) low = middle + 1;
        else high = middle;
    }
    return low;
}

// How many of `readings` (in time order) are before `time`.
export function countBefore(readings, time, timeOf = (reading) => reading.time) {
    let low = 0;
    let high = readings.length;
    while (low < high) {
        const middle = (low + high) >> 1;
        if (timeOf(readings[middle]) < time) low = middle + 1;
        else high = middle;
    }
    return low;
}

// The readings of `sorted` with this one put in its place, taking the place of one at the same time.
function place(sorted, reading) {
    if (!sorted.length || sorted.at(-1).time < reading.time) {
        sorted.push(reading);
        return;
    }
    const at = countBefore(sorted, reading.time);
    sorted.splice(at, sorted[at]?.time === reading.time ? 1 : 0, reading);
}

export class ReadingSeries {
    #all = [];
    good = [];

    // Takes a reading; false when a later revision of it is already here.
    put({ time, value, quality, revision }) {
        const known = this.at(time);
        if (known && !(revision >= known.revision)) return false;
        const reading = { time, value, quality, revision };
        place(this.#all, reading);
        if (quality !== 'bad') place(this.good, reading);
        else if (known && known.quality !== 'bad') this.good.splice(countBefore(this.good, time), 1);
        return true;
    }

    get all() { return this.#all; }

    // The reading at exactly this time, good or bad.
    at(time) {
        const found = this.#all[countBefore(this.#all, time)];
        return found?.time === time ? found : undefined;
    }

    // Lets go of the readings from before a time but the last two good ones, which are in force there (goodAround).
    letGoBefore(time) {
        const cut = Math.max(0, countBefore(this.good, time) - 2);
        if (!cut) return;
        const from = this.good[cut].time;
        this.good.splice(0, cut);
        this.#all.splice(0, countBefore(this.#all, from));
    }

    // Takes back good readings from before all there are here.
    takeBack(readings) {
        const first = this.#all[0]?.time ?? Infinity;
        const earlier = readings.filter(({ time }) => time < first);
        this.#all = [...earlier, ...this.#all];
        this.good = [...earlier, ...this.good];
        return earlier;
    }

    // The good readings up to a time.
    goodUpTo(time) { return this.good.slice(0, countUpTo(this.good, time + 1e-9)); }

    // The latest good reading at or before a time, or undefined.
    lastGood(time) { return this.good[countUpTo(this.good, time + 1e-9) - 1]; }

    // The good readings from a time up to another, with the two before it: what was in force at `from`, whichever side of a rounding
    // error the reading there falls, so a value held or interpolated anywhere in the stretch is what it is in the whole.
    goodAround(from, upTo) {
        return this.good.slice(Math.max(0, countBefore(this.good, from - 1e-9) - 2), countUpTo(this.good, upTo + 1e-9));
    }
}
