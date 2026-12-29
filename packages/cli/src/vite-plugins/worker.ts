import type { Plugin, Rollup } from "vite";
import { basename, extname } from "node:path";
import { WORKER_URL_RE } from "./asset-specifier.js";
import { ESM_EXTENSION } from "./esm-extension.js";
import { pathDigest } from "./path-digest.js";
import { stripQuery } from "./strip-query.js";

type WorkerReplacement = {
    start: number;
    end: number;
    referenceId: string;
};

type WorkerReferences = {
    byModule: Map<string, string>;
    claimed: Set<string>;
};

type EmitContext = {
    context: Rollup.PluginContext;
    references: WorkerReferences;
    root: string;
};

type SourceRange = {
    start: number;
    end: number;
};

type ScanContext = {
    code: string;
    id: string;
    nonCode: SourceRange[];
};

type HoistedWorkerUrl = {
    name: string;
    specifier: string;
};

type TransformResult = {
    code: string;
    map: null;
} | null;

const RELATIVE_SPECIFIER = String.raw`(?<quote>["'])(?<specifier>\.{1,2}\/[^"']+)\k<quote>`;
const URL_CALL = String.raw`new\s+URL\s*\(\s*${RELATIVE_SPECIFIER}\s*,\s*import\.meta\.url\s*\)`;
const URL_DECLARATION = String.raw`(?:const|let|var)\s+(?<name>[A-Za-z_$][\w$]*)\s*(?::[^=;\n]+)?=\s*`;
const BLOCK_COMMENT = String.raw`\/\*[\s\S]*?\*\/`;
const LINE_COMMENT = String.raw`\/\/[^\n]*`;
const DOUBLE_QUOTED = String.raw`"(?:[^"\\\n]|\\[\s\S])*"`;
const SINGLE_QUOTED = String.raw`'(?:[^'\\\n]|\\[\s\S])*'`;
const TEMPLATE_LITERAL = String.raw`\`(?:[^\`\\]|\\[\s\S])*\``;
const WORKER_URL = new RegExp(URL_CALL, "g");
const HOISTED_WORKER_URL = new RegExp(URL_DECLARATION + URL_CALL, "g");
const WORKER_CONSTRUCTION = /new\s+(?:\w+\.)?Worker\s*\(\s*$/;
const FORK_CALL = /(?<![\w$.])(?:\w+\.)?fork\s*\(\s*(?:(?:\w+\.)?fileURLToPath\s*\(\s*)?$/;

const NON_CODE = new RegExp(
    [BLOCK_COMMENT, LINE_COMMENT, DOUBLE_QUOTED, SINGLE_QUOTED, TEMPLATE_LITERAL].join("|"),
    "g",
);

const WORKER_DIR = "workers";

const workerFileName = (root: string, id: string): string => {
    const path = stripQuery(id);
    const stem = basename(path, extname(path));

    return `${WORKER_DIR}/${stem}-${pathDigest(root, id)}${ESM_EXTENSION}`;
};

const nonCodeRanges = (code: string): SourceRange[] =>
    code
        .matchAll(NON_CODE)
        .map((match) => ({ start: match.index, end: match.index + match[0].length }))
        .toArray();

const isCodePosition = (scan: ScanContext, index: number): boolean =>
    scan.nonCode.every((range) => index < range.start || index >= range.end);

const isEntryArgument = (code: string, matchIndex: number): boolean => {
    const preceding = code.slice(0, matchIndex);

    return WORKER_CONSTRUCTION.test(preceding) || FORK_CALL.test(preceding);
};

const hasEntryCandidate = (code: string): boolean =>
    code.includes("import.meta.url") && (code.includes("Worker") || code.includes("fork"));

const workerUrlReference = (referenceId: string): string => `import.meta.ROLLUP_FILE_URL_${referenceId}`;

const workerUrlExpression = (relativePath: string): string => {
    const specifier = relativePath.startsWith(".") ? relativePath : `./${relativePath}`;

    return `new URL(${JSON.stringify(specifier)}, import.meta.url)`;
};

const workerPathModule = (referenceId: string): Rollup.SourceDescription => ({
    code: `import { fileURLToPath } from "node:url";\nexport default fileURLToPath(${workerUrlReference(referenceId)});`,
    map: { mappings: "" },
    moduleType: "js",
});

const inlineWorkerExample = (specifier: string): string =>
    `new Worker(new URL(${JSON.stringify(specifier)}, import.meta.url))`;

const hoistedWorkerError = (scan: ScanContext, hoisted: HoistedWorkerUrl): Error =>
    new Error(
        `${stripQuery(scan.id)}: the worker URL for ${JSON.stringify(hoisted.specifier)} is bound to ` +
            `"${hoisted.name}" before it reaches "new Worker". gtkx build emits a worker chunk only for a URL ` +
            `written inside the construction. Write ${inlineWorkerExample(hoisted.specifier)} instead.`,
    );

const unresolvedEntryError = (scan: ScanContext, specifier: string): Error =>
    new Error(
        `${stripQuery(scan.id)}: the specifier ${JSON.stringify(specifier)} does not resolve to a module, ` +
            "so no chunk can be emitted for it. Correct the path so it leads to the source file, or its `.js` name.",
    );

const claimWorker = (emit: EmitContext, resolvedId: string): string => {
    const existing = emit.references.byModule.get(resolvedId);

    if (existing !== undefined) {
        return existing;
    }

    const referenceId = emit.context.emitFile({
        type: "chunk",
        id: resolvedId,
        fileName: workerFileName(emit.root, resolvedId),
    });

    emit.references.byModule.set(resolvedId, referenceId);
    emit.references.claimed.add(referenceId);

    return referenceId;
};

const isRewritableUrl = (scan: ScanContext, match: RegExpExecArray): boolean =>
    isCodePosition(scan, match.index) && isEntryArgument(scan.code, match.index);

const replacementFor = async (
    emit: EmitContext,
    scan: ScanContext,
    match: RegExpExecArray,
): Promise<WorkerReplacement | null> => {
    const specifier = match.groups?.specifier;

    if (specifier === undefined || !isRewritableUrl(scan, match)) {
        return null;
    }

    const resolved = await emit.context.resolve(specifier, scan.id);

    if (resolved === null) {
        throw unresolvedEntryError(scan, specifier);
    }

    return { start: match.index, end: match.index + match[0].length, referenceId: claimWorker(emit, resolved.id) };
};

const collectReplacements = async (emit: EmitContext, scan: ScanContext): Promise<WorkerReplacement[]> => {
    const pending = scan.code
        .matchAll(WORKER_URL)
        .map((match) => replacementFor(emit, scan, match))
        .toArray();

    const found = await Promise.all(pending);

    return found.filter((entry) => entry !== null);
};

const hasWorkerArgument = (scan: ScanContext, name: string): boolean => {
    const escaped = name.replaceAll("$", String.raw`\$`);
    const pattern = new RegExp(String.raw`new\s+(?:\w+\.)?Worker\s*\(\s*${escaped}\s*[,)]`, "g");

    return scan.code.matchAll(pattern).some((match) => isCodePosition(scan, match.index));
};

const hoistedUrlFor = (scan: ScanContext, match: RegExpExecArray): HoistedWorkerUrl | null => {
    const name = match.groups?.name;
    const specifier = match.groups?.specifier;

    if (name === undefined || specifier === undefined || !isCodePosition(scan, match.index)) {
        return null;
    }

    return { name, specifier };
};

const findHoistedWorkerUrl = (scan: ScanContext): HoistedWorkerUrl | null =>
    scan.code
        .matchAll(HOISTED_WORKER_URL)
        .map((match) => hoistedUrlFor(scan, match))
        .find((entry) => entry !== null && hasWorkerArgument(scan, entry.name)) ?? null;

const applyReplacements = (code: string, replacements: WorkerReplacement[]): string => {
    let output = "";
    let cursor = 0;

    for (const { start, end, referenceId } of replacements) {
        output += code.slice(cursor, start) + workerUrlReference(referenceId);
        cursor = end;
    }

    return output + code.slice(cursor);
};

const transformWorkerUrls = async (emit: EmitContext, code: string, id: string): Promise<TransformResult> => {
    if (!hasEntryCandidate(code)) {
        return null;
    }

    const scan: ScanContext = { code, id, nonCode: nonCodeRanges(code) };
    const hoisted = findHoistedWorkerUrl(scan);

    if (hoisted !== null) {
        throw hoistedWorkerError(scan, hoisted);
    }

    const replacements = await collectReplacements(emit, scan);

    return replacements.length === 0 ? null : { code: applyReplacements(code, replacements), map: null };
};

function gtkxWorker(root: string): Plugin {
    const references: WorkerReferences = { byModule: new Map(), claimed: new Set() };

    return {
        name: "gtkx:worker",
        apply: "build",

        load: {
            order: "pre",
            filter: { id: WORKER_URL_RE },

            handler(id) {
                return workerPathModule(claimWorker({ context: this, references, root }, stripQuery(id)));
            },
        },

        transform(code, id) {
            return transformWorkerUrls({ context: this, references, root }, code, id);
        },

        resolveFileUrl: {
            order: "pre",
            handler({ referenceId, relativePath }) {
                return references.claimed.has(referenceId) ? workerUrlExpression(relativePath) : null;
            },
        },
    };
}

export { gtkxWorker, WORKER_DIR };
