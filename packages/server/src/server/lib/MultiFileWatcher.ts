import EventEmitter from "events";
import fs from "fs";

export type FileStat = fs.Stats | null | undefined;

export type FileChangeHandlerCallback = (event: FileChangeEvent) => Promise<void>;

export type FileChangeEvent = {
    currentStat: FileStat;
    prevStat: FileStat;
    filePath: string;
};

export class MultiFileWatcher extends EventEmitter {
    tag = "MultiFileWatcher";

    private readonly filePaths: string[];

    private watchers: fs.FSWatcher[] = [];

    private previousStats: Record<string, FileStat> = {};

    constructor(filePaths: string[]) {
        super();
        this.filePaths = filePaths;
    }

    private lifetime: object | null = null;

    start() {
        if (this.lifetime) return;
        const lifetime = this.lifetime = {};
        try {
            for (const filePath of this.filePaths) this.watchFile(filePath, lifetime);
        } catch (error) {
            this.stop();
            throw error;
        }
    }

    private watchFile(filePath: string, lifetime: object) {
        // Load the initial stats if the file exists
        if (fs.existsSync(filePath)) {
            this.previousStats[filePath] = fs.statSync(filePath);
        }

        const watcher = fs.watch(filePath, { encoding: "utf8", persistent: false, recursive: false });
        watcher.on("change", async (eventType, _) => {
            if (eventType !== "change" || this.lifetime !== lifetime) return;
            try {
                const currentStat = await fs.promises.stat(filePath);
                if (this.lifetime !== lifetime) return;
                const prevStat = this.previousStats[filePath];
                this.previousStats[filePath] = currentStat;
                this.emit("change", { filePath, prevStat: { ...prevStat }, currentStat: { ...currentStat } });
            } catch (error) {
                if (this.lifetime === lifetime) this.emit("error", error);
            }
        });

        watcher.on("error", error => {
            if (this.lifetime === lifetime) this.emit("error", error);
        });

        this.watchers.push(watcher);
    }

    stop() {
        this.lifetime = null;
        const watchers = this.watchers;
        this.watchers = [];
        this.previousStats = {};
        let firstError: unknown;
        for (const watcher of watchers) {
            try { watcher.close(); } catch (error) { firstError ??= error; }
        }
        if (firstError) throw firstError;
    }
}
