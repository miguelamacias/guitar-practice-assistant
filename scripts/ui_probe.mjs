// Reusable CDP probe for this app: launches headless Edge, opens a URL, runs a
// steps file inside the page and prints what it returns plus any page error.
// No dependencies: Node's built-in fetch + WebSocket (Node 22+).
//
//   node scripts/ui_probe.mjs --url <url> --steps <file.js>
//        [--port 9333] [--timeout 20000] [--width 1400] [--height 900]
//        [--edge <path>] [--settle 150]
//
// The steps file is the body of an async function (use `return` to send data
// back); `wait(ms)` is available inside it. The probe prints `RESULT <json>`
// and exits 1 when the page threw or the steps failed.
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const CANDIDATES = [
    process.env.EDGE_PATH,
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    join(process.env.LOCALAPPDATA || '', 'Microsoft\\Edge\\Application\\msedge.exe'),
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
];

function parseArgs(argv) {
    const out = {};
    for (let i = 0; i < argv.length; i++) {
        const a = argv[i];
        if (!a.startsWith('--')) continue;
        const eq = a.indexOf('=');
        if (eq > 0) { out[a.slice(2, eq)] = a.slice(eq + 1); continue; }
        out[a.slice(2)] = argv[++i];
    }
    return out;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const args = parseArgs(process.argv.slice(2));
const url = args.url;
const stepsPath = args.steps;
if (!url || !stepsPath) {
    console.error('usage: node scripts/ui_probe.mjs --url <url> --steps <file.js>'
        + ' [--port 9333] [--timeout 20000] [--width 1400] [--height 900] [--edge <path>]');
    process.exit(2);
}
const port = Number(args.port || 9333);
const timeout = Number(args.timeout || 20000);
const width = Number(args.width || 1400);
const height = Number(args.height || 900);
const edge = args.edge || CANDIDATES.find((p) => p && existsSync(p));
if (!edge) {
    console.error('Edge/Chrome not found: pass --edge <path>');
    process.exit(2);
}

const steps = readFileSync(stepsPath, 'utf8');
const profile = mkdtempSync(join(tmpdir(), 'gph-probe-'));
const child = spawn(edge, [
    '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
    '--remote-debugging-port=' + port, '--user-data-dir=' + profile,
    '--window-size=' + width + ',' + height, 'about:blank',
], { stdio: 'ignore' });

let ws = null;
let seq = 0;
const pending = new Map();
const errors = [];

function send(method, params, sessionId) {
    const id = ++seq;
    const msg = { id, method, params: params || {} };
    if (sessionId) msg.sessionId = sessionId;
    return new Promise((resolve, reject) => {
        pending.set(id, { resolve, reject });
        ws.send(JSON.stringify(msg));
    });
}

async function waitForCdp() {
    const deadline = Date.now() + timeout;
    while (Date.now() < deadline) {
        try {
            const res = await fetch('http://127.0.0.1:' + port + '/json/version');
            if (res.ok) return (await res.json()).webSocketDebuggerUrl;
        } catch (e) { /* not listening yet */ }
        await sleep(150);
    }
    throw new Error('CDP endpoint did not answer on port ' + port);
}

function waitForEvent(method, sessionId) {
    return new Promise((resolve) => {
        const onMsg = (ev) => {
            const msg = JSON.parse(ev.data);
            if (msg.method === method && msg.sessionId === sessionId) {
                ws.removeEventListener('message', onMsg);
                resolve(msg.params);
            }
        };
        ws.addEventListener('message', onMsg);
    });
}

async function main() {
    const wsUrl = await waitForCdp();
    ws = new WebSocket(wsUrl);
    await new Promise((resolve, reject) => {
        ws.addEventListener('open', resolve, { once: true });
        ws.addEventListener('error', () => reject(new Error('CDP socket error')), { once: true });
    });
    ws.addEventListener('message', (ev) => {
        const msg = JSON.parse(ev.data);
        if (msg.id && pending.has(msg.id)) {
            const p = pending.get(msg.id);
            pending.delete(msg.id);
            if (msg.error) p.reject(new Error(msg.error.message));
            else p.resolve(msg.result);
            return;
        }
        if (msg.method === 'Runtime.exceptionThrown') {
            const d = msg.params.exceptionDetails || {};
            errors.push('page exception: '
                + ((d.exception && d.exception.description) || d.text || 'unknown'));
        }
        if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') {
            const text = (msg.params.args || [])
                .map((a) => (a.value != null ? String(a.value) : (a.description || ''))).join(' ');
            errors.push('console.error: ' + text);
        }
    });

    const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
    await send('Page.enable', {}, sessionId);
    await send('Runtime.enable', {}, sessionId);
    await send('Emulation.setDeviceMetricsOverride',
        { width, height, deviceScaleFactor: 1, mobile: false }, sessionId);

    const loaded = waitForEvent('Page.loadEventFired', sessionId);
    await send('Page.navigate', { url }, sessionId);
    await Promise.race([
        loaded,
        sleep(timeout).then(() => { throw new Error('page did not load within ' + timeout + ' ms'); }),
    ]);
    // Deferred scripts run before `load`; give their async start-up a moment.
    await sleep(Number(args.settle || 150));

    const expression = '(async () => {\n'
        + '  const wait = (ms) => new Promise((r) => setTimeout(r, ms));\n'
        + steps + '\n})()';
    const res = await send('Runtime.evaluate', {
        expression, awaitPromise: true, returnByValue: true, userGesture: true,
    }, sessionId);
    if (res.exceptionDetails) {
        const d = res.exceptionDetails;
        errors.push('steps failed: '
            + ((d.exception && d.exception.description) || d.text || 'unknown'));
    }
    const value = res.result ? res.result.value : undefined;
    for (const e of errors) console.error('PAGE ERROR: ' + e);
    console.log('RESULT ' + JSON.stringify(value === undefined ? null : value, null, 2));
    return errors.length ? 1 : 0;
}

async function cleanup() {
    try { if (ws) ws.close(); } catch (e) { /* closed */ }
    try { child.kill(); } catch (e) { /* gone */ }
    await sleep(400);
    try { rmSync(profile, { recursive: true, force: true }); } catch (e) { /* locked */ }
}

main().then(async (code) => {
    await cleanup();
    console.log('PROBE_EXIT ' + code);
    process.exit(code);
}).catch(async (err) => {
    console.error('PROBE ERROR: ' + err.message);
    await cleanup();
    process.exit(1);
});

