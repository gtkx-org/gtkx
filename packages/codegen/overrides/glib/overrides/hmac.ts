import { Hmac as HmacRecord } from "../glib.js";

declare module "../glib.js" {
    interface Hmac {
        /**
         * Gets the digest of the data given to `update`, as many bytes as the HMAC's checksum type produces.
         *
         * The HMAC is closed afterwards and can no longer be updated.
         *
         * @returns the digest
         * @since 2.30
         */
        getDigest(this: HmacRecord): Uint8Array<ArrayBuffer>;
    }
}

HmacRecord.prototype.getDigest = function (this: HmacRecord): Uint8Array<ArrayBuffer> {
    const hex = this.getString();

    return Uint8Array.from({ length: hex.length / 2 }, (_, index) =>
        Number.parseInt(hex.slice(index * 2, index * 2 + 2), 16),
    );
};
