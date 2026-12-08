import { PRIORITY_DEFAULT } from "@gtkx/gi/glib";
import { FileEnumerator, type FileInfo, InputStream } from "../gio.js";

const CHUNK_SIZE = 65_536;

const BATCH_SIZE = 32;

declare module "../gio.js" {
    interface InputStream {
        /**
         * Reads the stream to its end with `for await`, yielding each chunk as a new `Uint8Array` of at most
         * 64 KiB, the size of a Node file stream's chunks. The stream closes when the loop finishes, breaks,
         * returns or throws, and when a read fails, as a Node `Readable` is destroyed.
         *
         * @returns an async iterator over the stream's chunks
         * @throws A `GLib.Error` from the loop when a read fails.
         * @example
         * const chunks: Uint8Array[] = [];
         * for await (const chunk of await file.readAsync(GLib.PRIORITY_DEFAULT)) {
         *     chunks.push(chunk);
         * }
         * const text = new TextDecoder().decode(Buffer.concat(chunks));
         */
        [Symbol.asyncIterator](): AsyncGenerator<Uint8Array<ArrayBuffer>, void, undefined>;
    }

    interface FileEnumerator {
        /**
         * Lists the remaining files with `for await`, yielding one `Gio.FileInfo` per file. Files are requested
         * 32 at a time, as a Node `Dir` buffers its entries. The enumerator closes when the loop finishes, breaks,
         * returns or throws, and when a request fails.
         *
         * @returns an async iterator over the enumerated files
         * @throws A `GLib.Error` from the loop when a request fails.
         * @example
         * const enumerator = await Gio.File.newForPath("/usr").enumerateChildrenAsync(
         *     "standard::name",
         *     Gio.FileQueryInfoFlags.NONE,
         *     GLib.PRIORITY_DEFAULT,
         * );
         * for await (const info of enumerator) {
         *     console.log(info.getName());
         * }
         */
        [Symbol.asyncIterator](): AsyncGenerator<FileInfo, void, undefined>;
    }
}

InputStream.prototype[Symbol.asyncIterator] = async function* (
    this: InputStream,
): AsyncGenerator<Uint8Array<ArrayBuffer>, void, undefined> {
    try {
        for (;;) {
            const chunk = (await this.readBytesAsync(CHUNK_SIZE, PRIORITY_DEFAULT)).getData() ?? new Uint8Array();

            if (chunk.length === 0) {
                return;
            }

            yield chunk;
        }
    } finally {
        await this.closeAsync(PRIORITY_DEFAULT);
    }
};

FileEnumerator.prototype[Symbol.asyncIterator] = async function* (
    this: FileEnumerator,
): AsyncGenerator<FileInfo, void, undefined> {
    try {
        for (;;) {
            const infos = await this.nextFilesAsync(BATCH_SIZE, PRIORITY_DEFAULT);

            if (infos.length === 0) {
                return;
            }

            yield* infos;
        }
    } finally {
        await this.closeAsync(PRIORITY_DEFAULT);
    }
};
