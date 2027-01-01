import { type RuntimeFuture, sortStrings, sourceStringLiteral } from "@gtkx/utils";
import type { BindingFlags } from "../../gir/library.js";
import type { GeneratedClass, ModuleContext } from "../../writer/context.js";
import { namespaceDirectory } from "../../gir/namespace.js";
import { renderBlock } from "../../writer/emit.js";
import { PROJECT_FUTURE_FILENAME, PROJECT_LIBRARIES_FILENAME } from "../store-fs.js";
import { renderOverrideImports } from "./overrides.js";

type StoreBootstrap = {
    sharedLibraries: string[] | null;
    runtimeFuture: RuntimeFuture | null;
    future: BindingFlags;
};

const CORE_WRAPPERS: Record<string, string[]> = {
    glib: ["Error", "Variant"],
    gobject: ["ParamSpec", "Value"],
};

const PACKAGE_TYPE_FLAGS = [
    "v3WiderPropTypes",
    "v3ExactNavigationTypes",
    "v3TypedFormChoices",
    "v3OptionalSchemaPath",
    "v3ExactItemIds",
    "v3ExactPropTypes",
    "v3ExactHandlerTypes",
] as const;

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
        ...renderOverrideImports(context.namespace),
        ...renderModuleImports(context, directory, coreWrappers),
        "",
        ...retention,
        ...context.bootstrapCalls,
    ];

    return `${lines.join("\n")}\n`;
};

const renderStringArray = (values: string[]): string => `[${values.map(sourceStringLiteral).join(", ")}]`;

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

const renderStoreBootstrapModule = (directories: string[], future: BindingFlags): string =>
    [
        'import { applyFuture, openLibraries, registerGeneratedBindings } from "@gtkx/runtime/internal";',
        'import { future } from "./future.js";',
        'import { sharedLibraries } from "./shared-libraries.js";',
        `registerGeneratedBindings(import.meta, ${renderStringArray(sortStrings(directories))});`,
        "applyFuture(future);",
        "openLibraries(sharedLibraries);",
        ...renderFutureTypes(future),
        "",
    ].join("\n");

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

const renderFutureModule = (future: RuntimeFuture | null): string =>
    [
        'import { readProjectFuture, type RuntimeFuture } from "@gtkx/runtime/internal";',
        future === null
            ? `export const future: RuntimeFuture = readProjectFuture(new URL(${sourceStringLiteral(`./${PROJECT_FUTURE_FILENAME}`)}, import.meta.url));`
            : `export const future: RuntimeFuture = ${JSON.stringify(future)};`,
        "",
    ].join("\n");

export {
    renderBootstrapModule,
    renderFutureModule,
    renderGeneratedClasses,
    renderSharedLibrariesModule,
    renderStoreBootstrapModule,
    type StoreBootstrap,
};
