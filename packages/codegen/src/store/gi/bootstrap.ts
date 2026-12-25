import { sortStrings, sourceStringLiteral } from "@gtkx/utils";
import type { GeneratedClass, ModuleContext } from "../../writer/context.js";
import type { BindingFlags } from "../../gir/library.js";
import { namespaceDirectory } from "../../gir/namespace.js";
import { renderBlock } from "../../writer/emit.js";
import { PROJECT_LIBRARIES_FILENAME } from "../shared-store.js";
import { renderOverrideImports } from "./overrides.js";

/** What a store's own bootstrap opens and declares. */
type StoreBootstrap = {
    /** The shared libraries to open, in their order, or null to open those of the project a process runs in. */
    sharedLibraries: string[] | null;
    future: BindingFlags;
};

const CORE_WRAPPERS: Record<string, string[]> = {
    glib: ["Error", "Variant"],
    gobject: ["ParamSpec", "Value"],
};

const renderDependencyImports = (context: ModuleContext): string[] => [
    'import "../bootstrap.js";',
    ...sortStrings(context.dependencies).map((dependency) => `import "../${dependency}/bootstrap.js";`),
    ...sortStrings(context.externalDependencies).map((packageName) => `import ${sourceStringLiteral(packageName)};`),
];

const renderModuleImports = (context: ModuleContext, directory: string, coreWrappers: string[]): string[] => {
    const moduleImports = sortStrings(new Set([...context.bootstrapModuleExports, ...coreWrappers]));

    return moduleImports.length === 0 ? [] : [`import { ${moduleImports.join(", ")} } from "./${directory}.js";`];
};

const typeNamePrefix = ({ className, glibTypeName }: GeneratedClass): string | undefined =>
    glibTypeName.endsWith(className) ? glibTypeName.slice(0, glibTypeName.length - className.length) : undefined;

const commonTypeNamePrefix = (classes: GeneratedClass[]): string => {
    const counts: Map<string, number> = new Map();
    let common = "";
    let commonCount = 0;

    for (const generated of classes) {
        const prefix = typeNamePrefix(generated);

        if (prefix === undefined) {
            continue;
        }

        const count = (counts.get(prefix) ?? 0) + 1;
        counts.set(prefix, count);

        if (count > commonCount) {
            common = prefix;
            commonCount = count;
        }
    }

    return common;
};

/**
 * The statements a namespace's `@gtkx/gi` module registers its classes and interfaces with. They are not in the
 * bootstrap, which also loads for the namespaces that depend on it without loading its classes.
 */
const renderGeneratedClasses = (context: ModuleContext): string => {
    const classes = context.generatedClasses;

    if (classes.length === 0) {
        return "";
    }

    const prefix = commonTypeNamePrefix(classes);
    const names = classes.map(({ className, glibTypeName }) =>
        prefix + className === glibTypeName ? className : `${className}:${glibTypeName}`,
    );
    const args = [context.namespace.name, namespaceDirectory(context.namespace), prefix, names.join(" ")];

    return [
        'import { registerGeneratedClasses } from "@gtkx/runtime/internal";',
        `registerGeneratedClasses(${args.map(sourceStringLiteral).join(", ")});`,
        "",
    ].join("\n");
};

const renderBootstrapModule = (context: ModuleContext): string => {
    const directory = namespaceDirectory(context.namespace);
    const coreWrappers = CORE_WRAPPERS[directory] ?? [];
    const retention =
        coreWrappers.length === 0
            ? []
            : [
                  'import { retainWrapperClasses } from "@gtkx/runtime/internal";',
                  `retainWrapperClasses(() => [${coreWrappers.join(", ")}]);`,
              ];

    const lines = [
        ...renderDependencyImports(context),
        ...renderOverrideImports(directory),
        ...renderModuleImports(context, directory, coreWrappers),
        "",
        ...retention,
        ...context.bootstrapCalls,
    ];

    return `${lines.join("\n")}\n`;
};

const renderStringArray = (values: string[]): string => `[${values.map(sourceStringLiteral).join(", ")}]`;

/** The `future` flags that types of GTKX's packages follow. */
const PACKAGE_TYPE_FLAGS = [
    "v3WiderPropTypes",
    "v3ExactNavigationTypes",
    "v3TypedFormChoices",
    "v3OptionalSchemaPath",
    "v3ExactItemIds",
    "v3ExactPropTypes",
    "v3ExactHandlerTypes",
] as const;

/** Declares the flags that types of GTKX's packages follow, since those packages are compiled before a project sets them. */
const renderFutureTypes = (future: BindingFlags): string[] => {
    const flags = PACKAGE_TYPE_FLAGS.filter((flag) => future[flag]);

    return flags.length === 0
        ? []
        : [
              renderBlock(
                  'declare module "@gtkx/runtime"',
                  renderBlock("interface FutureTypes", flags.map((flag) => `${flag}: true;`).join("\n")),
              ),
              "export {};",
          ];
};

/**
 * The store's own bootstrap, which every namespace bootstrap imports first. It registers the store's namespaces and
 * location, so a second copy of a namespace fails before it registers a class, then opens the shared libraries of
 * the libraries a project lists, in their order, before any namespace opens GTK.
 */
const renderStoreBootstrapModule = (directories: string[], future: BindingFlags): string =>
    [
        'import { openLibraries, registerGeneratedBindings } from "@gtkx/runtime/internal";',
        'import { sharedLibraries } from "./shared-libraries.js";',
        `registerGeneratedBindings(import.meta, ${renderStringArray(sortStrings(directories))});`,
        "openLibraries(sharedLibraries);",
        ...renderFutureTypes(future),
        "",
    ].join("\n");

/**
 * The shared libraries that the store's bootstrap opens. `gtkx build` and Vitest replace the lookup of the project a
 * process runs in with the libraries of the project they run for.
 */
const renderSharedLibrariesModule = (sharedLibraries: string[] | null): string =>
    sharedLibraries === null
        ? [
              'import { readProjectLibraries } from "@gtkx/runtime/internal";',
              "export const sharedLibraries: string[] = readProjectLibraries(",
              `    new URL(${sourceStringLiteral(`./${PROJECT_LIBRARIES_FILENAME}`)}, import.meta.url),`,
              ");",
              "",
          ].join("\n")
        : `export const sharedLibraries: string[] = ${renderStringArray(sharedLibraries)};\n`;

export {
    renderBootstrapModule,
    renderGeneratedClasses,
    renderSharedLibrariesModule,
    renderStoreBootstrapModule,
    type StoreBootstrap,
};
