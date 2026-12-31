import type { Plugin, Rollup } from "vite";
import { MagicString } from "magic-string";
import { posix } from "node:path";
import { editedCode, prependStatement } from "../internal/entry-imports.js";
import { BUNDLE_FILENAME } from "./esm-extension.js";

type Chunks = Record<string, Rollup.RenderedChunk>;

const reachableChunks = (
    chunks: Chunks,
    fileName: string,
    getImports: (chunk: Rollup.RenderedChunk) => string[],
): Set<string> => {
    const reached = new Set([fileName]);

    for (const reachedName of reached) {
        const chunk = chunks[reachedName];

        for (const imported of chunk === undefined ? [] : getImports(chunk)) {
            if (chunks[imported] !== undefined) {
                reached.add(imported);
            }
        }
    }

    return reached;
};

const lazyChunkNames = (chunks: Chunks, entry: Rollup.RenderedChunk): string[] => {
    const loaded = reachableChunks(chunks, entry.fileName, ({ imports }) => imports);

    const reachable = reachableChunks(chunks, entry.fileName, ({ imports, dynamicImports }) => [
        ...imports,
        ...dynamicImports,
    ]);

    return [...reachable.difference(loaded)].map((name) => posix.relative(posix.dirname(entry.fileName), name));
};

const holdChunks = (names: string[]): string => `import {
    open as __gtkxOpen,
    readFileSync as __gtkxReadFileSync,
} from "node:fs";
import * as __gtkxNodeModule from "node:module";
{
    const files = new Map();
    for (const name of ${JSON.stringify(names, null, 1)}) {
        const url = new URL(name, import.meta.url);
        __gtkxOpen(url, (error, file) => {
            if (error === null) files.set(url.href, file);
        });
    }
    __gtkxNodeModule.registerHooks?.({
        resolve(specifier, context, nextResolve) {
            const url = URL.parse(specifier, context.parentURL)?.href;
            return files.has(url) ? { url, format: "module", shortCircuit: true } : nextResolve(specifier, context);
        },
        load(url, context, nextLoad) {
            const file = files.get(url);
            return file === undefined
                ? nextLoad(url, context)
                : { format: "module", source: __gtkxReadFileSync(file), shortCircuit: true };
        },
    });
}
`;

const gtkxLazyChunks = (): Plugin => ({
    name: "gtkx:lazy-chunks",
    apply: "build",

    renderChunk(code, chunk, _options, { chunks }) {
        if (!chunk.isEntry || chunk.fileName === BUNDLE_FILENAME) {
            return null;
        }

        const names = lazyChunkNames(chunks, chunk);

        return names.length === 0 ? null : editedCode(prependStatement(new MagicString(code), holdChunks(names)));
    },
});

export { gtkxLazyChunks };
