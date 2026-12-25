/**
 * Optional hints the helper uses to find a chat when this Mac doesn't know its GUID
 * (e.g. after a new Mac or a chat.db reset): the Messages group ID, then, for 1:1 chats,
 * the participant's address on the given service.
 */
export type ChatLookup = {
    groupId?: string | null;
    participants?: string[] | string | null;
    service?: string | null;
    createGroup?: boolean | string | null;
};

const isFilledString = (value: unknown): value is string => typeof value === "string" && value.length > 0;
const explicitlyCreatesGroup = (lookup?: ChatLookup | null): boolean =>
    lookup?.createGroup === true || lookup?.createGroup === "true";

/**
 * Group creation is a Private-API-only operation for an explicitly provisional target.
 * Validate before an awaiter, attachment copy, or AppleScript side effect is created.
 */
export const assertCreateGroupTransport = (
    chatGuid: string,
    method: string,
    lookup?: ChatLookup | null
): void => {
    if (!explicitlyCreatesGroup(lookup)) return;
    if (method !== "private-api") {
        throw new Error("Explicit group creation requires the Private API send method");
    }
    if (!chatGuid.startsWith("new-group;-;")) {
        throw new Error("Explicit group creation requires a provisional new-group chat GUID");
    }
};

/**
 * Adds any valid lookup hints to a helper payload. Without hints the payload is returned unchanged.
 */
export const withChatLookup = <T extends Record<string, any>>(data: T, lookup?: ChatLookup | null): T => {
    const result: Record<string, any> = { ...data };
    if (isFilledString(lookup?.groupId)) result.groupId = lookup.groupId;

    // Form data sends a single participant as a plain string
    const participants = (Array.isArray(lookup?.participants) ? lookup.participants : [lookup?.participants]).filter(
        isFilledString
    );
    if (participants.length > 0) result.participants = participants;

    if (isFilledString(lookup?.service)) result.service = lookup.service;
    if (explicitlyCreatesGroup(lookup)) result.createGroup = true;
    return result as T;
};
