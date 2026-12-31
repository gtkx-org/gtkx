import type { ControlledProp, ElementPropsExport, ModuleExport } from "@gtkx/config/elements";
import type { RuntimeFuture } from "@gtkx/utils";
import { resolveTypelibPath } from "@gtkx/config/internal";
import { createHash, type Hash } from "node:crypto";
import { type Dirent, existsSync, readdirSync, readFileSync } from "node:fs";
import { basename, dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import type { BindingFlags } from "./gir/library.js";
import packageManifest from "../package.json" with { type: "json" };
import {
    hasFreshPropsDependencies,
    mapPropsDependencyPaths,
    propsDependenciesSchema,
    type PropsDependencies,
} from "./docs/props-dependencies.js";
import { EXTERNAL_NAMESPACES } from "./gir/external-namespaces.js";
import { locateGirFile } from "./gir/libraries.js";
import { locateTypelib } from "./gir/typelib.js";
import { readJsonFile } from "./json.js";

type GiFiles = { girFiles: string[]; typelibFiles: string[] };

type GiInputs = GiFiles & {
    libraries: string[];
    girPath: string[];
    storeVersion: string | undefined;
    future: BindingFlags;
    runtimeFuture?: RuntimeFuture | null;
};

type GiFingerprint = z.infer<typeof giFingerprintSchema>;

type DocsFingerprintInput = {
    resolveFrom: string;
    basePath: string;
    linkStyle: string;
    props: Record<string, ElementPropsExport>;
    omittedProps: Record<string, string[]>;
    acceptedChildTypes: Record<string, string[]>;
    lazyElements: string[];
    controlledProps: Record<string, Record<string, ControlledProp>>;
};

type DocsFingerprint = z.infer<typeof docsFingerprintSchema>;

type JsxFingerprintInput = {
    reactVersion: string;
    components: Record<string, ModuleExport>;
    lazyElements: string[];
    props: Record<string, ElementPropsExport>;
    omittedProps: Record<string, string[]>;
    controlledProps: Record<string, Record<string, ControlledProp>>;
};

type JsxFingerprint = z.infer<typeof jsxFingerprintSchema>;
type ElementConfigInput = Omit<JsxFingerprintInput, "reactVersion">;

const giFingerprintSchema = z.object({
    value: z.string(),
    girFiles: z.array(z.string()),
    typelibFiles: z.array(z.string()),
    libraries: z.array(z.string()),
});

const docsFingerprintSchema = z.object({
    value: z.string(),
    gi: giFingerprintSchema,
    props: propsDependenciesSchema,
});

const jsxFingerprintSchema = z.object({
    value: z.string(),
    intrinsicElementCount: z.number(),
});

const installedManifestSchema = z.object({ name: z.string(), version: z.string() });
const FINGERPRINT_FILENAME = ".codegen-fingerprint.json";
const PACKAGE_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const OVERRIDES_ROOT = join(PACKAGE_ROOT, "overrides");
const codegenHashCache: { value: string | undefined } = { value: undefined };

const sortAlpha = (values: string[]): string => values.toSorted().join(",");

const filesUnder = (root: string): string[] => {
    if (!existsSync(root)) {
        return [];
    }

    return readdirSync(root, { recursive: true, withFileTypes: true })
        .filter((entry: Dirent) => entry.isFile())
        .map((entry: Dirent) => join(entry.parentPath, entry.name));
};

const hashTree = (hash: Hash, label: string, root: string): void => {
    const files = filesUnder(root).toSorted();

    for (const file of files) {
        hash.update("\n");
        hash.update(join(label, relative(root, file)));
        hash.update("\0");
        hash.update(readFileSync(file));
    }
};

const tryResolve = (specifier: string): string | undefined => {
    try {
        return fileURLToPath(import.meta.resolve(specifier));
    } catch {
        return undefined;
    }
};

const manifestVersion = (path: string | undefined, name: string): string | undefined => {
    if (path === undefined) {
        return undefined;
    }

    const manifest = installedManifestSchema.safeParse(readJsonFile(path));

    return manifest.success && manifest.data.name === name ? manifest.data.version : undefined;
};

const packageRootFor = (name: string): string | undefined => {
    const entry = tryResolve(name);

    if (entry === undefined) {
        return undefined;
    }

    for (let directory = dirname(entry); directory !== dirname(directory); directory = dirname(directory)) {
        if (manifestVersion(join(directory, "package.json"), name) !== undefined) {
            return directory;
        }
    }

    return undefined;
};

const installedVersion = (name: string): string | undefined => {
    const direct = manifestVersion(tryResolve(`${name}/package.json`), name);

    if (direct !== undefined) {
        return direct;
    }

    const root = packageRootFor(name);

    return root === undefined ? undefined : manifestVersion(join(root, "package.json"), name);
};

const dependencyVersions = (): string[] =>
    Object.entries(packageManifest.dependencies)
        .filter(([name]) => !name.startsWith("@types/"))
        .map(([name, range]) => `${name}@${installedVersion(name) ?? range}`)
        .toSorted();

const hashPackageCode = (hash: Hash, label: string, root: string): void => {
    const source = join(root, "src");

    if (existsSync(source)) {
        hashTree(hash, join(label, "src"), source);

        return;
    }

    hashTree(hash, join(label, "dist"), join(root, "dist"));
};

const computeCodegenHash = (): string => {
    const hash = createHash("sha256");
    hash.update(dependencyVersions().join(","));
    hashPackageCode(hash, "codegen", PACKAGE_ROOT);
    hashTree(hash, "overrides", OVERRIDES_ROOT);

    for (const name of ["@gtkx/config", "@gtkx/utils"]) {
        const root = packageRootFor(name);

        if (root !== undefined) {
            hashPackageCode(hash, name, root);
        }
    }

    return hash.digest("hex");
};

const codegenHash = (): string => (codegenHashCache.value ??= computeCodegenHash());

const hashGi = (inputs: GiInputs): string => {
    const hash = createHash("sha256");
    hash.update(codegenHash());
    hash.update("\n");
    hash.update(JSON.stringify(EXTERNAL_NAMESPACES));
    hash.update("\n");
    hash.update(JSON.stringify(inputs.libraries));
    hash.update("\n");
    hash.update(String(inputs.storeVersion));
    hash.update("\n");
    hash.update(JSON.stringify([inputs.future, inputs.runtimeFuture]));

    for (const file of [...inputs.girFiles, ...inputs.typelibFiles]) {
        hash.update("\n");
        hash.update(basename(file));
        hash.update("\0");
        hash.update(readFileSync(file));
    }

    return hash.digest("hex");
};

const computeGiFingerprint = (inputs: GiInputs): GiFingerprint => ({
    value: hashGi(inputs),
    girFiles: inputs.girFiles.map((file) => basename(file)),
    typelibFiles: inputs.typelibFiles.map((file) => basename(file)),
    libraries: inputs.libraries,
});

const readSentinel = (storeDir: string): unknown => readJsonFile(join(storeDir, FINGERPRINT_FILENAME));

const locateRecordedFiles = (sentinel: GiFingerprint, inputs: GiInputs): GiFiles | undefined => {
    if (JSON.stringify(sentinel.libraries) !== JSON.stringify(inputs.libraries)) {
        return undefined;
    }

    try {
        const girFiles = sentinel.girFiles.map((file) => locateGirFile(basename(file, ".gir"), inputs.girPath));
        const typelibFiles = locateRecordedTypelibs(sentinel.typelibFiles, girFiles, inputs.future);

        return typelibFiles === undefined ? undefined : { girFiles, typelibFiles };
    } catch {
        return undefined;
    }
};

const recordedGiValue = (sentinel: GiFingerprint, inputs: GiInputs): string | undefined => {
    const files = locateRecordedFiles(sentinel, inputs);

    return files === undefined ? undefined : hashGi({ ...inputs, ...files });
};

const locateRecordedTypelibs = (recorded: string[], girFiles: string[], future: BindingFlags): string[] | undefined => {
    const typelibPath = recorded.length === 0 ? [] : resolveTypelibPath(future.v3UseGlitter);

    const located = recorded.map((file) => {
        const identifier = basename(file, ".typelib");
        const girFile = girFiles.find((gir) => basename(gir, ".gir") === identifier);

        return girFile === undefined ? undefined : locateTypelib(identifier, girFile, typelibPath);
    });

    return located.every((file) => file !== undefined) ? located : undefined;
};

const findFreshGiFiles = (giStoreDir: string, inputs: GiInputs): GiFiles | undefined => {
    const sentinel = giFingerprintSchema.safeParse(readSentinel(giStoreDir));

    if (!sentinel.success) {
        return undefined;
    }

    const files = locateRecordedFiles(sentinel.data, inputs);

    return files !== undefined && hashGi({ ...inputs, ...files }) === sentinel.data.value ? files : undefined;
};

const isGiFingerprintFresh = (fingerprint: GiFingerprint, inputs: GiInputs): boolean =>
    recordedGiValue(fingerprint, inputs) === fingerprint.value;

const hashDocs = (giValue: string, input: DocsFingerprintInput, propsValue: string): string =>
    createHash("sha256")
        .update(
            JSON.stringify([
                giValue,
                propsValue,
                input.basePath,
                input.linkStyle,
                serializeElementProps(input.props),
                serializeStringLists(input.omittedProps),
                serializeStringLists(input.acceptedChildTypes),
                sortAlpha(input.lazyElements),
                serializeControlledProps(input.controlledProps),
            ]),
        )
        .digest("hex");

const computeDocsFingerprint = (
    inputs: GiInputs,
    input: DocsFingerprintInput,
    props: PropsDependencies,
): DocsFingerprint => {
    const gi = computeGiFingerprint(inputs);

    return {
        value: hashDocs(gi.value, input, props.value),
        gi,
        props: mapPropsDependencyPaths(props, (path) => relative(input.resolveFrom, path)),
    };
};

const isDocsOutputFresh = (outDir: string, inputs: GiInputs, input: DocsFingerprintInput): boolean => {
    const parsed = docsFingerprintSchema.safeParse(readSentinel(outDir));

    if (!parsed.success) {
        return false;
    }

    const sentinel = parsed.data;
    const giValue = recordedGiValue(sentinel.gi, inputs);

    return (
        giValue !== undefined &&
        hashDocs(giValue, input, sentinel.props.value) === sentinel.value &&
        hasFreshPropsDependencies(mapPropsDependencyPaths(sentinel.props, (path) => resolve(input.resolveFrom, path)))
    );
};

const serializeModuleExports = (map: Record<string, ModuleExport>): [string, string, string][] =>
    Object.keys(map)
        .toSorted()
        .map((type) => [type, map[type]?.module ?? "", map[type]?.export ?? ""]);

const serializeElementProps = (map: Record<string, ElementPropsExport>): [string, string, string, string, string][] =>
    Object.keys(map)
        .toSorted()
        .map((type) => [
            type,
            map[type]?.module ?? "",
            map[type]?.export ?? "",
            map[type]?.composition ?? "",
            sortAlpha(map[type]?.constructOnly ?? []),
        ]);

const serializeStringLists = (map: Record<string, string[]>): [string, string][] =>
    Object.keys(map)
        .toSorted()
        .map((type) => [type, sortAlpha(map[type] ?? [])]);

const serializeControlledProps = (map: Record<string, Record<string, ControlledProp>>): [string, unknown[]][] =>
    Object.keys(map)
        .toSorted()
        .map((type) => {
            const props = map[type] ?? {};

            return [
                type,
                Object.keys(props)
                    .toSorted()
                    .map((prop) => [prop, props[prop]]),
            ];
        });

const serializeElementConfig = (input: ElementConfigInput): unknown[] => [
    serializeModuleExports(input.components),
    input.lazyElements.toSorted(),
    serializeElementProps(input.props),
    serializeStringLists(input.omittedProps),
    ...(Object.keys(input.controlledProps).length === 0 ? [] : [serializeControlledProps(input.controlledProps)]),
];

const hashJsx = (input: JsxFingerprintInput): string =>
    createHash("sha256")
        .update(JSON.stringify([codegenHash(), input.reactVersion, ...serializeElementConfig(input)]))
        .digest("hex");

const hashElementConfig = (input: ElementConfigInput): string =>
    createHash("sha256")
        .update(JSON.stringify(serializeElementConfig(input)))
        .digest("hex");

const computeJsxFingerprint = (input: JsxFingerprintInput, intrinsicElementCount: number): JsxFingerprint => ({
    value: hashJsx(input),
    intrinsicElementCount,
});

const jsxStoreFreshness = (
    jsxStoreDir: string,
    input: JsxFingerprintInput,
): { isFresh: boolean; intrinsicElementCount: number } => {
    const parsed = jsxFingerprintSchema.safeParse(readSentinel(jsxStoreDir));

    if (!parsed.success) {
        return { isFresh: false, intrinsicElementCount: 0 };
    }

    const sentinel = parsed.data;

    return sentinel.value === hashJsx(input)
        ? { isFresh: true, intrinsicElementCount: sentinel.intrinsicElementCount }
        : { isFresh: false, intrinsicElementCount: 0 };
};

export {
    FINGERPRINT_FILENAME,
    computeGiFingerprint,
    computeDocsFingerprint,
    findFreshGiFiles,
    isGiFingerprintFresh,
    isDocsOutputFresh,
    computeJsxFingerprint,
    hashElementConfig,
    jsxStoreFreshness,
    type DocsFingerprintInput,
    type GiFiles,
    type GiInputs,
    type GiFingerprint,
    type JsxFingerprintInput,
};
