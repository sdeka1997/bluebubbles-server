import {
    TransactionPromise,
    TransactionResult,
    TransactionType
} from "@server/managers/transactionManager/transactionPromise";
import { PrivateApiAction } from ".";
import type { TextFormatting } from "@server/api/types";
import { isMinCatalina, isMinMonterey } from "@server/env";
import { toHelperReaction } from "@server/api/reactions";
import { ChatLookup, withChatLookup } from "../chatLookup";

export type EditMentionRange = { location: number; length: number; mention: string };

export class PrivateApiMessage extends PrivateApiAction {
    tag = "PrivateApiMessage";

    async send(
        chatGuid: string,
        message: string,
        attributedBody: Record<string, any> = null,
        textFormatting: TextFormatting = null,
        subject: string = null,
        effectId: string = null,
        selectedMessageGuid: string = null,
        partIndex = 0,
        ddScan = false,
        chatLookup: ChatLookup = null
    ): Promise<TransactionResult> {
        const action = "send-message";
        this.throwForNoMissingFields(action, [chatGuid, message]);
        const request = new TransactionPromise(TransactionType.MESSAGE);

        const data: any = withChatLookup(
            {
                chatGuid,
                subject,
                message,
                attributedBody,
                // Commented out until confirmation that the helper dylib supports this.
                // textFormatting,
                effectId,
                selectedMessageGuid,
                partIndex
            },
            chatLookup
        );

        if (isMinCatalina) {
            data.ddScan = ddScan ? 1 : 0;
        }

        return this.sendApiMessage("send-message", data, request);
    }

    async sendMultipart(
        chatGuid: string,
        parts: Record<string, any>[],
        attributedBody: Record<string, any> = null,
        subject: string = null,
        effectId: string = null,
        selectedMessageGuid: string = null,
        partIndex = 0,
        ddScan = false,
        chatLookup: ChatLookup = null
    ): Promise<TransactionResult> {
        const action = "send-multipart";
        this.throwForNoMissingFields(action, [chatGuid, parts]);
        const request = new TransactionPromise(TransactionType.MESSAGE);

        const data: any = withChatLookup(
            {
                chatGuid,
                subject,
                parts,
                attributedBody,
                effectId,
                selectedMessageGuid,
                partIndex
            },
            chatLookup
        );

        if (isMinMonterey) {
            data.ddScan = ddScan ? 1 : 0;
        }

        return this.sendApiMessage(action, data, request);
    }

    async react(
        chatGuid: string,
        selectedMessageGuid: string,
        reactionType: string,
        partIndex?: number,
        chatLookup: ChatLookup = null
    ): Promise<TransactionResult> {
        const action = "send-reaction";
        this.throwForNoMissingFields(action, [chatGuid, selectedMessageGuid, reactionType]);

        const payload: Record<string, any> = {
            chatGuid,
            selectedMessageGuid,
            ...toHelperReaction(reactionType),
            partIndex: partIndex ?? 0
        };

        const request = new TransactionPromise(TransactionType.MESSAGE);
        return this.sendApiMessage(
            action,
            withChatLookup(payload, chatLookup),
            request
        );
    }

    async edit({
        chatGuid,
        messageGuid,
        editedMessage,
        backwardsCompatMessage,
        partIndex,
        mentionRanges
    }: {
        chatGuid: string;
        messageGuid: string;
        editedMessage: string;
        backwardsCompatMessage: string;
        partIndex: number;
        mentionRanges?: EditMentionRange[];
    }): Promise<TransactionResult> {
        const hasMentions = Boolean(mentionRanges?.length);
        const action = hasMentions ? "edit-message-with-mentions-v1" : "edit-message";
        this.throwForNoMissingFields(action, [chatGuid, messageGuid, editedMessage, backwardsCompatMessage, partIndex]);
        const request = new TransactionPromise(TransactionType.MESSAGE);
        return this.sendApiMessage(
            action,
            {
                chatGuid,
                messageGuid,
                editedMessage,
                backwardsCompatibilityMessage: backwardsCompatMessage,
                partIndex,
                ...(hasMentions ? { mentionRanges } : {})
            },
            request
        );
    }

    async unsend({
        chatGuid,
        messageGuid,
        partIndex
    }: {
        chatGuid: string;
        messageGuid: string;
        partIndex: number;
    }): Promise<TransactionResult> {
        const action = "unsend-message";
        this.throwForNoMissingFields(action, [chatGuid, messageGuid, partIndex]);

        const request = new TransactionPromise(TransactionType.MESSAGE);
        return this.sendApiMessage(
            action,
            {
                chatGuid,
                messageGuid,
                partIndex
            },
            request
        );
    }

    async getEmbeddedMedia(chatGuid: string, messageGuid: string): Promise<TransactionResult> {
        const action = "balloon-bundle-media-path";
        this.throwForNoMissingFields(action, [chatGuid, messageGuid]);
        const request = new TransactionPromise(TransactionType.MESSAGE);
        return this.sendApiMessage(action, { chatGuid, messageGuid }, request);
    }

    async notify(chatGuid: string, messageGuid: string): Promise<TransactionResult> {
        const action = "notify-anyways";
        this.throwForNoMissingFields(action, [chatGuid, messageGuid]);
        const request = new TransactionPromise(TransactionType.MESSAGE);
        return this.sendApiMessage(action, { chatGuid, messageGuid }, request);
    }

    async search(query: string, matchType: string): Promise<TransactionResult> {
        const action = "search-messages";
        this.throwForNoMissingFields(action, [query, matchType]);
        const request = new TransactionPromise(TransactionType.MESSAGE);
        return this.sendApiMessage(action, { query, matchType }, request);
    }
}
