import fs from "fs";
import { MultiFileWatcher } from "@server/lib/MultiFileWatcher";
import type { FileChangeEvent } from "@server/lib/MultiFileWatcher";
import { Loggable } from "@server/lib/logging/Loggable";
import { Sema } from "async-sema";
import { IMessageCache, IMessagePoller } from "../pollers";
import { MessageRepository } from "..";
import { waitMs } from "@server/helpers/utils";
import { Server } from "@server";

const DEFAULT_POLL_DEBOUNCE_MS = 500;

const getPollDebounceMs = (): number => {
    const configured = Server()?.repo?.getConfig("db_poll_interval") as number;
    return typeof configured === "number" && configured >= DEFAULT_POLL_DEBOUNCE_MS
        ? configured
        : DEFAULT_POLL_DEBOUNCE_MS;
};

export class IMessageListener extends Loggable {
    tag = "IMessageListener";

    stopped: boolean;

    filePaths: string[];

    watcher: MultiFileWatcher;

    repo: MessageRepository;

    processLock: Sema;

    pollers: IMessagePoller[];

    cache: IMessageCache;

    lastCheck = 0;

    private lifetime: object | null = null;

    private changeTask?: { lifetime: object | null; promise: Promise<void> };

    constructor({ filePaths, repo, cache }: { filePaths: string[], repo: MessageRepository, cache: IMessageCache }) {
        super();

        this.filePaths = filePaths;
        this.repo = repo;
        this.pollers = [];
        this.cache = cache;
        this.stopped = false;
        this.processLock = new Sema(1);
    }

    stop() {
        this.stopped = true;
        this.lifetime = null;
        this.changeTask = undefined;
        const watcher = this.watcher;
        this.watcher = null;
        try { watcher?.stop(); } finally {
            watcher?.removeAllListeners();
            this.removeAllListeners();
        }
    }

    addPoller(poller: IMessagePoller) {
        this.pollers.push(poller);
    }

    getEarliestModifiedDate() {
        let earliest = new Date();
        for (const filePath of this.filePaths) {
            const stat = fs.statSync(filePath);
            if (stat.mtime < earliest) {
                earliest = stat.mtime;
            }
        }

        return earliest;
    }

    async start() {
        if (this.lifetime) return;
        const lifetime = this.lifetime = {};
        this.stopped = false;
        try {
            this.lastCheck = this.getEarliestModifiedDate().getTime() - 60000;
            // Seed the same one-minute window before watching for changes.
            await this.poll(new Date(this.lastCheck), false);
            if (this.lifetime !== lifetime) return;
            const watcher = this.watcher = new MultiFileWatcher(this.filePaths);
            watcher.on("change", async (event: FileChangeEvent) => {
                if (this.lifetime === lifetime) await this.handleChangeEvent(event);
            });
            watcher.on("error", error => {
                this.log.error(`Failed to watch database files: ${this.filePaths.join(", ")}`);
                this.log.debug(`Error: ${error}`);
            });
            watcher.start();
        } catch (error) {
            if (this.lifetime === lifetime) this.stop();
            throw error;
        }
    }

    async handleChangeEvent(event: FileChangeEvent) {
        if (this.stopped) return;
        const lifetime = this.lifetime;
        if (this.changeTask?.lifetime === lifetime) return this.changeTask.promise;
        const task = { lifetime, promise: undefined as Promise<void> };
        task.promise = (async () => {
            try {
                await waitMs(getPollDebounceMs());
                if (!this.stopped && this.lifetime === lifetime) await this.processChangeEvent(event, lifetime);
            } finally {
                if (this.changeTask === task) this.changeTask = undefined;
            }
        })();
        this.changeTask = task;
        return task.promise;
    }

    private async processChangeEvent(event: FileChangeEvent, lifetime: object | null) {
        await this.processLock.acquire();
        try {
            if (this.stopped || this.lifetime !== lifetime) return;
            const now = Date.now();
            let prevTime = this.lastCheck;
    
            if (prevTime <= 0 || prevTime > now) {
                this.log.debug(`Previous time is invalid (${prevTime}), setting to now...`);
                prevTime = now;
            } else if (now - prevTime > 86400000) {
                this.log.debug(`Previous time is > 24 hours ago, setting to 24 hours ago...`);
                prevTime = now - 86400000;
            }
    
            let afterTime = prevTime - 30000;
            if (afterTime > now) {
                afterTime = now;
            }
            await this.poll(new Date(afterTime));
            if (this.stopped || this.lifetime !== lifetime) return;
            this.lastCheck = now;
    
            this.cache.trimCaches();
            Server().messageManager.prune();
            if (this.processLock.nrWaiting() > 0) {
                await waitMs(100);
            }
        } catch (error) {
            this.log.error(`Error handling change event: ${error}`);
        } finally {
            this.processLock.release();
        }
    }

    async poll(after: Date, emitResults = true) {
        const lifetime = this.lifetime;
        for (const poller of this.pollers) {
            if (this.stopped || this.lifetime !== lifetime) return;
            const results = await poller.poll(after);
            if (this.stopped || this.lifetime !== lifetime) return;

            if (emitResults) {
                for (const result of results) {
                    if (this.stopped || this.lifetime !== lifetime) return;
                    this.emit(result.eventType, result.data);
                    await waitMs(10);
                }
            }
        }
    }
}
