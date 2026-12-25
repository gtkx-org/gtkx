import { createLogger, type Logger } from "@gtkx/utils";
import { isUtf8 } from "node:buffer";
import { textBuffer } from "./native.js";

const REPLACEMENT_CHARACTER = "\u{FFFD}";
const EXCERPT_LENGTH = 20;

const log: Logger = createLogger("runtime");
const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { ignoreBOM: true });
const end = new DataView(textBuffer.buffer, 0, 4);
const lengths = new DataView(textBuffer.buffer);
const textStart = end.getUint32(0, true);
const textSpace = textBuffer.subarray(textStart);
let openScopes = 0;
let isInvalidTextRefused = false;
let hasWarnedOfInvalidText = false;

/**
 * Runs `run` in a scope of the buffer shared with native code. The text written there while `run`
 * runs, by the runtime or by native code, stays in place until `run` returns and then gives its
 * space back, so a call made meanwhile, such as one from a callback, writes past it.
 */
const withTextScope = <T>(run: () => T): T => {
    const mark = end.getUint32(0, true);
    openScopes += 1;
    try {
        return run();
    } finally {
        openScopes -= 1;
        end.setUint32(0, mark, true);
    }
};

/**
 * Encodes `value` as UTF-8 into the buffer shared with native code while a scope is open and the
 * buffer has room, and into a new array otherwise. Native code copies the bytes before the call
 * runs.
 */
const encodeText = (value: string): Uint8Array => {
    if (openScopes === 0) {
        return encoder.encode(value);
    }
    const offset = end.getUint32(0, true);
    if (value.length <= textBuffer.length - offset) {
        const target = offset === textStart ? textSpace : textBuffer.subarray(offset);
        const { read, written } = encoder.encodeInto(value, target);
        if (read === value.length) {
            end.setUint32(0, offset + written, true);

            return textBuffer.subarray(offset, offset + written);
        }
    }

    return encoder.encode(value);
};

/**
 * Makes a string native code returns that is not valid UTF-8 throw, as GJS does and as `future.v3InvalidTextErrors`
 * asks, instead of reading as text with replacement characters.
 */
const refuseInvalidText = (): void => {
    isInvalidTextRefused = true;
};

const reportInvalidText = (text: string): void => {
    const position = text.indexOf(REPLACEMENT_CHARACTER);
    const excerpt = text.slice(Math.max(0, position - EXCERPT_LENGTH), position + EXCERPT_LENGTH);
    const message = `A native library returned text that is not valid UTF-8: ${JSON.stringify(excerpt)}`;

    if (isInvalidTextRefused) {
        throw new TypeError(message);
    }

    if (process.env.NODE_ENV !== "production" && !hasWarnedOfInvalidText) {
        hasWarnedOfInvalidText = true;
        log.warn(`${message}. GTKX 3 will throw here; set future.v3InvalidTextErrors to throw now.`);
    }
};

const decode = (bytes: Uint8Array): string => {
    const text = decoder.decode(bytes);

    if (text.includes(REPLACEMENT_CHARACTER) && !isUtf8(bytes)) {
        reportInvalidText(text);
    }

    return text;
};

/**
 * Decodes a string native code returned: the offset of its bytes in the shared buffer, which a
 * NUL ends, or the bytes themselves when they did not fit there.
 */
const decodeText = (value: number | Uint8Array): string =>
    typeof value === "number" ? decode(textBuffer.subarray(value, textBuffer.indexOf(0, value))) : decode(value);

/**
 * Decodes the strings of a string array native code returned: one text that holds them separated
 * by NULs, given as the offset in the shared buffer of its length, a little-endian 32-bit count of
 * the bytes that follow, or as the text's bytes when it did not fit there.
 */
const decodeTextArray = (value: number | Uint8Array): string[] => {
    const text =
        typeof value === "number" ? textBuffer.subarray(value + 4, value + 4 + lengths.getUint32(value, true)) : value;

    return decode(text).split("\0");
};

export { decodeText, decodeTextArray, encodeText, refuseInvalidText, withTextScope };
