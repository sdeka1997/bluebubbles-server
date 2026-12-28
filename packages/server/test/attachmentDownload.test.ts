export {};
// Host-only regression: executes the actual router, retrieval interface and
// poll helper with synthetic metadata/native-API/filesystem boundaries.
const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createRequire } = require('node:module');
const root = process.env.ISSUE25_SERVER_ROOT || path.resolve(process.cwd(), '../..');
const ts = createRequire(path.join(root, 'package.json'))('typescript');
const base = path.join(root, 'packages/server/src/server');
const routerPath = process.env.ISSUE25_ROUTER_PATH || path.join(base, 'api/http/api/v1/routers/attachmentRouter.ts');

function load(source: string, name: string, imports: Record<string, any>, globals: Record<string, any> = {}): any {
    const module: { exports: any } = { exports: {} };
    const code = ts.transpileModule(source, {
        compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, esModuleInterop: true }
    }).outputText;
    vm.runInNewContext(code, {
        module, exports: module.exports,
        require(name) {
            assert.ok(name in imports, `Unexpected dependency: ${name}`);
            return imports[name];
        }, ...globals
    }, { filename: name });
    return module.exports;
}

function scenario({ resident = false, enabled = true, missing = false, fail = false, neverReady = false,
                    pendingPath = null, fileStillMissing = false } = {}) {
    const counts = { nativeDownloads: 0, lookups: 0, streams: 0, waits: 0 };
    const pending = { guid: 'synthetic-asset', filePath: pendingPath, transferState: 0, getMimeType: () => 'image/jpeg' };
    const ready = { guid: pending.guid, filePath: '/synthetic/materialized', transferState: 5,
        getMimeType: () => 'image/png' };
    let current = resident ? ready : pending;
    let fileReady = resident;
    const isEmpty = value => value == null || value === '';
    const errors: Record<string, any> = {};
    for (const name of ['BadRequest', 'NotFound', 'ServerError']) {
        errors[name] = class extends Error {
            kind: string;
            constructor(data) { super(data.error); this.kind = name; }
        };
    }
    const server = {
        iMessageRepo: { async getAttachment() { counts.lookups++; return missing ? null : current; } },
        repo: { getConfig: () => enabled },
        privateApi: { attachment: { async downloadPurged(guid) {
            counts.nativeDownloads++;
            assert.equal(guid, pending.guid);
            if (fail) throw new Error('synthetic native retrieval failure');
            if (!neverReady) { current = ready; fileReady = !fileStillMissing; }
        } } },
        log() {}
    };
    const nativeFs = { existsSync: candidate => fileReady && candidate === ready.filePath };
    const fileSystem = { getRealPath: value => value };
    const utilsSource = fs.readFileSync(path.join(base, 'helpers/utils.ts'), 'utf8');
    const ast = ts.createSourceFile('utils.ts', utilsSource, ts.ScriptTarget.Latest, true);
    let initializer;
    for (const statement of ast.statements) {
        if (!ts.isVariableStatement(statement)) continue;
        for (const declaration of statement.declarationList.declarations) {
            if (declaration.name.getText(ast) === 'resultAwaiter') initializer = declaration.initializer.getText(ast);
        }
    }
    assert.ok(initializer);
    const polling = load('exports.resultAwaiter = ' + initializer, 'actual-resultAwaiter.ts', {}, {
        waitMs: async () => { counts.waits++; }
    });
    const utility = { isEmpty, isNotEmpty: value => !isEmpty(value),
        isTruthyBool: value => value === true || value === 'true' || value === '1',
        resultAwaiter: polling.resultAwaiter };
    const imports: Record<string, any> = {
        electron: { nativeImage: {} }, fs: nativeFs, '@server': { Server: () => server },
        '@server/fileSystem': { FileSystem: fileSystem }, '@server/helpers/utils': utility,
        '@server/databases/imessage/helpers/utils': { convertImage: async () => null, convertAudio: async () => null },
        '../responses/errors': errors,
        '../responses/success': { FileStream: class {
            file: string;
            mime: string;
            constructor(_ctx, file, mime) { this.file = file; this.mime = mime; }
            send() { counts.streams++; return { file: this.file, mime: this.mime }; }
        } },
        '@server/api/serializers/AttachmentSerializer': {}
    };
    const producer = load(fs.readFileSync(path.join(base, 'api/interfaces/attachmentInterface.ts'), 'utf8'),
        'actual-attachmentInterface.ts', imports);
    imports['@server/api/interfaces/attachmentInterface'] = producer;
    const { AttachmentRouter } = load(fs.readFileSync(routerPath, 'utf8'), 'actual-attachmentRouter.ts', imports);
    return { counts, errors,
        download: (query = {}) => AttachmentRouter.download({
            params: { guid: pending.guid }, request: { query: { original: 'true', ...query } }
        }) };
}

test('existing nonresident metadata retrieves Apple content and serves fresh metadata', async () => {
    const s = scenario();
    assert.deepEqual(await s.download(), { file: '/synthetic/materialized', mime: 'image/png' });
    assert.equal(s.counts.nativeDownloads, 1);
    assert.equal(s.counts.streams, 1);
    assert.equal(s.counts.lookups, 2);
});
test('resident files stream directly without native retrieval', async () => {
    const s = scenario({ resident: true, enabled: false });
    assert.equal((await s.download()).file, '/synthetic/materialized');
    assert.equal(s.counts.nativeDownloads, 0);
});
test('force=false preserves a nonresident failure without native action', async () => {
    const s = scenario();
    await assert.rejects(s.download({ force: 'false' }), e => e.kind === 'ServerError');
    assert.equal(s.counts.nativeDownloads, 0);
});
test('disabled native capability does not initiate retrieval', async () => {
    const s = scenario({ enabled: false });
    await assert.rejects(s.download(), e => e.kind === 'ServerError');
    assert.equal(s.counts.nativeDownloads, 0);
});
test('unknown asset is not passed as an undefined native download target', async () => {
    const s = scenario({ missing: true });
    await assert.rejects(s.download(), e => e.kind === 'NotFound');
    assert.equal(s.counts.nativeDownloads, 0);
});
test('native retrieval failure never becomes a successful stream', async () => {
    const s = scenario({ fail: true });
    await assert.rejects(s.download());
    assert.equal(s.counts.nativeDownloads, 1);
    assert.equal(s.counts.streams, 0);
});
test('native retrieval deadline preserves failure and the existing polling bound', async () => {
    const s = scenario({ neverReady: true });
    await assert.rejects(s.download());
    assert.equal(s.counts.nativeDownloads, 1);
    assert.equal(s.counts.waits, 120);
    assert.equal(s.counts.streams, 0);
});
test('an existing path string with a missing file also initiates native retrieval', async () => {
    const s = scenario({ pendingPath: '/synthetic/evicted-original' });
    assert.equal((await s.download()).file, '/synthetic/materialized');
    assert.equal(s.counts.nativeDownloads, 1);
});
test('native completion metadata without a materialized file never streams', async () => {
    const s = scenario({ fileStillMissing: true });
    await assert.rejects(s.download(), e => e.kind === 'ServerError');
    assert.equal(s.counts.nativeDownloads, 1);
    assert.equal(s.counts.streams, 0);
});
test('force=false still serves a resident file with no native retrieval', async () => {
    const s = scenario({ resident: true });
    assert.equal((await s.download({ force: 'false' })).file, '/synthetic/materialized');
    assert.equal(s.counts.nativeDownloads, 0);
});
