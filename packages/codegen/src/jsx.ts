import { type ControlledProp, type ElementPropsExport, mergeControlledProps } from "@gtkx/config/elements";
import type { Library } from "./gir/library.js";
import type { PreparedStore, StoreOptions } from "./store/store-fs.js";
import {
    computeJsxFingerprint,
    FINGERPRINT_FILENAME,
    type JsxFingerprintInput,
    jsxStoreFreshness,
} from "./fingerprint.js";
import { externalPackageFor } from "./gir/external-namespaces.js";
import { type ModuleExport, readBuiltinElements } from "./react/element-config.js";
import { writeJsxStore } from "./store/jsx-store.js";
import { ELEMENTS_FILENAME, renderGeneratedElements } from "./store/jsx/generated-elements.js";
import { mergeOmittedProps, type OmittedProps } from "./store/jsx/omitted-props.js";
import { generateJsxFiles } from "./store/jsx/pipeline.js";
import { validateControlledProps } from "./store/jsx/props.js";

type RunJsxCodegenOptions = {
    getLibrary: () => Library;
    jsx: StoreOptions;
    userComponents: Record<string, ModuleExport>;
    userLazyElements: string[];
    userProps: Record<string, ElementPropsExport>;
    userOmittedProps: OmittedProps;
    userControlledProps: Record<string, Record<string, ControlledProp>>;
    isGiRegenerated: boolean;
    isForced: boolean;
};

type RunJsxCodegenResult = {
    isRegenerated: boolean;
    intrinsicElementCount: number;
    store?: PreparedStore;
};

const runJsxCodegen = async (options: RunJsxCodegenOptions): Promise<RunJsxCodegenResult> => {
    const builtin = await readBuiltinElements();
    const components = { ...builtin.components, ...options.userComponents };
    const lazyElements = [...builtin.lazyElements, ...options.userLazyElements];

    const userProps = Object.fromEntries(
        Object.entries(options.userProps).map(([name, ref]) => [
            name,
            { ...ref, composition: ref.composition ?? "intersection" },
        ]),
    );

    const props = { ...builtin.props, ...userProps };
    const omittedProps = mergeOmittedProps(builtin.omittedProps, options.userOmittedProps);
    const controlledProps = mergeControlledProps(builtin.controlledProps, options.userControlledProps);

    const fingerprintInput: JsxFingerprintInput = {
        reactVersion: options.jsx.version,
        components,
        lazyElements,
        props,
        omittedProps,
        controlledProps,
    };

    if (!options.isForced && !options.isGiRegenerated) {
        const { isFresh, intrinsicElementCount } = jsxStoreFreshness(options.jsx.storeDir, fingerprintInput);

        if (isFresh) {
            return { isRegenerated: false, intrinsicElementCount };
        }
    }

    const library = options.getLibrary();
    validateControlledProps(library, options.userControlledProps);

    const { namespaces, intrinsicElementCount, elements } = generateJsxFiles(library, {
        components,
        lazyElements,
        props,
        omittedProps,
        controlledProps,
    });

    const store = writeJsxStore({
        options: options.jsx,
        namespaces,
        externalPackages: storeExternalPackages(library),
        rawFiles: [
            {
                relativePath: FINGERPRINT_FILENAME,
                content: `${JSON.stringify(computeJsxFingerprint(fingerprintInput, intrinsicElementCount), null, 2)}\n`,
            },
            { relativePath: ELEMENTS_FILENAME, content: renderGeneratedElements(elements) },
        ],
    });

    return { isRegenerated: true, intrinsicElementCount, store };
};

const storeExternalPackages = (library: Library): string[] => {
    const packages: Set<string> = new Set();

    for (const namespace of library.namespaces.values()) {
        const packageName = externalPackageFor(namespace.name);

        if (packageName !== undefined) {
            packages.add(packageName);
        }
    }

    return [...packages];
};

export { runJsxCodegen };
