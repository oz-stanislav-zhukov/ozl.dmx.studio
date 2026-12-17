"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.ClockCursor = void 0;
class ClockCursor {
    sample = null;
    at = 0;
    received = 0;
    update(clock, received, rtt) { this.sample = clock ?? null; this.received = received; this.at = received - Math.min(Math.max(rtt, 0) / 2, 250); }
    clear() { this.sample = null; }
    view(now) {
        const c = this.sample, stale = !c || now - this.received > 1500;
        if (stale || !c)
            return { bpm: null, beat: null, source: '', deck: null, playing: false, sourceOrigin: '', phrase: null, stale: true };
        let phase = Number(c.beat), beat = null;
        const bpm = Number.isFinite(c.bpm) && c.bpm > 0 ? c.bpm : null;
        if (c.source === 'deck' && Number.isFinite(phase)) {
            if (c.playing && bpm)
                phase += Math.max(0, now - this.at) / 1000 * bpm / 60;
            beat = Math.floor(((phase % 4) + 4) % 4 + 1e-6) % 4 + 1;
        }
        return { bpm, beat, source: c.source, deck: c.deck ?? null, playing: !!c.playing, sourceOrigin: c.sourceOrigin ?? '', phrase: c.phrase ?? null, stale: false };
    }
}
exports.ClockCursor = ClockCursor;
