const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const root = process.env.BB_TEST_SOURCE_ROOT || path.resolve(__dirname, '../src/server');
// Load the real poller/serializer without booting Electron or opening Apple's DB.
// Only platform edges and unrelated nested serializers are replaced.
function harness() {
    const calls = { resolved: [], rejected: [] };
    const server = { messageManager: {
        resolve: m => calls.resolved.push(m.guid),
        reject: async (_, m) => { calls.rejected.push(m.guid); return false; },
        promises: []
    }, log() {} };
    const empty = x => x == null || x.length === 0;
    const stubs = {
        '@server': { Server: () => server },
        '@server/helpers/utils': { isEmpty: empty, isNotEmpty: x => !empty(x), onlyAlphaNumeric: x => x.replace(/[^a-z0-9]/gi, '') },
        '@server/utils/AttributedBodyUtils': { AttributedBodyUtils: {} },
        '@server/env': { isMinHighSierra: true, isMinMonterey: true, isMinVentura: true },
        '@server/events': { CHAT_READ_STATUS_CHANGED: 'chat-read-status-changed' },
        '@server/lib/logging/Loggable': { Loggable: class {} },
        '@server/api/reactions': { serializeAssociatedReaction: x => x },
        './AttachmentSerializer': { AttachmentSerializer: { serializeList: async () => [] } },
        './ChatSerializer': { ChatSerializer: { serializeList: async () => [] } },
        './HandleSerializer': { HandleSerializer: {} },
        './chatGroupIds': { groupingFieldsForMessages: async () => new Map() }
    };
    const modules = {};
    function load(file) {
        if (!path.extname(file)) file = fs.existsSync(file + '.ts') ? file + '.ts' : path.join(file, 'index.ts');
        if (modules[file]) return modules[file].exports;
        const m = { exports: {} }; modules[file] = m;
        const code = ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText;
        new Function('require', 'module', 'exports', code)(name => {
            if (stubs[name]) return stubs[name];
            if (name.startsWith('@server/')) return load(path.join(root, name.slice(8)));
            if (name.startsWith('.')) return load(path.resolve(path.dirname(file), name));
            return require(name);
        }, m, m.exports);
        return m.exports;
    }
    return { load, calls, server };
}
function message(extra = {}) {
    return { ROWID: 1, guid: 'test-guid', dateCreated: new Date(1000), isFromMe: true,
        isSent: false, error: 0, isDelivered: false, hasUnsentParts: false,
        chats: [{ isGroup: false }], text: 'test', itemType: 0,
        universalText: () => 'test', contentString: () => 'test', ...extra };
}
test('common HTTP/socket and notification serializer preserve true/false/null/absent as evidence', async () => {
    const { load } = harness();
    const { MessageSerializer } = load(path.join(root, 'api/serializers/MessageSerializer.ts'));
    for (const isForNotification of [false, true]) {
        for (const isSent of [false, true, null, undefined]) {
            const out = await MessageSerializer.serialize({ message: message({ isSent }), isForNotification,
                config: { includeChats: false, loadChatParticipants: false } });
            assert.equal(out.isSent, isSent ?? null);
            assert.equal(JSON.parse(JSON.stringify(out)).isSent, isSent ?? null);
        }
    }
});

for (const terminalState of [{ isSent: true }, { error: 5 }]) {
    test(`real poller unchanged timestamps pending -> ${JSON.stringify(terminalState)} once`, async () => {
        const { load, calls } = harness();
        const { IMessageCache } = load(path.join(root, 'databases/imessage/pollers/index.ts'));
        const { MessagePoller } = load(path.join(root, 'databases/imessage/pollers/MessagePoller.ts'));
        let row = message();
        const repo = { getMessages: async () => [[row], 1] };
        const poller = new MessagePoller(repo, new IMessageCache());
        assert.equal((await poller.poll(new Date(1000)))[0].eventType, 'new-entry');
        calls.resolved.length = 0;
        row = message(terminalState);
        const events = await poller.poll(new Date(2000));
        assert.equal(events.length, 1);
        assert.equal(events[0].eventType, terminalState.error ? 'message-send-error' : 'updated-entry');
        assert.equal(terminalState.error ? calls.rejected.length : calls.resolved.length, 1);
        assert.deepEqual(poller.unsentIds, []);
        assert.deepEqual(await poller.poll(new Date(2000)), []);
    });
}

for (const state of [{ isSent: true }, { error: 5 }]) {
    test(`tracked unsent terminal transition survives null cache event ${JSON.stringify(state)}`, async () => {
        const { load, calls } = harness();
        const { IMessageCache } = load(path.join(root, 'databases/imessage/pollers/index.ts'));
        const { MessagePoller } = load(path.join(root, 'databases/imessage/pollers/MessagePoller.ts'));
        const cache = new IMessageCache();
        const poller = new MessagePoller({}, cache);
        const row = message(state);
        // Another poller already recorded the same row, so processMessageEvent returns null.
        poller.processMessageEvent(row);
        poller.unsentIds = [1];
        const events = await poller.handlePreviouslyUnsent([row]);
        assert.equal(events.length, 1);
        assert.equal(events[0].eventType, state.error ? 'message-send-error' : 'updated-entry');
        assert.equal(state.error ? calls.rejected.length : calls.resolved.length, 1);
        assert.deepEqual(poller.unsentIds, []);
    });
}

test('restart discovers old pending rows in lookback and observes a later sent transition', async () => {
    const { load } = harness();
    const { IMessageCache } = load(path.join(root, 'databases/imessage/pollers/index.ts'));
    const { MessagePoller } = load(path.join(root, 'databases/imessage/pollers/MessagePoller.ts'));
    let row = message();
    const poller = new MessagePoller({ getMessages: async () => [[row], 1] }, new IMessageCache());
    await poller.poll(new Date(2000));
    assert.deepEqual(poller.unsentIds, [1]);
    row = message({ isSent: true });
    const events = await poller.poll(new Date(3000));
    assert.equal(events.length, 1);
    assert.equal(events[0].data.isSent, true);
    assert.deepEqual(await poller.poll(new Date(3000)), []);
});
test('already sent row emits error-only update outside timestamp filter', async () => {
    const { load } = harness();
    const { IMessageCache } = load(path.join(root, 'databases/imessage/pollers/index.ts'));
    const { MessagePoller } = load(path.join(root, 'databases/imessage/pollers/MessagePoller.ts'));
    let row = message({ isSent: true });
    const poller = new MessagePoller({ getMessages: async () => [[row], 1] }, new IMessageCache());
    await poller.poll(new Date(1000));
    row = message({ isSent: true, error: 5 });
    const events = await poller.poll(new Date(2000));
    assert.equal(events.length, 1);
    assert.equal(events[0].data.error, 5);
    assert.deepEqual(await poller.poll(new Date(2000)), []);
});

test('lost message-state cache does not drop a tracked terminal error', async () => {
    const { load, calls } = harness();
    const { IMessageCache } = load(path.join(root, 'databases/imessage/pollers/index.ts'));
    const { MessagePoller } = load(path.join(root, 'databases/imessage/pollers/MessagePoller.ts'));
    const cache = new IMessageCache();
    let row = message();
    const poller = new MessagePoller({ getMessages: async () => [[row], 1] }, cache);
    await poller.poll(new Date(1000));
    delete cache.messageStates[row.guid];
    row = message({ error: 5 });
    const events = await poller.poll(new Date(2000));
    assert.equal(events.length, 1);
    assert.equal(events[0].eventType, 'message-send-error');
    assert.equal(calls.rejected.length, 1);
    assert.deepEqual(await poller.poll(new Date(2000)), []);
});
test('matched rejection keeps the existing manager-owned error emission path', async () => {
    const { load, calls, server } = harness();
    const { IMessageCache } = load(path.join(root, 'databases/imessage/pollers/index.ts'));
    const { MessagePoller } = load(path.join(root, 'databases/imessage/pollers/MessagePoller.ts'));
    let row = message();
    const poller = new MessagePoller({ getMessages: async () => [[row], 1] }, new IMessageCache());
    await poller.poll(new Date(1000));
    server.messageManager.reject = async (_, m) => { calls.rejected.push(m.guid); return true; };
    row = message({ error: 5 });
    assert.deepEqual(await poller.poll(new Date(2000)), []);
    assert.equal(calls.rejected.length, 1);
    assert.deepEqual(await poller.poll(new Date(2000)), []);
    assert.equal(calls.rejected.length, 1);
});
test('incoming rows and terminal failures are not queued as pending sends', async () => {
    const { load } = harness();
    const { IMessageCache } = load(path.join(root, 'databases/imessage/pollers/index.ts'));
    const { MessagePoller } = load(path.join(root, 'databases/imessage/pollers/MessagePoller.ts'));
    for (const extra of [{ isFromMe: false }, { error: 5 }]) {
        const row = message(extra);
        const poller = new MessagePoller({ getMessages: async () => [[row], 1] }, new IMessageCache());
        await poller.poll(new Date(1000));
        assert.deepEqual(poller.unsentIds, []);
    }
});
for (const latest of [{ isSent: true, error: 5 }, { isSent: false, error: 0 }]) {
    test(`overlapping snapshots accept only newest tracked observation ${JSON.stringify(latest)}`, async () => {
        const { load, calls } = harness();
        const { IMessageCache } = load(path.join(root, 'databases/imessage/pollers/index.ts'));
        const { MessagePoller } = load(path.join(root, 'databases/imessage/pollers/MessagePoller.ts'));
        const cache = new IMessageCache();
        let reads = 0;
        const stale = message({ isSent: true });
        const fresh = message(latest);
        const poller = new MessagePoller({ getMessages: async () => [[++reads < 3 ? stale : fresh], 1] }, cache);
        poller.processMessageEvent(message());
        poller.unsentIds = [1];
        const events = await poller.poll(new Date(2000));
        assert.equal(events.length, latest.error ? 1 : 0);
        if (events.length) assert.equal(events[0].data.error, 5);
        assert.equal(cache.messageStates[fresh.guid].error, latest.error);
        assert.equal(cache.messageStates[fresh.guid].isSent, latest.isSent);
        assert.equal(calls.resolved.length, 0);
        assert.equal(calls.rejected.length, latest.error ? 1 : 0);
        assert.deepEqual(poller.unsentIds, latest.error ? [] : [1]);
    });
}

test('tracked IDs are queried completely in bounded chunks and missing rows remain tracked', async () => {
    const { load, calls } = harness();
    const { IMessageCache } = load(path.join(root, 'databases/imessage/pollers/index.ts'));
    const { MessagePoller } = load(path.join(root, 'databases/imessage/pollers/MessagePoller.ts'));
    const queried = [];
    const limits = [];
    const repo = { getMessages: async options => {
        if (!options.where) return [[], 0];
        const ids = options.where[0].statement.match(/\d+/g).map(Number);
        queried.push(...ids); limits.push([ids.length, options.limit]);
        const rows = ids.filter(id => id !== 7).map(id => message({ ROWID: id, guid: `g${id}`, isSent: true }));
        return [rows.slice(0, options.limit ?? 100), rows.length];
    } };
    const poller = new MessagePoller(repo, new IMessageCache());
    const ids = Array.from({ length: 251 }, (_, i) => i + 1);
    poller.unsentIds = [...ids];
    const events = await poller.poll(new Date(2000));
    assert.equal(events.length, 250);
    assert.equal(calls.resolved.length, 250);
    assert.deepEqual(queried, ids);
    assert.ok(limits.every(([size, limit]) => size <= 100 && limit === size));
    assert.deepEqual(poller.unsentIds, [7]);
});

test('restart discovery is explicitly capped to newest 100, not the entire week', async () => {
    const { load } = harness();
    const { IMessageCache } = load(path.join(root, 'databases/imessage/pollers/index.ts'));
    const { MessagePoller } = load(path.join(root, 'databases/imessage/pollers/MessagePoller.ts'));
    const now = new Date();
    const rows = Array.from({ length: 101 }, (_, i) => message({ ROWID: i + 1, guid: `g${i + 1}`,
        dateCreated: new Date(now.getTime() - (102 - i) * 1000), isSent: i !== 0 }));
    let discovery;
    const poller = new MessagePoller({ getMessages: async options => {
        discovery = options;
        return [[...rows].reverse().slice(0, options.limit ?? 100), 101];
    } }, new IMessageCache());
    assert.deepEqual(await poller.poll(now), []);
    assert.deepEqual(poller.unsentIds, []); // pending row 101 is deliberately outside discovery
    assert.equal(discovery.limit, 100);
    assert.equal(discovery.orderBy, 'message.dateCreated');
    assert.equal(discovery.sort, 'DESC');
    assert.equal(discovery.after.getTime(), now.getTime() - MessagePoller.RECONCILE_LOOKBACK_MS);
});

for (const matched of [true, false]) {
    test(`real manager/promise rejection owns exactly one error emission (matched=${matched})`, async () => {
        const { load, server } = harness();
        const { OutgoingMessageManager } = load(path.join(root, 'managers/outgoingMessageManager/index.ts'));
        const { MessagePromise } = load(path.join(root, 'managers/outgoingMessageManager/messagePromise.ts'));
        const { IMessageCache } = load(path.join(root, 'databases/imessage/pollers/index.ts'));
        const { MessagePoller } = load(path.join(root, 'databases/imessage/pollers/MessagePoller.ts'));
        server.messageManager = new OutgoingMessageManager();
        const emitted = [], rejected = [];
        server.emitMessageError = async m => emitted.push(m);
        // Bypass only constructor's two-minute timer; use real matching/reject/emission methods.
        const promise = Object.assign(Object.create(MessagePromise.prototype), {
            isResolved: false, text: matched ? 'test' : 'different', subject: '', sentAt: 0,
            isAttachment: false, chatGuid: 'chat', rejectPromise: e => rejected.push(e)
        });
        // Preserve the production promise contract while bypassing only its deadline.
        promise.promise = new Promise((resolve, reject) => {
            promise.resolvePromise = resolve;
            promise.rejectPromise = error => { rejected.push(error); reject(error); };
        });
        promise.promise.catch(() => {});
        server.messageManager.add(promise);
        const cache = new IMessageCache();
        const stale = message({ isSent: true, chats: [{ guid: 'chat', isGroup: false }] });
        const fresh = { ...stale, error: 5 };
        let reads = 0;
        const poller = new MessagePoller({ getMessages: async () => [[++reads < 3 ? stale : fresh], 1] }, cache);
        poller.processMessageEvent(message());
        poller.unsentIds = [1];
        const events = await poller.poll(new Date(2000));
        assert.equal(events.length + emitted.length, 1);
        assert.equal(emitted.length, matched ? 1 : 0);
        assert.equal(rejected.length, matched ? 1 : 0);
        assert.equal(cache.messageStates[fresh.guid].error, 5);
        assert.deepEqual(await poller.poll(new Date(2000)), []);
        assert.equal(emitted.length, matched ? 1 : 0);
    });
}
