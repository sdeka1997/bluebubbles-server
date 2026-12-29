import { generateUuid } from "@server/helpers/utils";

export type TransactionId = string;

export enum TransactionType {
    CHAT,
    MESSAGE,
    ATTACHMENT,
    HANDLE,
    FIND_MY,
    OTHER
}

export type TransactionResult = {
    type: TransactionType;
    identifier: string;
    data?: any;
};

export class TransactionPromise {
    promise: Promise<TransactionResult>;

    private resolvePromise: (value: any) => void;

    private rejectPromise: (reason?: any) => void;

    transactionId: string;

    type: TransactionType;

    private deadline: ReturnType<typeof setTimeout>;

    isResolved = false;

    errored = false;

    error: any;

    constructor(type: TransactionType) {
        // Create a promise and save the "callbacks"
        this.promise = new Promise((resolve, reject) => {
            this.resolvePromise = resolve;
            this.rejectPromise = reject;
        });

        // Hook into the resolve and rejects so we can set flags based on the status
        this.promise.catch((err: any) => {
            this.errored = true;
            this.error = err;
        });

        this.transactionId = generateUuid();
        this.type = type;

        // Create a timeout for how long until we "error-out".
        // 2 minute timeout for transactions
        this.deadline = setTimeout(() => {
            if (this.isResolved) return;

            // This will trigger our hook handlers, created in the constructor
            this.reject("Transaction timeout");
        }, 30000 * 2 * 2);
    }

    resolve(value: TransactionId, data?: any) {
        if (this.isResolved) return;
        this.isResolved = true;
        clearTimeout(this.deadline);
        this.deadline = undefined;
        const output: TransactionResult = {
            type: this.type,
            identifier: value
        };

        // Add additional data if needed
        if (data) output.data = data;

        // Resolve the promise
        this.resolvePromise(output as TransactionResult);
    }

    reject(reason?: any) {
        if (this.isResolved) return;
        this.isResolved = true;
        clearTimeout(this.deadline);
        this.deadline = undefined;
        this.rejectPromise(reason);
    }

    isSame(transactionId: string) {
        return this.transactionId === transactionId;
    }
}
