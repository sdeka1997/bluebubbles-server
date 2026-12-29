const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const EventEmitter = require('node:events');
const ts = require('typescript');
const root = process.env.BB_TEST_SOURCE_ROOT || path.resolve(__dirname, '../src/server');

// Execute production classes with synthetic platform edges; never boot Electron,
// connect a helper or open a Messages database.
function harness() {
    const watches = [], timers = new Set(), intervals = new Set(), modules = {};
    const server = { repo: { getConfig: () => 500 }, messageManager: { prune() {} } };
    const fakeFs = {
        existsSync: () => true, statSync: () => ({ mtime: new Date() }),
        promises: { stat: async () => ({ mtime: new Date() }) },
        watch() {
            const watcher = new EventEmitter();
            watcher.closed = false;
            watcher.close = () => { watcher.closed = true; };
            watches.push(watcher);
            return watcher;
        }
    };
    const stubs = {
        fs: fakeFs,
        '@server': { Server: () => server },
        '@server/helpers/utils': {
            isEmpty: x => x == null || x.length === 0,
            isNotEmpty: x => x != null && x.length !== 0,
            onlyAlphaNumeric: x => x.replace(/[^a-z0-9]/gi, ''),
            getFilenameWithoutExtension: x => path.parse(x).name,
            generateUuid: () => 'synthetic-transaction', waitMs: async () => {}
        },
        '@server/utils/AttributedBodyUtils': {},
        '@server/lib/logging/Loggable': { Loggable: class extends EventEmitter {
            log = { error() {}, debug() {}, info() {} };
        } },
        '@server/lib/decorators/DebounceDecorator': { DebounceSubsequentWithWait: () => () => {} }
    };
    function load(file) {
        if (!path.extname(file)) file = fs.existsSync(file + '.ts') ? file + '.ts' : path.join(file, 'index.ts');
        if (modules[file]) return modules[file].exports;
        if (file.endsWith('/lib/logging/Loggable.ts')) return stubs['@server/lib/logging/Loggable'];
        const m = { exports: {} }; modules[file] = m;
        const code = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
            compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020,
                experimentalDecorators: true, esModuleInterop: true }
        }).outputText;
        const requireSource = name => {
            if (stubs[name]) return stubs[name];
            if (file.endsWith('/api/http/index.ts')) {
                if (name === 'koa') return class { callback() { return () => {}; } };
                if (name === 'socket.io') return { Server: class extends EventEmitter {} };
                if (name === '@server/eventCache') return { EventCache: class { purge() {} } };
                if (name === 'http' || name === 'https') return { createServer: () => ({}) };
                if (!name.endsWith('ScheduledService') && !name.endsWith('Loggable')) return {};
            }
            if (name.startsWith('@server/')) return load(path.join(root, name.slice(8)));
            if (name.startsWith('.')) return load(path.resolve(path.dirname(file), name));
            return require(name);
        };
        new Function('require', 'module', 'exports', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', code)(
            requireSource, m, m.exports,
            fn => { const timer = { fn }; timers.add(timer); return timer; },
            timer => timers.delete(timer),
            fn => { const timer = { fn }; intervals.add(timer); return timer; },
            timer => intervals.delete(timer));
        return m.exports;
    }
    return { load: file => load(path.join(root, file)), watches, timers, intervals, fakeFs, server, utils: stubs['@server/helpers/utils'], useRealFs() { stubs.fs = fs; } };
}

test('watcher start/stop releases handles and repeated start is idempotent', () => {
    const h = harness();
    const { MultiFileWatcher } = h.load('lib/MultiFileWatcher.ts');
    const watcher = new MultiFileWatcher(['synthetic-file']);
    watcher.start(); watcher.start();
    assert.equal(h.watches.length, 1);
    watcher.stop(); watcher.stop();
    assert(h.watches.every(w => w.closed));
    assert.equal(watcher.watchers.length, 0);
    watcher.start();
    assert.equal(h.watches.length, 2);
    watcher.stop();
});

test('a stat finishing after stop cannot emit into a replacement lifetime', async () => {
    const h = harness();
    const { MultiFileWatcher } = h.load('lib/MultiFileWatcher.ts');
    let release;
    h.fakeFs.promises.stat = () => new Promise(resolve => { release = resolve; });
    const watcher = new MultiFileWatcher(['synthetic-file']);
    let changes = 0;
    watcher.on('change', () => changes++);
    watcher.start();
    h.watches[0].emit('change', 'change');
    watcher.stop(); watcher.start();
    release({ mtime: new Date() });
    await new Promise(setImmediate);
    assert.equal(changes, 0);
    watcher.stop();
});

test('listener stop closes watcher; stopping during seed cannot create a late watcher', async () => {
    const h = harness();
    const { IMessageListener } = h.load('databases/imessage/listeners/IMessageListener.ts');
    const listener = new IMessageListener({ filePaths: ['synthetic-file'], repo: {}, cache: { trimCaches() {} } });
    await listener.start(); listener.stop();
    assert(h.watches.every(w => w.closed));
    const second = new IMessageListener({ filePaths: ['synthetic-file'], repo: {}, cache: {} });
    let release;
    second.addPoller({ poll: () => new Promise(resolve => { release = resolve; }) });
    const starting = second.start();
    second.stop(); release([]); await starting;
    assert.equal(h.watches.filter(w => !w.closed).length, 0);
});

for (const kind of ['message', 'transaction']) {
    for (const settlement of ['resolve', 'reject']) {
        test(`${kind} ${settlement} clears deadline and settles only once`, async () => {
            const h = harness();
            const p = kind === 'message'
                ? new (h.load('managers/outgoingMessageManager/messagePromise.ts').MessagePromise)({
                    chatGuid: 'synthetic', text: 'example', isAttachment: false, sentAt: 0 })
                : new (h.load('managers/transactionManager/transactionPromise.ts').TransactionPromise)(0);
            const settled = p.promise.catch(() => null);
            assert.equal(h.timers.size, 1);
            await p[settlement](settlement === 'resolve' ? 'synthetic-result' : 'synthetic-rejection');
            await settled;
            assert.equal(h.timers.size, 0);
        });
    }
}

test('outgoing manager releases settled promises without another database change', async () => {
    const h = harness();
    const { OutgoingMessageManager } = h.load('managers/outgoingMessageManager/index.ts');
    const { MessagePromise } = h.load('managers/outgoingMessageManager/messagePromise.ts');
    const manager = new OutgoingMessageManager();
    const p = new MessagePromise({ chatGuid: 'synthetic', text: '', isAttachment: false, sentAt: 0 });
    manager.add(p);
    await p.reject('synthetic rejection');
    await new Promise(setImmediate);
    assert.equal(manager.promises.length, 0);
});


test('partial watcher startup closes all previously opened handles and permits retry', () => {
    const h = harness();
    const { MultiFileWatcher } = h.load('lib/MultiFileWatcher.ts');
    const original = h.fakeFs.watch;
    h.fakeFs.watch = file => { if (file === 'second') throw Error('missing'); return original(); };
    const watcher = new MultiFileWatcher(['first', 'second']);
    assert.throws(() => watcher.start(), /missing/);
    assert(h.watches.every(w => w.closed));
    h.fakeFs.watch = original;
    watcher.start();
    assert.equal(h.watches.filter(w => !w.closed).length, 2);
    watcher.stop();
});

test('watcher stat errors are reported only in their active lifetime', async () => {
    const h = harness();
    const { MultiFileWatcher } = h.load('lib/MultiFileWatcher.ts');
    h.fakeFs.promises.stat = async () => { throw Error('stat failed'); };
    const watcher = new MultiFileWatcher(['file']);
    const errors = [];
    watcher.on('error', error => errors.push(error.message));
    watcher.start(); h.watches[0].emit('change', 'change');
    await new Promise(setImmediate);
    assert.deepEqual(errors, ['stat failed']);
    watcher.stop();
});

test('listener seed failure permits a new start', async () => {
    const h = harness();
    const { IMessageListener } = h.load('databases/imessage/listeners/IMessageListener.ts');
    const listener = new IMessageListener({ filePaths: ['file'], repo: {}, cache: {} });
    let fail = true;
    listener.addPoller({ poll: async () => { if (fail) throw Error('seed failed'); return []; } });
    await assert.rejects(listener.start(), /seed failed/);
    fail = false;
    await listener.start();
    assert.equal(h.watches.filter(w => !w.closed).length, 1);
    listener.stop();
});

test('poll completion after stop/restart cannot emit retired results', async () => {
    const h = harness();
    const { IMessageListener } = h.load('databases/imessage/listeners/IMessageListener.ts');
    const listener = new IMessageListener({ filePaths: ['file'], repo: {}, cache: {} });
    await listener.start();
    let release;
    listener.addPoller({ poll: () => new Promise(resolve => { release = resolve; }) });
    let events = 0;
    listener.on('entry', () => events++);
    const oldPoll = listener.poll(new Date());
    listener.stop(); listener.pollers = [];
    await listener.start(); listener.on('entry', () => events++);
    release([{ eventType: 'entry', data: {} }]);
    await oldPoll;
    assert.equal(events, 0);
    listener.stop();
});

for (const kind of ['message', 'transaction']) {
    test(`${kind} repeated settlement and a queued old deadline cannot change the result`, async () => {
        const h = harness();
        const p = kind === 'message'
            ? new (h.load('managers/outgoingMessageManager/messagePromise.ts').MessagePromise)({
                chatGuid: 'chat', text: '', isAttachment: false, sentAt: 0 })
            : new (h.load('managers/transactionManager/transactionPromise.ts').TransactionPromise)(0);
        const deadline = [...h.timers][0];
        let emissions = 0;
        if (kind === 'message') p.emitMessageMatch = async () => { emissions++; };
        await p.resolve('first');
        await p.resolve('second');
        await p.reject('late error');
        deadline.fn();
        assert.equal(kind === 'message' ? await p.promise : (await p.promise).identifier, 'first');
        assert.equal(emissions, kind === 'message' ? 1 : 0);
        assert.equal(p.errored, false);
        assert.equal(h.timers.size, 0);
    });
}


test('HTTP cache interval belongs to successful start, stop and reinitialization', async () => {
    const h = harness();
    const { HttpService } = h.load('api/http/index.ts');
    const service = new HttpService();
    service.configureKoa = () => {};
    service.closeSocket = service.closeHttp = async () => {};
    service.checkIfPortInUse = async () => false;
    h.server.emitMessage = () => {};
    service.initialize();
    assert.equal(h.intervals.size, 0);
    let listening;
    service.httpServer.listen = (_, callback) => { listening = callback; };
    await service.start(); listening();
    assert.equal(h.intervals.size, 1);
    await service.stop();
    assert.equal(h.intervals.size, 0);
    listening();
    assert.equal(h.intervals.size, 0);
    await service.start(); listening();
    assert.equal(h.intervals.size, 1);
    service.initialize();
    assert.equal(h.intervals.size, 0);
    service.checkIfPortInUse = async () => true;
    await assert.rejects(service.start(), /already in use/);
    assert.equal(h.intervals.size, 0);
    await service.stop();
});

test('stopping while HTTP port check is pending does not start a cache timer', async () => {
    const h = harness();
    const { HttpService } = h.load('api/http/index.ts');
    const service = new HttpService();
    service.configureKoa = () => {};
    service.initialize();
    service.closeSocket = service.closeHttp = async () => {};
    let release;
    service.checkIfPortInUse = () => new Promise(resolve => { release = resolve; });
    let listens = 0;
    service.httpServer.listen = () => listens++;
    const starting = service.start();
    await service.stop(); release(false); await starting;
    assert.equal(listens, 0);
    assert.equal(h.intervals.size, 0);
});


test('a retired debounce cannot suppress or clear a replacement lifetime task', async () => {
    const h = harness();
    const gates = [];
    h.utils.waitMs = ms => ms === 500 ? new Promise(resolve => gates.push(resolve)) : Promise.resolve();
    const { IMessageListener } = h.load('databases/imessage/listeners/IMessageListener.ts');
    let trimmed = 0;
    const listener = new IMessageListener({ filePaths: ['file'], repo: {}, cache: { trimCaches() { trimmed++; } } });
    await listener.start();
    const retired = listener.handleChangeEvent({});
    listener.stop(); await listener.start();
    const current = listener.handleChangeEvent({});
    assert.equal(gates.length, 2);
    gates[0](); await retired;
    assert.equal(trimmed, 0);
    const coalesced = listener.handleChangeEvent({});
    assert.equal(gates.length, 2);
    gates[1](); await Promise.all([current, coalesced]);
    assert.equal(trimmed, 1);
    listener.stop();
});

for (const kind of ['message', 'transaction']) {
    test(`${kind} active deadline still rejects with the original timeout outcome`, async () => {
        const h = harness();
        const p = kind === 'message'
            ? new (h.load('managers/outgoingMessageManager/messagePromise.ts').MessagePromise)({
                chatGuid: 'chat', text: '', isAttachment: false, sentAt: 0 })
            : new (h.load('managers/transactionManager/transactionPromise.ts').TransactionPromise)(0);
        const outcome = p.promise.catch(error => error);
        [...h.timers][0].fn();
        const error = await outcome;
        assert.equal(kind === 'message' ? error.message : error,
            kind === 'message' ? 'Message send timeout' : 'Transaction timeout');
        assert.equal(p.isResolved, true);
        assert.equal(p.errored, true);
        assert.equal(h.timers.size, 0);
    });
}

test('outgoing timeout removes only its exact entry and preserves another active send', async () => {
    const h = harness();
    const { OutgoingMessageManager } = h.load('managers/outgoingMessageManager/index.ts');
    const { MessagePromise } = h.load('managers/outgoingMessageManager/messagePromise.ts');
    const manager = new OutgoingMessageManager();
    const first = new MessagePromise({ chatGuid: 'chat', text: '', isAttachment: false, sentAt: 0 });
    const deadline = [...h.timers][0];
    const second = new MessagePromise({ chatGuid: 'chat', text: '', isAttachment: false, sentAt: 0 });
    manager.add(first); manager.add(second);
    deadline.fn();
    await new Promise(setImmediate);
    assert.deepEqual(manager.promises, [second]);
    assert.equal(second.isResolved, false);
    await second.resolve(null);
    assert.equal(manager.promises.length, 0);
    assert.equal(h.timers.size, 0);
});


test('production watcher observes a synthetic disk file and closes the native handle', async () => {
    const h = harness(); h.useRealFs();
    const { MultiFileWatcher } = h.load('lib/MultiFileWatcher.ts');
    const dir = fs.mkdtempSync('/private/tmp/bb-file-watcher-');
    const file = path.join(dir, 'synthetic');
    fs.writeFileSync(file, 'before');
    const watcher = new MultiFileWatcher([file]);
    let release;
    const changed = new Promise(resolve => { release = resolve; });
    watcher.on('change', release);
    watcher.on('error', error => { throw error; });
    watcher.start();
    const native = watcher.watchers[0];
    const closed = new Promise(resolve => native.once('close', resolve));
    let deadline;
    try {
        await new Promise(setImmediate);
        fs.appendFileSync(file, 'after');
        const event = await Promise.race([
            changed,
            new Promise((_, reject) => { deadline = setTimeout(() => reject(Error('no file event')), 5000); })
        ]);
        assert.equal(event.filePath, file);
        assert.equal(event.currentStat.size, 11);
    } finally {
        clearTimeout(deadline);
        watcher.stop();
        await closed;
    }
    assert.equal(watcher.watchers.length, 0);
});
