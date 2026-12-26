import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { EventEmitter } from "node:events";
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import * as path from "node:path";
import test from "node:test";
import { runInNewContext } from "node:vm";
import ts from "typescript";

const packageRoot = process.cwd().endsWith("packages/server")
    ? process.cwd()
    : path.resolve(process.cwd(), "packages/server");
const sourcePath = path.join(packageRoot, "src/server/managers/cloudflareManager/index.ts");
const compiled = ts.transpileModule(readFileSync(sourcePath, "utf8"), {
    fileName: sourcePath,
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true }
}).outputText;

// Load the real manager without starting Electron, a tunnel, or application
// services. Only its external process/application boundaries are substituted.
function manager(resources: string, baseDir: string, arch: string) {
    const exported: Record<string, any> = {};
    class Logger extends EventEmitter {}
    runInNewContext(
        compiled,
        {
            exports: exported,
            process: { arch },
            require(name: string) {
                if (name === "path") return path;
                if (name === "@server/fileSystem") return { FileSystem: { resources, baseDir } };
                if (name === "@server/lib/logging/Loggable") return { Loggable: Logger };
                if (name === "@server/helpers/utils") return {};
                if (name === "@server")
                    return {
                        Server: () => {
                            throw new Error("Unexpected server startup");
                        }
                    };
                if (name === "@server/lib/ProcessSpawner")
                    return {
                        ProcessSpawner: class {
                            constructor() {
                                throw new Error("A real tunnel must not start in this test");
                            }
                        }
                    };
                throw new Error(`Unexpected dependency ${name}`);
            }
        },
        { filename: sourcePath }
    );
    return new exported.CloudflareManager() as { pidPath: string; daemonPath: string; cfgPath: string };
}

function snapshot(root: string): Array<[string, string]> {
    const out: Array<[string, string]> = [];
    function walk(dir: string) {
        for (const entry of readdirSync(dir, { withFileTypes: true })) {
            const full = path.join(dir, entry.name);
            if (entry.isDirectory()) walk(full);
            else out.push([path.relative(root, full), createHash("sha256").update(readFileSync(full)).digest("hex")]);
        }
    }
    walk(root);
    return out.sort(([a], [b]) => a.localeCompare(b));
}

for (const arch of ["arm64", "x64"]) {
    test(`Cloudflare PID writes use application data without mutating bundled resources (${arch})`, () => {
        const root = mkdtempSync(path.join(tmpdir(), "bb-cloudflare-pid-"));
        try {
            const resources = path.join(root, "BlueBubbles.app", "Contents", "Resources", "appResources");
            const baseDir = path.join(root, "Application Support", "profile with spaces", "bluebubbles-server");
            const bundled = path.join(resources, "macos", "daemons", "cloudflare");
            mkdirSync(bundled, { recursive: true });
            mkdirSync(baseDir, { recursive: true });
            writeFileSync(path.join(bundled, "cloudflared-config.yml"), "{}");
            // Legacy packaging may contain this file; new writes must leave it alone.
            writeFileSync(path.join(bundled, "cloudflare.pid"), "old-runtime-value\n");
            const before = snapshot(resources);
            const actual = manager(resources, baseDir, arch);
            writeFileSync(actual.pidPath, "12345\n");
            writeFileSync(actual.pidPath, "67890\n");

            assert.deepEqual(snapshot(resources), before, "PID updates must not invalidate signed bundle contents");
            assert.equal(actual.pidPath, path.join(baseDir, "cloudflare.pid"));
            assert.equal(readFileSync(actual.pidPath, "utf8"), "67890\n");
            assert.equal(actual.cfgPath, path.join(bundled, "cloudflared-config.yml"));
            assert.equal(actual.daemonPath, path.join(bundled, arch === "arm64" ? "arm64" : "x86", "cloudflared"));
        } finally {
            rmSync(root, { recursive: true, force: true });
        }
    });
}
