import type { RuntimeFuture } from "@gtkx/utils";
import type { Library } from "./gir/library.js";
import type { PreparedStore, StoreOptions } from "./store/store-fs.js";
import { computeGiFingerprint } from "./fingerprint.js";
import { externalPackageFor } from "./gir/external-namespaces.js";
import { getNamespace, listedLibraries, resolveBoundLibraries } from "./gir/libraries.js";
import { type GirNamespace, namespaceDirectory } from "./gir/namespace.js";
import { type GiNamespaceInput, type SplitNamespaces, writeGiStore } from "./store/gi-store.js";
import { collectGeneratedLibraries } from "./store/gi/generated-libraries.js";
import { collectNamespaceIncludes } from "./store/gi/namespace-includes.js";
import { generateNamespaceModule } from "./store/gi/pipeline.js";

type GiCodegenOptions = {
    gi: StoreOptions;
    libraries: string[];
    girPath: string[];
    runtimeFuture: RuntimeFuture | null;
};

type GiCodegenResult = { namespaces: number; store: PreparedStore };

const generateGiNamespace = (namespace: GirNamespace, library: Library): GiNamespaceInput => {
    const generated = generateNamespaceModule(namespace, library);

    return {
        directory: namespaceDirectory(namespace),
        rawSource: generated.source,
        rawDeclarationSource: generated.declarationSource,
        rawBootstrapSource: generated.bootstrapSource,
        rawRegistrationSource: generated.registrationSource,
        girFile: namespace.girFile,
    };
};

const splitNamespaces = (library: Library): SplitNamespaces => {
    const namespaces: GiNamespaceInput[] = [];
    const externalPackages: string[] = [];

    for (const namespace of library.namespaces.values()) {
        const packageName = externalPackageFor(namespace.name);

        if (packageName !== undefined) {
            externalPackages.push(packageName);
            continue;
        }

        namespaces.push(generateGiNamespace(namespace, library));
    }

    return { namespaces, externalPackages };
};

const runGiCodegen = (library: Library, options: GiCodegenOptions): GiCodegenResult => {
    const { gi, libraries, girPath, runtimeFuture } = options;
    const split = splitNamespaces(library);

    const fingerprint = computeGiFingerprint({
        girFiles: library.girFiles,
        typelibFiles: library.typelibFiles,
        libraries: [...libraries],
        girPath: [...girPath],
        storeVersion: gi.version,
        future: library.future,
        runtimeFuture,
    });

    const sharedLibraries =
        gi.owner === undefined
            ? listedLibraries(libraries).flatMap(
                  (listed) => library.namespaces.get(getNamespace(listed))?.sharedLibrary ?? [],
              )
            : null;

    const store = writeGiStore(
        gi,
        split,
        {
            fingerprint,
            libraries: collectGeneratedLibraries(resolveBoundLibraries(libraries), library.namespaces),
            includes: collectNamespaceIncludes(library.namespaces.values()),
        },
        { sharedLibraries, runtimeFuture, future: library.future },
    );

    return { namespaces: library.namespaces.size, store };
};

export { generateGiNamespace, runGiCodegen };
