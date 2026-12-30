import type { Config } from "@gtkx/config";
import { mergeOmittedProps } from "@gtkx/codegen";
import { readBuiltinElementsForDocs, removeDocs, writeDocs } from "@gtkx/codegen/internal";
import { mergeControlledProps } from "@gtkx/config/elements";
import {
    resolveAcceptedChildTypes,
    resolveControlledProps,
    resolveElementProps,
    resolveFuture,
    resolveLazyElements,
    resolveOmittedProps,
} from "@gtkx/config/internal";
import { join } from "node:path";

type WriteReferenceOptions = {
    root: string;
    config: Config;
    girPath: string[];
    libraries: string[];
    declarationDir: string;
    isEnabled: boolean;
    isForced?: boolean;
};

type ElementOptions = Pick<
    Parameters<typeof writeDocs>[0],
    "props" | "acceptedChildTypes" | "omittedProps" | "lazyElements" | "controlledProps" | "future"
>;

type ReferenceResult = {
    isRegenerated: boolean;
    elements: number;
    namespaces: number;
};

const REFERENCE_PATH = ".gtkx/reference";
const SKIPPED: ReferenceResult = { isRegenerated: false, elements: 0, namespaces: 0 };

const resolveElementOptions = async (config: Config, root: string): Promise<ElementOptions> => {
    const builtin = await readBuiltinElementsForDocs();

    return {
        props: { ...builtin.props, ...resolveElementProps(config.elements, root) },
        acceptedChildTypes: { ...builtin.acceptedChildTypes, ...resolveAcceptedChildTypes(config.elements) },
        omittedProps: mergeOmittedProps(builtin.omittedProps, resolveOmittedProps(config.elements)),
        lazyElements: [...builtin.lazyElements, ...resolveLazyElements(config.elements)],
        controlledProps: mergeControlledProps(builtin.controlledProps, resolveControlledProps(config.elements)),
        future: resolveFuture(config),
    };
};

const writeReference = async (options: WriteReferenceOptions): Promise<ReferenceResult> => {
    const { root, config, girPath, libraries } = options;

    if (!options.isEnabled) {
        removeDocs(join(root, REFERENCE_PATH));

        return SKIPPED;
    }

    if (girPath.length === 0 || libraries.length === 0) {
        return SKIPPED;
    }

    const { isRegenerated, namespaces } = writeDocs({
        libraries,
        girPath,
        outDir: join(root, REFERENCE_PATH),
        resolveFrom: root,
        declarationDir: options.declarationDir,
        basePath: REFERENCE_PATH,
        linkStyle: "file",
        ...(await resolveElementOptions(config, root)),
        isForced: options.isForced === true,
    });

    return {
        isRegenerated,
        elements: namespaces.reduce((total, namespace) => total + namespace.elements.length, 0),
        namespaces: namespaces.length,
    };
};

export { REFERENCE_PATH, resolveElementOptions, writeReference, type ReferenceResult };
