import type { Plugin, Rollup } from "vite";
import { MagicString } from "magic-string";
import { posix } from "node:path";
import { editedCode, prependStatement } from "../internal/entry-imports.js";
import { BUNDLE_FILENAME } from "./esm-extension.js";

type Chunks = Record<string, Rollup.RenderedChunk>;

const reachableNames = (fileName: string, importsFor: (name: string) => string[]): Set<string> => {
    const names = new Set([fileName]);

    for (const name of names) {
        for (const imported of importsFor(name)) {
            names.add(imported);
        }
    }

    return names;
};

const lazyChunkNames = (chunks: Chunks, fileName: string): string[] => {
    const importsFor = (name: string): string[] => chunks[name]?.imports ?? [];
    const allImportsFor = (name: string): string[] => [...importsFor(name), ...(chunks[name]?.dynamicImports ?? [])];

    return [...reachableNames(fileName, allImportsFor).difference(reachableNames(fileName, importsFor))]
        .filter((name) => name in chunks)
        .map((name) => posix.relative(posix.dirname(fileName), name));
};

const holdChunks = (
    names: string[],
): string => `import { open as __gtkxOpen, readFileSync as __gtkxReadFileSync } from "node:fs";
import * as __gtkxNodeModule from "node:module";
{
    const files = new Map();
    for (const name of ${JSON.stringify(names)}) {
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

        const names = lazyChunkNames(chunks, chunk.fileName);

        return names.length === 0 ? null : editedCode(prependStatement(new MagicString(code), holdChunks(names)));
    },
});

export { gtkxLazyChunks };
