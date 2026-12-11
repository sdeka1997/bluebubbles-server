import * as os from "os";
import * as net from "net";
import { Sema } from "async-sema";
import { clamp, isEmpty, isNotEmpty } from "@server/helpers/utils";
import { TransactionPromise, TransactionResult } from "@server/managers/transactionManager/transactionPromise";
import { TransactionManager } from "@server/managers/transactionManager";

import { MAX_PORT, MIN_PORT } from "./Constants";
import { PrivateApiEventHandler } from "./eventHandlers";
import { PrivateApiTypingEventHandler } from "./eventHandlers/PrivateApiTypingEventHandler";
import { PrivateApiMessage } from "./apis/PrivateApiMessage";
import { PrivateApiChat } from "./apis/PrivateApiChat";
import { PrivateApiHandle } from "./apis/PrivateApiHandle";
import { PrivateApiAttachment } from "./apis/PrivateApiAttachment";
import { PrivateApiMode, PrivateApiModeConstructor } from "./modes";
import { ProcessDylibMode } from "./modes/ProcessDylibMode";
import { PrivateApiPingEventHandler } from "./eventHandlers/PrivateApiPingEventHandler";
import { PrivateApiFindMy } from "./apis/PrivateApiFindMy";
import { PrivateApiAddressEventHandler } from "./eventHandlers/PrivateApiAddressEventHandler";
import { PrivateApiFaceTimeStatusHandler } from "./eventHandlers/PrivateApiFaceTimeStatusHandler";
import { PrivateApiCloud } from "./apis/PrivateApiCloud";
import { PrivateApiFaceTime } from "./apis/PrivateApiFaceTime";
import { PrivateApiFindMyEventHandler } from "./eventHandlers/PrivateApiFindMyEventHandler";
import { Socket } from "../types";
import { v4 } from "uuid";
import { Loggable } from "../../lib/logging/Loggable";

// We only want to allow one write at a time
const writeLock = new Sema(1);
const MESSAGES_PROCESS = "com.apple.MobileSMS";
const EDIT_WITH_MENTIONS = "edit-message-with-mentions-v1";
// Includes LF (and optional CR). Keep the native receive cap aligned.
const MAX_HELPER_FRAME_BYTES = 16 * 1024 * 1024;

export class PrivateApiService extends Loggable {
    tag = "PrivateApiService";

    server: net.Server;

    clients: Socket[] = [];

    activeClients: Record<string, Socket> = {};

    // Also records which sockets have already registered, so a superseded socket cannot reclaim ownership.
    private messagesEditCapability = new WeakMap<Socket, boolean>();

    private mentionEditOwners = new Map<TransactionPromise, Socket>();
    private helperGeneration = 0;
    private mentionEditListener?: net.Server;

    restartCounter = 0;

    isRestarting = false;

    transactionManager: TransactionManager;

    eventHandlers: PrivateApiEventHandler[];

    mode: PrivateApiMode;

    modeType: PrivateApiModeConstructor;

    static get port(): number {
        return clamp(MIN_PORT + os.userInfo().uid - 501, MIN_PORT, MAX_PORT);
    }

    // Backwards compatibility getter.
    // Eventually, we probably want to remove this alias
    get helper(): boolean {
        return this.clients.length > 0;
    }

    get message(): PrivateApiMessage {
        return new PrivateApiMessage(this);
    }

    get chat(): PrivateApiChat {
        return new PrivateApiChat(this);
    }

    get handle(): PrivateApiHandle {
        return new PrivateApiHandle(this);
    }

    get attachment(): PrivateApiAttachment {
        return new PrivateApiAttachment(this);
    }

    get findmy(): PrivateApiFindMy {
        return new PrivateApiFindMy(this);
    }

    get cloud(): PrivateApiCloud {
        return new PrivateApiCloud(this);
    }

    get facetime(): PrivateApiFaceTime {
        return new PrivateApiFaceTime(this);
    }

    constructor() {
        super();
        this.restartCounter = 0;
        this.transactionManager = new TransactionManager();

        // Register the event handlers
        this.eventHandlers = [
            new PrivateApiTypingEventHandler(),
            new PrivateApiPingEventHandler(),
            new PrivateApiAddressEventHandler(),
            new PrivateApiFaceTimeStatusHandler(),
            new PrivateApiFindMyEventHandler()
        ];
    }

    async start(): Promise<void> {
        // Configure & start the listener
        this.log.debug("Starting Private API Helper Services...");
        const generation = this.helperGeneration;
        await this.configureServer();
        const listener = this.server;

        // we need to get the port to open the server on (to allow multiple users to use the bundle)
        // we'll base this off the users uid (a unique id for each user, starting from 501)
        // we'll subtract 501 to get an id starting at 0, incremented for each user
        // then we add this to the base port to get a unique port for the socket
        this.log.info(`Starting socket server on port ${PrivateApiService.port}`);
        listener.listen(PrivateApiService.port, "localhost", 511, () => {
            this.restartCounter = 0;
            if (listener === this.server && generation === this.helperGeneration) {
                this.mentionEditListener = listener;
            }
        });

        await this.startPerMode();
    }

    async startPerMode(): Promise<void> {
        try {
            const mode = "process-dylib";
            if (mode === "process-dylib") {
                this.modeType = ProcessDylibMode;
            } else {
                this.log.info(`Invalid Private API mode: ${mode}`);
                return;
            }

            await this.modeType.install();
            this.mode = new this.modeType();
            await this.mode.start();
        } catch (ex: any) {
            this.log.error(`Failed to start Private API: ${ex?.message ?? String(ex)}`);
            return;
        }
    }

    private getProcessByClientId(socketId: string): string | null {
        for (const key of Object.keys(this.activeClients)) {
            if (this.activeClients[key].id === socketId) {
                return key;
            }
        }

        return null;
    }

    registerClient(process: string, socket: Socket, advertisesMentionEdits = false) {
        if (process === MESSAGES_PROCESS) {
            if (!this.clients.includes(socket) || socket.destroyed || !socket.writable || socket.readableEnded) return;
            const previous = this.activeClients[process];
            if (this.messagesEditCapability.has(socket) && previous !== socket) return;
            this.messagesEditCapability.set(socket, advertisesMentionEdits);
            if (previous && (previous !== socket || !advertisesMentionEdits)) this.rejectMentionEdits(previous);
        }
        this.activeClients[process] = socket;
        this.emit("client-registered", { process, socket });
    }

    addClient(client: Socket) {
        this.clients.push(client);
        this.log.info(`Added socket client (Total: ${this.clients.length})`);
    }

    removeClient(client: Socket) {
        const proc = this.getProcessByClientId(client.id);
        this.log.debug(`Private API Helper (${proc ?? "Anonymous"}) disconnected!`);

        const idx = this.clients.indexOf(client);
        if (idx !== -1) {
            this.clients.splice(idx, 1);
            this.log.info(`Removed socket client (Total: ${this.clients.length})`);
        }

        if (proc && this.activeClients[proc] === client) {
            delete this.activeClients[proc];
        }
        if (this.activeClients[MESSAGES_PROCESS] === client) {
            delete this.activeClients[MESSAGES_PROCESS];
        }
        this.rejectMentionEdits(client);
    }

    private getMentionEditClient(): Socket | undefined {
        const client = this.activeClients[MESSAGES_PROCESS];
        if (client && this.messagesEditCapability.get(client) === true && this.clients.includes(client) &&
            !client.destroyed && client.writable && !client.readableEnded) {
            return client;
        }
    }

    private rejectMentionEdits(client: Socket) {
        for (const [transaction, owner] of this.mentionEditOwners) {
            if (owner === client && !transaction.isResolved) {
                transaction.reject(new Error("Messages helper ownership lost; edit outcome is unknown"));
            }
        }
    }

    async configureServer(): Promise<void> {
        return new Promise<void>((resolve, _) => {
            this.server = net.createServer((client: net.Socket) => {
                // Apply a UUID to the connection
                const socketId = v4();
                const socket = client as Socket;
                socket.setDefaultEncoding("utf8");
                socket.id = socketId;

                this.addClient(socket);
                this.log.info(`Private API Helper connected (UUID: ${socketId})!`);
                this.setupListeners(socket);

                socket.on("close", hadError => {
                    this.log.debug(`Socket Closed (${socketId}). Had Error: ${hadError}`);
                    this.removeClient(socket);
                });

                socket.on("end", () => {
                    this.log.debug(`Socket Ended by Client (${socketId})`);
                });

                socket.on("error", err => {
                    this.log.debug("An error occured in a BlueBubbles Private API Helper connection! Closing...");
                    this.log.debug(String(err));
                    socket.destroy();
                });
            });

            this.server.on("error", err => {
                this.log.warn("An error occured in the TCP Socket! Restarting");
                this.log.warn(err.toString());

                if (this.restartCounter <= 5) {
                    this.restartCounter += 1;
                    this.restart();
                } else {
                    this.log.info("Max restart count reached for Private API listener...");
                    this.stop();
                }
            });

            resolve();
        });
    }

    async onEvent(eventRaw: string, socket: net.Socket): Promise<void> {
        if (eventRaw == null) {
            this.log.info(`Received null data from BlueBubblesHelper!`);
            return;
        }

        // Data can contain multiple events, each split by the demiliter (\n)
        const eventData: string[] = String(eventRaw).split("\n");
        const uniqueEvents = [...new Set(eventData)];
        for (const event of uniqueEvents) {
            if (!event || event.trim().length === 0) continue;
            if (event == null) {
                this.log.info(`Failed to decode null BlueBubblesHelper data!`);
                continue;
            }

            // this.log.info(`Received data from BlueBubblesHelper: ${event}`, "debug");
            let data;

            // Handle in a timeout so that we handle each event asyncronously
            try {
                data = JSON.parse(event);
            } catch (e) {
                this.log.info(`Failed to decode BlueBubblesHelper data! ${event}, ${e}`);
                continue;
            }

            if (data == null) {
                this.log.warn("BlueBubblesHelper sent null data");
                continue;
            }

            if (data.transactionId) {
                try {
                    // Resolve the promise from the transaction manager
                    const idx = this.transactionManager.findIndex(data.transactionId);
                    if (idx >= 0) {
                        const transaction = this.transactionManager.promises[idx];
                        const owner = this.mentionEditOwners.get(transaction);
                        if (owner && (owner !== socket || owner !== this.getMentionEditClient())) continue;
                        if (isNotEmpty(data?.error ?? "")) {
                            transaction.reject(data.error);
                        } else {
                            const result = this.readTransactionData(data);
                            transaction.resolve(data.identifier, result);
                        }
                    }
                } catch (ex: any) {
                    this.log.info(`Failed to handle transaction! Error: ${ex?.message ?? String(ex)}`);
                }
            } else if (data.event) {
                for (const eventHandler of this.eventHandlers) {
                    try {
                        if (eventHandler.types.includes(data.event)) {
                            await eventHandler.handle(data, socket);
                        }
                    } catch (ex: any) {
                        this.log.info(`Failed to handle event, '${data.event}'! Error: ${ex?.message ?? String(ex)}`);
                    }
                }
            }
        }
    }

    setupListeners(socket: net.Socket) {
        // TCP chunks are not records. Decode UTF-8 only after assembling each line.
        let pending = Buffer.alloc(0);
        let used = 0;
        const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
        const clear = () => { pending = Buffer.alloc(0); used = 0; };
        socket.once("close", clear);
        socket.on("data", (chunk: Buffer) => {
            for (let offset = 0; offset < chunk.length && !socket.destroyed;) {
                const lf = chunk.indexOf(0x0a, offset);
                const end = lf === -1 ? chunk.length : lf;
                const size = end - offset;
                if (used + size >= MAX_HELPER_FRAME_BYTES) { // reserve one byte for LF
                    clear();
                    this.log.warn("Closing helper socket: frame exceeds byte limit");
                    socket.destroy();
                    return;
                }
                const buffered = used > 0 || lf === -1;
                if (buffered) {
                    const next = used + size;
                    if (next > pending.length) {
                        const grown = Buffer.allocUnsafe(Math.min(MAX_HELPER_FRAME_BYTES - 1,
                            Math.max(256, pending.length * 2, next)));
                        pending.copy(grown, 0, 0, used);
                        pending = grown;
                    }
                    if (size > 0) chunk.copy(pending, used, offset, end);
                    used = next;
                }
                if (lf === -1) return;
                const frame = buffered ? pending.subarray(0, used) : chunk.subarray(offset, end);
                clear();
                offset = lf + 1;
                let event: string;
                try {
                    event = decoder.decode(frame);
                } catch {
                    this.log.warn("Ignoring helper frame with invalid UTF-8");
                    continue;
                }
                void this.onEvent(event, socket);
            }
        });
    }

    private readTransactionData(response: NodeJS.Dict<any>) {
        // If there is a non-empty data key, return that
        if (isNotEmpty(response?.data)) return response.data;

        // Otherwise, strip the "standard" keys and return the rest as the data
        const data = { ...response };
        const stripKeys = ["transactionId", "error", "identifier"];
        for (const key of stripKeys) {
            if (Object.keys(data).includes(key)) {
                delete data[key];
            }
        }

        // Return null if there is no data
        if (isEmpty(data)) return null;
        return data;
    }

    get mentionEditProtocolVersion(): 0 | 1 {
        return this.acceptsMentionEdits() && this.getMentionEditClient() ? 1 : 0;
    }

    private acceptsMentionEdits(): boolean {
        return !this.isRestarting && this.mentionEditListener === this.server && !!this.server?.listening;
    }

    async writeData(
        action: string,
        data: NodeJS.Dict<any>,
        transaction?: TransactionPromise
    ): Promise<TransactionResult> {
        const msg = "Failed to send request to Private API!";
        const withMentions = action === EDIT_WITH_MENTIONS;
        const generation = this.helperGeneration;
        // A request entering after stop has advanced the generation must not queue for a future listener.
        if (withMentions && !this.acceptsMentionEdits()) {
            const error = new Error("Messages helper is unavailable for mention edits before dispatch");
            if (transaction && !transaction.isResolved) transaction.reject(error);
            throw error;
        }
        await writeLock.acquire();

        try {
            if (withMentions) {
                if (generation !== this.helperGeneration || !this.acceptsMentionEdits()) {
                    throw new Error("Messages helper stopped before dispatch");
                }
                // Resolve ownership after acquiring the write lock; never fall back to broadcast.
                const owner = this.getMentionEditClient();
                if (!owner || !transaction || transaction.isResolved) {
                    throw new Error("Current Messages helper is unavailable for mention edits");
                }
                const packet = `${JSON.stringify({ action, data, transactionId: transaction.transactionId })}\n`;
                this.mentionEditOwners.set(transaction, owner);
                this.transactionManager.add(transaction);
                const unbind = () => this.mentionEditOwners.delete(transaction);
                void transaction.promise.then(unbind, unbind);
                // Bind before the write (a reply may arrive immediately). Ownership loss or
                // timeout must also unblock us if the socket never calls its write callback.
                const result = transaction.promise.catch(error => {
                    if (error === "Transaction timeout") {
                        throw new Error("Messages helper reply timed out; edit outcome is unknown");
                    }
                    throw error;
                });
                const write = this.writeToClient(owner, packet).catch(() => {
                    throw new Error("Messages helper write failed; edit outcome is unknown");
                });
                await Promise.race([write, result]);
                return result;
            }

            // If we have a transaction, add it to the manager
            if (transaction) {
                this.transactionManager.add(transaction);
            }

            await new Promise<void>((resolve, reject) => {
                const d: NodeJS.Dict<any> = { action, data };

                // If we have a transaction, set the transaction ID for the request
                if (transaction) {
                    d.transactionId = transaction.transactionId;
                }

                // For each ocket client, write data
                this.writeToClients(`${JSON.stringify(d)}\n`).then(success => {
                    if (success) return resolve();
                    reject();
                });
            });

            // If we have a transaction, wait until the transaction is fulfilled to return
            if (transaction) {
                return transaction.promise;
            }
        } catch (ex: any) {
            if (withMentions) {
                if (transaction && !transaction.isResolved) transaction.reject(ex);
                throw ex;
            }
            this.log.debug(`${msg} ${ex?.message ?? ex}`);
        } finally {
            // Release the lock after a short delay.
            // This gives the other side a chance to process the data.
            setTimeout(() => writeLock.release(), 200);
        }

        return null;
    }

    private async writeToClients(data: string): Promise<boolean> {
        let success = false;
        for (const client of this.clients) {
            try {
                await this.writeToClient(client, data);
                success = true;
            } catch {
                // Do nothing
            }
        }

        // We are successful if at least one helper gets the message
        return success;
    }

    private async writeToClient(client: net.Socket, data: string): Promise<void> {
        return new Promise((resolve, reject) => {
            client.write(data, (err: Error) => {
                if (err) {
                    this.log.info(`Socket write error: ${err?.message ?? String(err)}`);
                    reject(err);
                } else {
                    resolve();
                }
            });
        });
    }

    destroySocketClients() {
        this.helperGeneration++;
        const messages = this.activeClients[MESSAGES_PROCESS];
        if (messages) this.rejectMentionEdits(messages);
        for (const client of this.clients) {
            if (client.destroyed) continue;
            client.destroy();
        }

        this.clients = [];
        this.activeClients = {};
    }

    async restart(): Promise<void> {
        // Guard against overlapping restarts (e.g. multiple rapid "error" events
        // on the socket server), which would otherwise race on this.server/this.mode.
        if (this.isRestarting) return;
        this.isRestarting = true;

        try {
            await this.stop();
            await this.start();
        } finally {
            this.isRestarting = false;
        }
    }

    async stop() {
        this.mentionEditListener = undefined;
        this.log.info(`Stopping Private API Helper...`);

        try {
            this.destroySocketClients();
        } catch (ex: any) {
            this.log.debug(`Failed to stop Private API Helpers! Error: ${ex.toString()}`);
        }

        try {
            if (this.server) {
                this.server.removeAllListeners();
                this.server.close();
                this.server = null;
            }
        } catch (ex: any) {
            this.log.debug(`Failed to stop Private API Helper! Error: ${ex.toString()}`);
        }

        await this.mode?.stop();
        this.log.info(`Private API Helper Stopped...`);
    }
}
