"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
Object.defineProperty(exports, "__esModule", { value: true });
exports.useShowStore = void 0;
const vue_1 = require("vue");
const pinia_1 = require("pinia");
const api = __importStar(require("../services/api"));
const defaults_1 = require("../services/defaults");
const configuration_1 = require("../services/configuration");
const clock_1 = require("../services/clock");
const flash_1 = require("../services/flash");
exports.useShowStore = (0, pinia_1.defineStore)('show', () => {
    const status = (0, vue_1.ref)(null), draft = (0, vue_1.ref)((0, defaults_1.defaultConfig)()), baseline = (0, vue_1.ref)((0, defaults_1.defaultConfig)());
    const catalog = (0, vue_1.ref)([]), bridgeInfo = (0, vue_1.ref)(null);
    const loading = (0, vue_1.ref)(true), linkAlive = (0, vue_1.ref)(false), rtt = (0, vue_1.ref)(0), lastReceived = (0, vue_1.ref)(0), now = (0, vue_1.ref)(performance.now());
    const pollIntervalMs = (0, vue_1.ref)(200);
    try {
        const saved = Number(localStorage.getItem('ozldmx.pollMs'));
        if ([100, 200, 500, 1000].includes(saved))
            pollIntervalMs.value = saved;
    }
    catch { /* Session defaults if storage is unavailable. */ }
    const rawConnectionError = (0, vue_1.ref)(''), actionError = (0, vue_1.ref)(''), actionMessage = (0, vue_1.ref)(''), pending = (0, vue_1.ref)(0);
    const connected = (0, vue_1.computed)(() => linkAlive.value && now.value - lastReceived.value <= 1500);
    const connectionError = (0, vue_1.computed)(() => rawConnectionError.value || (linkAlive.value && !connected.value ? 'Status is stale; waiting for the controller' : ''));
    const busy = (0, vue_1.computed)(() => pending.value > 0);
    const dirty = (0, vue_1.computed)(() => JSON.stringify(draft.value) !== JSON.stringify(baseline.value));
    const fixtureCount = (0, vue_1.computed)(() => status.value?.config.patch?.length ?? 0);
    const cursor = new clock_1.ClockCursor(), clockView = (0, vue_1.ref)(cursor.view(now.value));
    const profiles = (0, vue_1.computed)(() => { const map = (0, configuration_1.widths)(status.value, draft.value); for (const p of catalog.value)
        if (!map.has(p.name))
            map.set(p.name, p.channels.length); return [...map].map(([name, width]) => ({ name, width })).sort((a, b) => a.name.localeCompare(b.name)); });
    const audioView = (0, vue_1.computed)(() => {
        const audio = status.value?.audio;
        if (!audio)
            return null;
        if (!connected.value || audio.available && (audio.ageMs < 0 || audio.ageMs + now.value - lastReceived.value > 1500))
            return { ...audio, available: false, state: 'stale', level: 0, bass: 0, mid: 0, high: 0, hit: 0, dbFS: -120 };
        return audio;
    });
    const message = (error) => error instanceof Error ? error.message : String(error);
    const flash = new flash_1.FlashLease(() => connected.value && !busy.value && !!status.value?.running && !!status.value?.config.smokeArmed, error => { actionError.value = message(error); });
    let inFlight = false, queued = false, epoch = 0, disposed = true, mutationChain = Promise.resolve();
    let poll, timer, controller;
    function setPollInterval(ms) {
        if (![100, 200, 500, 1000].includes(ms))
            throw new Error('Unsupported polling interval');
        pollIntervalMs.value = ms;
        try {
            localStorage.setItem('ozldmx.pollMs', String(ms));
        }
        catch { /* Session setting. */ }
        clearInterval(poll);
        if (!disposed)
            poll = setInterval(() => { if (!document.hidden)
                void refresh(); }, ms);
    }
    function replaceDraft(config) { const normalized = { ...(0, defaults_1.defaultConfig)(), ...(0, configuration_1.plain)(config) }; baseline.value = (0, configuration_1.plain)(normalized); draft.value = (0, configuration_1.plain)(normalized); }
    function accept(s, started) {
        const refreshInfo = !linkAlive.value || status.value === null;
        const received = performance.now();
        rtt.value = received - started;
        lastReceived.value = received;
        now.value = received;
        linkAlive.value = true;
        rawConnectionError.value = '';
        const initial = !status.value, canReplace = !dirty.value;
        if (initial && dirty.value) {
            const changes = Object.fromEntries(Object.entries(draft.value).filter(([key, value]) => JSON.stringify(value) !== JSON.stringify(baseline.value[key])));
            const normalized = { ...(0, defaults_1.defaultConfig)(), ...(0, configuration_1.plain)(s.config) };
            baseline.value = (0, configuration_1.plain)(normalized);
            draft.value = { ...normalized, ...changes };
        }
        status.value = s;
        if (canReplace)
            replaceDraft(s.config);
        if (refreshInfo)
            void api.getBridgeInfo().then(info => { if (!disposed)
                bridgeInfo.value = info; }).catch(() => { });
        cursor.update(s.clock, received, rtt.value);
        clockView.value = cursor.view(received);
        if (!s.running || !s.config.smokeArmed)
            flash.end();
    }
    async function refresh() {
        if (disposed)
            return;
        if (inFlight || pending.value) {
            queued = true;
            return;
        }
        inFlight = true;
        queued = false;
        const revision = epoch, started = performance.now();
        controller = new AbortController();
        try {
            const s = await api.getStatus(controller.signal);
            if (!disposed && revision === epoch)
                accept(s, started);
        }
        catch (error) {
            if (!disposed && revision === epoch) {
                linkAlive.value = false;
                rawConnectionError.value = message(error);
                cursor.clear();
                clockView.value = cursor.view(performance.now());
                flash.end();
            }
        }
        finally {
            inFlight = false;
            loading.value = false;
            if (queued && !pending.value && !disposed)
                queueMicrotask(() => void refresh());
        }
    }
    function mutate(data, sentDraft) {
        ++epoch;
        pending.value++;
        flash.end();
        actionError.value = '';
        actionMessage.value = '';
        const run = async () => {
            const started = performance.now();
            try {
                const response = await api.action(data);
                if (disposed)
                    return;
                // Serialize mutations, and invalidate any GET started before this mutation.
                ++epoch;
                const unchanged = sentDraft && JSON.stringify(draft.value) === JSON.stringify(sentDraft);
                const edited = dirty.value;
                if (response.config) {
                    accept(response, started);
                    if (data.action === 'configure') {
                        const normalized = { ...(0, defaults_1.defaultConfig)(), ...(0, configuration_1.plain)(response.config) };
                        if (unchanged)
                            replaceDraft(normalized);
                        else if (edited)
                            baseline.value = normalized;
                    }
                }
                actionMessage.value = String(data.action);
            }
            catch (error) {
                actionError.value = message(error);
                throw error;
            }
            finally {
                pending.value--;
                if (!disposed)
                    void refresh();
            }
        };
        const result = mutationChain.catch(() => { }).then(run);
        mutationChain = result;
        return result;
    }
    async function apply() {
        if (!connected.value || !status.value) {
            actionError.value = 'Connect to the controller before applying configuration';
            throw new Error(actionError.value);
        }
        let config;
        try {
            config = (0, configuration_1.buildConfig)(status.value, (0, configuration_1.plain)(draft.value), baseline.value);
            if (status.value.running && ['outputs', 'patch', 'customProfiles'].some(key => JSON.stringify(config[key]) !== JSON.stringify(status.value.config[key])))
                throw new Error('Stop output before changing patch, routes or channel maps');
        }
        catch (error) {
            actionError.value = message(error);
            throw error;
        }
        await mutate({ action: 'configure', config }, (0, configuration_1.plain)(draft.value));
    }
    async function startOutput() {
        if (!connected.value) {
            actionError.value = 'Controller is offline';
            throw new Error(actionError.value);
        }
        if (dirty.value) {
            actionError.value = 'Apply configuration before starting output';
            throw new Error(actionError.value);
        }
        await mutate({ action: 'start' });
    }
    function blackout() { return mutate({ action: 'stop' }); }
    function revert() { if (status.value)
        replaceDraft(status.value.config); actionError.value = ''; actionMessage.value = ''; }
    function importProfile(raw) {
        if (status.value?.capabilities?.customProfiles !== 1)
            throw new Error('Controller does not support custom profiles');
        const single = raw && typeof raw === 'object' && !Array.isArray(raw) && 'version' in raw;
        if (!raw || typeof raw !== 'object' || Array.isArray(raw))
            throw new Error('Expected a profile or profile collection');
        const items = single ? [raw] : Object.values(raw);
        if (items.length > 128)
            throw new Error('Too many profiles');
        const profiles = items.map(configuration_1.profileDefinition), next = { ...draft.value.customProfiles };
        for (const profile of profiles) {
            if (Object.hasOwn(status.value.profiles, profile.name) && !Object.hasOwn(status.value.config.customProfiles ?? {}, profile.name))
                throw new Error('Cannot replace a built-in profile');
            next[profile.name] = profile;
        }
        draft.value.customProfiles = next;
    }
    function addFixture(profileName, universe, address) {
        const config = (0, configuration_1.plain)(draft.value);
        if (!(0, configuration_1.widths)(status.value, config).has(profileName)) {
            const profile = catalog.value.find(p => p.name === profileName);
            if (!profile)
                throw new Error('Unknown fixture profile');
            if (status.value?.capabilities?.customProfiles !== 1)
                throw new Error('Update controller for custom profiles');
            config.customProfiles = { ...config.customProfiles, [profileName]: (0, configuration_1.profileDefinition)(profile) };
        }
        config.patch.push({ profile: profileName, universe, address, x: .5, y: .5 });
        (0, configuration_1.validatePatch)(config.patch, (0, configuration_1.widths)(status.value, config));
        draft.value = config;
    }
    function removeFixture(index) { if (index < 0 || index >= draft.value.patch.length)
        return; draft.value.patch.splice(index, 1); }
    function setJSON(kind, text) { let raw; try {
        raw = JSON.parse(text);
    }
    catch (error) {
        throw new Error(kind.toUpperCase() + ': ' + message(error));
    } ; if (!Array.isArray(raw))
        throw new Error(kind + ' must be a JSON array'); const config = { ...(0, configuration_1.plain)(draft.value), [kind]: raw }; (0, configuration_1.validateConfig)(config, status.value); draft.value = config; }
    function importShow(raw) { const config = (0, configuration_1.importedShow)(raw); (0, configuration_1.validateConfig)(config, status.value); draft.value = config; }
    function holdSmoke() { flash.begin(); }
    function releaseSmoke() { flash.end(); }
    function clearAction() { actionError.value = ''; actionMessage.value = ''; }
    function onVisibility() { if (document.hidden)
        flash.end();
    else
        void refresh(); }
    function start() {
        if (!disposed)
            return;
        disposed = false;
        loading.value = true;
        void refresh();
        void api.getCatalog().then(items => { if (!disposed)
            catalog.value = items.map(configuration_1.profileDefinition); }).catch(error => { actionError.value = message(error); });
        void api.getBridgeInfo().then(info => { if (!disposed)
            bridgeInfo.value = info; }).catch(() => { });
        setPollInterval(pollIntervalMs.value);
        timer = setInterval(() => { now.value = performance.now(); const view = cursor.view(now.value); if (JSON.stringify(view) !== JSON.stringify(clockView.value))
            clockView.value = view; if (!connected.value)
            flash.end(); }, 50);
        window.addEventListener('blur', releaseSmoke);
        window.addEventListener('pagehide', releaseSmoke);
        document.addEventListener('visibilitychange', onVisibility);
    }
    function dispose() { disposed = true; controller?.abort(); clearInterval(poll); clearInterval(timer); flash.end(); window.removeEventListener('blur', releaseSmoke); window.removeEventListener('pagehide', releaseSmoke); document.removeEventListener('visibilitychange', onVisibility); }
    return { status, draft, catalog, bridgeInfo, connected, loading, busy, rtt, dirty, connectionError, actionError, actionMessage, clockView, audioView, profiles, fixtureCount, pollIntervalMs, setPollInterval, start, dispose, refresh, apply, startOutput, blackout, revert, addFixture, removeFixture, importProfile, importShow, setJSON, holdSmoke, releaseSmoke, clearAction };
});
