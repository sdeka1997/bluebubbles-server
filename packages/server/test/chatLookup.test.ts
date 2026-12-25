import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import test from "node:test";

import { assertCreateGroupTransport, withChatLookup } from "../src/server/api/privateApi/chatLookup";

const payload = { chatGuid: "iMessage;-;+15550001111", message: "hi", partIndex: 0 };

test("old clients send exactly the same helper payload", () => {
    assert.deepEqual(withChatLookup(payload, undefined), payload);
    assert.deepEqual(withChatLookup(payload, null), payload);
    assert.deepEqual(withChatLookup(payload, {}), payload);
    assert.deepEqual(withChatLookup(payload, { createGroup: false }), payload);
});

test("group id, participants and service are passed through to the helper", () => {
    assert.deepEqual(
        withChatLookup(payload, {
            groupId: "4F2C1D7E-0000-4000-8000-000000000001",
            participants: ["+15550001111"],
            service: "iMessage"
        }),
        {
            ...payload,
            groupId: "4F2C1D7E-0000-4000-8000-000000000001",
            participants: ["+15550001111"],
            service: "iMessage"
        }
    );
});

test("explicit group creation is passed through only when true", () => {
    assert.deepEqual(
        withChatLookup(payload, {
            participants: ["+155****1111", "a@example.com"],
            service: "iMessage",
            createGroup: true
        }),
        {
            ...payload,
            participants: ["+155****1111", "a@example.com"],
            service: "iMessage",
            createGroup: true
        }
    );
});

test("a single form-data participant becomes a one-item list", () => {
    assert.deepEqual(withChatLookup(payload, { participants: "+15550001111" }), {
        ...payload,
        participants: ["+15550001111"]
    });
});

test("empty or malformed lookup values are dropped", () => {
    assert.deepEqual(
        withChatLookup(payload, { groupId: "", participants: ["", 7, null] as any, service: 1 as any }),
        payload
    );
});

test("all message routes forward the explicit group-creation flag", () => {
    const packageRoot = process.cwd().endsWith("packages/server")
        ? process.cwd()
        : resolve(process.cwd(), "packages/server");
    const source = readFileSync(resolve(packageRoot, "src/server/api/http/api/v1/routers/messageRouter.ts"), "utf8");
    const matches = source.match(/chatLookup: \{ groupId, participants, service, createGroup \}/g) ?? [];
    assert.equal(matches.length, 4);
});

test("multipart send confirmation reloads every attachment for client reconciliation", () => {
    const packageRoot = process.cwd().endsWith("packages/server")
        ? process.cwd()
        : resolve(process.cwd(), "packages/server");
    const source = readFileSync(resolve(packageRoot, "src/server/api/interfaces/messageInterface.ts"), "utf8");
    const multipartStart = source.indexOf("static async sendMultipart");
    const multipartEnd = source.indexOf("static async searchMessagesPrivateApi", multipartStart);
    const multipart = source.slice(multipartStart, multipartEnd);

    assert.match(multipart, /getMessage\(result\.identifier, true, true\)/);
});

test("explicit group creation requires a provisional GUID and Private API", () => {
    for (const createGroup of [true, "true"] as const) {
        assert.throws(
            () => assertCreateGroupTransport("new-group;-;fixture", "apple-script", { createGroup }),
            /Private API/
        );
        assert.throws(
            () => assertCreateGroupTransport("iMessage;+;ordinary", "private-api", { createGroup }),
            /provisional new-group/
        );
        assert.doesNotThrow(() =>
            assertCreateGroupTransport("new-group;-;fixture", "private-api", { createGroup })
        );
    }
});

test("non-creation values do not change existing transport behavior", () => {
    for (const createGroup of [false, "false", 1, null, undefined]) {
        assert.doesNotThrow(() =>
            assertCreateGroupTransport("ordinary-chat", "apple-script", { createGroup } as any)
        );
    }
});

test("text and attachment entry points guard creation before transport selection", () => {
    const packageRoot = process.cwd().endsWith("packages/server")
        ? process.cwd()
        : resolve(process.cwd(), "packages/server");
    const source = readFileSync(resolve(packageRoot, "src/server/api/interfaces/messageInterface.ts"), "utf8");
    const guard = "assertCreateGroupTransport(chatGuid, method, chatLookup);";
    assert.equal(source.split(guard).length - 1, 2);

    const textStart = source.indexOf("static async sendMessageSync");
    const attachmentStart = source.indexOf("static async sendAttachmentSync");
    const textGuard = source.indexOf(guard, textStart);
    const textAction = source.indexOf("ActionHandler.sendMessage", textStart);
    const attachmentGuard = source.indexOf(guard, attachmentStart);
    const attachmentCopy = source.indexOf("FileSystem.copyAttachment", attachmentStart);
    assert.ok(textStart >= 0 && textGuard > textStart && textGuard < textAction);
    assert.ok(attachmentStart >= 0 && attachmentGuard > attachmentStart && attachmentGuard < attachmentCopy);
});

test("lookup values never override the chat guid", () => {
    assert.equal(withChatLookup(payload, { chatGuid: "other" } as any).chatGuid, payload.chatGuid);
});
