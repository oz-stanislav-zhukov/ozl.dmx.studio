"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.getStatus = getStatus;
exports.action = action;
exports.getCatalog = getCatalog;
exports.getBridgeInfo = getBridgeInfo;
async function request(path, data, signal, keepalive = false) {
    const body = data === undefined ? undefined : JSON.stringify(data);
    if (body !== undefined && new TextEncoder().encode(body).length > 65536)
        throw new Error('Configuration exceeds 65536 bytes');
    const timeout = AbortSignal.timeout(5000);
    const response = await fetch(path, { method: body === undefined ? 'GET' : 'POST', headers: body === undefined ? undefined : { 'Content-Type': 'application/json' }, body, cache: 'no-store', credentials: 'same-origin', redirect: 'error', signal: signal ? AbortSignal.any([timeout, signal]) : timeout, keepalive });
    const text = await response.text();
    let value;
    try {
        value = JSON.parse(text);
    }
    catch {
        throw new Error('HTTP ' + response.status + ': ' + (text || 'Invalid JSON response'));
    }
    if (!response.ok) {
        const error = value;
        throw new Error('HTTP ' + response.status + ': ' + (error?.error || error?.message || text));
    }
    if (!value || typeof value !== 'object')
        throw new Error('Invalid helper response');
    return value;
}
async function getStatus(signal) { const s = await request('/api/status', undefined, signal); if (!s.config || typeof s.running !== 'boolean')
    throw new Error('Incomplete helper status'); return s; }
function action(data, keepalive = false) { return request('/api/action', data, undefined, keepalive); }
function getCatalog() { return request('/api/profiles'); }
function getBridgeInfo() { return request('/api/info'); }
