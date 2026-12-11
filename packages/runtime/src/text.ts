import { textBuffer } from "./native.js";

const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { ignoreBOM: true });
const end = new DataView(textBuffer.buffer, 0, 4);
const lengths = new DataView(textBuffer.buffer);
const textStart = end.getUint32(0, true);
const textSpace = textBuffer.subarray(textStart);
let openScopes = 0;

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
 * Decodes a string native code returned: the offset of its bytes in the shared buffer, which a
 * NUL ends, or the bytes themselves when they did not fit there.
 */
const decodeText = (value: number | Uint8Array): string =>
    typeof value === "number"
        ? decoder.decode(textBuffer.subarray(value, textBuffer.indexOf(0, value)))
        : decoder.decode(value);

/**
 * Decodes the strings of a string array native code returned: one text that holds them separated
 * by NULs, given as the offset in the shared buffer of its length, a little-endian 32-bit count of
 * the bytes that follow, or as the text's bytes when it did not fit there.
 */
const decodeTextArray = (value: number | Uint8Array): string[] => {
    const text =
        typeof value === "number" ? textBuffer.subarray(value + 4, value + 4 + lengths.getUint32(value, true)) : value;

    return decoder.decode(text).split("\0");
};

export { decodeText, decodeTextArray, encodeText, withTextScope };
