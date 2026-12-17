"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.FlashLease = void 0;
const api_1 = require("./api");
class FlashLease {
    held = false;
    generation = 0;
    timer;
    chain = Promise.resolve();
    allowed;
    report;
    constructor(allowed, report) { this.allowed = allowed; this.report = report; }
    begin() { if (this.held || !this.allowed())
        return; this.held = true; this.pulse(++this.generation); }
    pulse(generation) { this.chain = this.chain.catch(() => { }).then(async () => { if (!this.held || generation !== this.generation || !this.allowed()) {
        this.end();
        return;
    } try {
        await (0, api_1.action)({ action: 'flash', held: true });
        if (this.held && generation === this.generation)
            this.timer = setTimeout(() => this.pulse(generation), 150);
    }
    catch (error) {
        this.end();
        this.report(error);
    } }); }
    end() { if (!this.held)
        return; this.held = false; ++this.generation; clearTimeout(this.timer); this.chain = this.chain.catch(() => { }).then(() => (0, api_1.action)({ action: 'flash', held: false }, true)).catch(this.report); }
}
exports.FlashLease = FlashLease;
