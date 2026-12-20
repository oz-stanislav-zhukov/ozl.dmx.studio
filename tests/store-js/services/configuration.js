"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.plain = plain;
exports.profileDefinition = profileDefinition;
exports.widths = widths;
exports.validatePatch = validatePatch;
exports.validateConfig = validateConfig;
exports.buildConfig = buildConfig;
exports.importedShow = importedShow;
const defaults_1 = require("./defaults");
function plain(value) { return JSON.parse(JSON.stringify(value)); }
const sources = new Set(['pan', 'panFine', 'tilt', 'tiltFine', 'intensity', 'red', 'green', 'blue', 'zero', 'white', 'panelPan', 'panelTilt', 'led1', 'led2', 'led3', 'led4', 'led5', 'led6', 'led7', 'led8', 'laserRed1', 'laserRed2', 'laserGreen1', 'laserGreen2', 'yellowStrobe', 'constant']);
const record = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
function profileDefinition(raw) {
    if (!record(raw) || raw.version !== 1 || typeof raw.name !== 'string' || !raw.name.trim() || raw.name !== raw.name.trim() || raw.name.length > 96 || ['__proto__', 'prototype', 'constructor'].includes(raw.name) || !Array.isArray(raw.channels) || raw.channels.length < 1 || raw.channels.length > 512)
        throw new Error('Profile requires version 1, a name and 1..512 channels');
    for (const channel of raw.channels) {
        if (!record(channel) || typeof channel.source !== 'string' || !sources.has(channel.source))
            throw new Error('Unknown profile channel source');
        if (channel.max !== undefined && (!Number.isInteger(channel.max) || Number(channel.max) < 0 || Number(channel.max) > 255))
            throw new Error('Channel max requires an integer 0..255');
        if (channel.source === 'constant' && (!Number.isInteger(channel.value) || Number(channel.value) < 0 || Number(channel.value) > 255))
            throw new Error('Constant channel requires an integer 0..255');
        if (channel.source !== 'constant' && channel.value !== undefined)
            throw new Error('Only constant channels accept value');
    }
    return plain(raw);
}
function widths(status, config) { const out = new Map(); for (const [name, ch] of Object.entries(status?.profiles ?? {}))
    out.set(name, ch.length); for (const [name, p] of Object.entries(config.customProfiles ?? {}))
    out.set(name, p.channels.length); return out; }
function validatePatch(patch, known) {
    if (!Array.isArray(patch) || patch.length > 128)
        throw new Error('Patch requires an array of at most 128 fixtures');
    const occupied = new Set();
    for (const fixture of patch) {
        if (!record(fixture))
            throw new Error('Fixture must be an object');
        const width = known.get(fixture.profile);
        if (!width)
            throw new Error('Unknown fixture profile: ' + fixture.profile);
        if (!Number.isInteger(fixture.address) || fixture.address < 1 || fixture.address + width - 1 > 512 || !Number.isInteger(fixture.universe) || fixture.universe < 1 || fixture.universe > 32768)
            throw new Error('Fixture address/universe is invalid: ' + fixture.profile);
        for (let i = 0; i < width; i++) {
            const key = fixture.universe + ':' + (fixture.address + i);
            if (occupied.has(key))
                throw new Error('Overlapping fixtures at ' + key + '. Identical fixtures sharing an address need one patch entry.');
            occupied.add(key);
        }
    }
}
const bounds = { bpm: [20, 300], speed: [1, 64], phraseBeats: [0, 256], pan: [0, 65535], tilt: [0, 65535], width: [0, 32767], height: [0, 32767], intensity: [0, 255], red: [0, 255], green: [0, 255], blue: [0, 255], smokeLevel: [0, 255], smokeInterval: [1, 3600], smokeDuration: [0, 60] };
function validateConfig(config, status) {
    const ranges = { ...bounds };
    if (status?.capabilities?.audioReactive === 1)
        Object.assign(ranges, { audioGain: [.01, 8], audioGateDB: [-80, -20], audioSensitivity: [.5, 3] });
    for (const [key, [min, max]] of Object.entries(ranges)) {
        const n = config[key];
        if (typeof n !== 'number' || !Number.isFinite(n) || n < min || n > max)
            throw new Error(key + ': enter a number within ' + min + '..' + max);
    }
    if (!['Circle', '8-Figure', 'Pan-Tilt Sweep', 'Static'].includes(config.effect))
        throw new Error('Unknown movement effect');
    if (status?.capabilities?.audioReactive === 1 && !['off', 'beat', 'audio', 'hybrid'].includes(config.musicMode))
        throw new Error('Unknown music response mode');
    if (status?.capabilities?.lightingShow === 1) {
        if (!['manual', 'balanced', 'energetic', 'ambient'].includes(config.showStyle))
            throw new Error('Unknown show style');
        if (!Number.isInteger(config.showPhraseBeats) || config.showPhraseBeats < 4 || config.showPhraseBeats > 64)
            throw new Error('showPhraseBeats: enter an integer within 4..64');
        const white = config.white;
        if (typeof white !== 'number' || !Number.isFinite(white) || white < 0 || white > 255)
            throw new Error('white: enter a number within 0..255');
    }
    if (status?.capabilities?.showDirector === 1) {
        if (!['phrases', 'music'].includes(config.showProgram))
            throw new Error('Unknown musical program');
        for (const key of ['showLasers', 'showLEDStrobe', 'showYellowStrobe'])
            if (typeof config[key] !== 'boolean')
                throw new Error(key + ' must be boolean');
        if (!Number.isInteger(config.showYellowSpeed) || config.showYellowSpeed < 0 || config.showYellowSpeed > 255)
            throw new Error('Yellow strobe speed0..255 required');
        if (!Number.isFinite(config.showAccent) || config.showAccent < 0 || config.showAccent > 1)
            throw new Error('Accent strength0..1 required');
    }
    for (const key of ['followDeck', 'midiClock', 'smokeArmed'])
        if (typeof config[key] !== 'boolean')
            throw new Error(key + ' must be boolean');
    if (config.smokeDuration > config.smokeInterval)
        throw new Error('Smoke duration exceeds interval');
    if (!Array.isArray(config.outputs) || config.outputs.length > 8)
        throw new Error('Outputs require an array of at most 8 routes');
    const devices = new Set();
    for (const route of config.outputs) {
        if (!record(route) || !['ftdi', 'udmx', 'artnet', 'sacn'].includes(route.protocol) || !Number.isInteger(route.universe) || route.universe < 1 || route.universe > 32768)
            throw new Error('Invalid output protocol/universe');
        if (route.protocol === 'ftdi') {
            if (!/^\/dev\/tty(USB|ACM)/.test(route.device ?? ''))
                throw new Error('Invalid FTDI device');
            if (devices.has(route.device))
                throw new Error('USB routes require different devices');
            devices.add(route.device);
        }
        if (route.protocol === 'artnet' || route.protocol === 'sacn') {
            const octets = (route.host ?? '').split('.');
            if (octets.length !== 4 || octets.some(o => !/^\d{1,3}$/.test(o) || Number(o) > 255))
                throw new Error('Network route requires an IPv4 address');
        }
        if (route.protocol === 'udmx' && (!Number.isInteger(route.bus) || Number(route.bus) < 1 || Number(route.bus) > 255 || !Number.isInteger(route.address) || Number(route.address) < 1 || Number(route.address) > 127))
            throw new Error('Invalid uDMX bus/address');
    }
    for (const [name, value] of Object.entries(config.customProfiles ?? {})) {
        if (profileDefinition(value).name !== name)
            throw new Error('Profile key/name mismatch: ' + name);
        if (Object.hasOwn(status?.profiles ?? {}, name) && !Object.hasOwn(status?.config.customProfiles ?? {}, name))
            throw new Error('Cannot replace a built-in profile');
    }
    validatePatch(config.patch, widths(status, config));
}
function buildConfig(status, draft, baseline) {
    const config = plain(status.config);
    const known = new Set([...Object.keys((0, defaults_1.defaultConfig)()), 'customProfiles']);
    for (const key of Object.keys(draft)) {
        if (known.has(key) || JSON.stringify(draft[key]) !== JSON.stringify(baseline[key]))
            config[key] = plain(draft[key]);
    }
    if (config.customProfiles)
        config.customProfiles = { ...status.config.customProfiles, ...config.customProfiles };
    if (status.capabilities?.audioReactive !== 1)
        for (const key of ['musicMode', 'audioGain', 'audioGateDB', 'audioSensitivity']) {
            if (Object.hasOwn(status.config, key))
                config[key] = status.config[key];
            else
                delete config[key];
        }
    // Older helpers without the lightingShow capability never see the new fields.
    if (status.capabilities?.showDirector !== 1)
        for (const key of ['showProgram', 'showLasers', 'showLEDStrobe', 'showYellowStrobe', 'showYellowSpeed', 'showAccent']) {
            if (Object.hasOwn(status.config, key))
                config[key] = status.config[key];
            else
                delete config[key];
        }
    if (status.capabilities?.lightingShow !== 1)
        for (const key of ['showStyle', 'showPhraseBeats', 'white']) {
            if (Object.hasOwn(status.config, key))
                config[key] = status.config[key];
            else
                delete config[key];
        }
    validateConfig(config, status);
    return config;
}
function importedShow(raw) { if (!record(raw))
    throw new Error('Show configuration must be an object'); const input = record(raw.config) ? raw.config : raw; if (!Array.isArray(input.patch) || !Array.isArray(input.outputs))
    throw new Error('Show file requires outputs and patch arrays'); return { ...(0, defaults_1.defaultConfig)(), ...plain(input) }; }
