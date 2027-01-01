import type { Library } from "../gir/library.js";
import type { DocLinks } from "./gtk-doc.js";
import { externalPackageFor } from "../gir/external-namespaces.js";
import { declaredNames, type GirNamespace } from "../gir/namespace.js";
import { docLinksFor } from "../store/gi/doc-links.js";
import { namespaceOverrides } from "../store/gi/overrides.js";
import { privateName } from "./emit.js";
import { type Declaration, ModuleBuilder } from "./module.js";

type GeneratedClass = {
    className: string;
    glibTypeName: string;
};

type LibraryContext = Pick<ModuleContext, "library">;

type BootstrapCallOptions = {
    moduleExports?: string[];
};

const addExternalNamespaceImport = (context: ModuleContext, packageName: string, namespaceName: string): void => {
    context.externalDependencies.add(packageName);
    context.module.imports.addNamespace(packageName, namespaceName);
};

const addInternalNamespaceImport = (context: ModuleContext, namespaceName: string): void => {
    const directory = namespaceName.toLowerCase();
    const isFoundational = directory === "gobject" || directory === "glib";
    const path = isFoundational ? `../${directory}/${directory}.js` : `../${directory}/index.js`;
    context.dependencies.add(directory);
    context.module.imports.addNamespace(path, namespaceName);
};

class ModuleContext {
    private registrationSink: string[] = [];
    private readonly hoistedBases: Map<string, string> = new Map();
    public module: ModuleBuilder = new ModuleBuilder();
    public namespace: GirNamespace;
    public library: Library;
    public dependencies: Set<string> = new Set();
    public externalDependencies: Set<string> = new Set();
    public bootstrapCalls: string[] = [];
    public bootstrapModuleExports: Set<string> = new Set();
    public generatedClasses: GeneratedClass[] = [];

    constructor(namespace: GirNamespace, library: Library) {
        this.namespace = namespace;
        this.library = library;
    }

    get docLinks(): DocLinks {
        return docLinksFor(this.library, this.namespace);
    }

    addRuntimeImport(name: string): string {
        return this.module.imports.addPrivate("@gtkx/runtime", name);
    }

    addRuntimeInternalImport(name: string): string {
        return this.module.imports.addPrivate("@gtkx/runtime/internal", name);
    }

    addRuntimeInternalTypeImport(name: string): string {
        this.module.imports.addNamed("@gtkx/runtime/internal", name, true);

        return name;
    }

    addRuntimeTypeImport(name: string): string {
        const local = declaredNames(this.namespace).has(name) ? `Runtime${name}` : name;
        this.module.imports.addNamed("@gtkx/runtime", name, true, local === name ? undefined : local);

        return local;
    }

    hoistDescriptor(expression: string): string {
        this.addRuntimeInternalImport("t");

        return this.module.hoistDescriptor(expression);
    }

    takeRegistrations(): string[] {
        const collected = this.registrationSink;
        this.registrationSink = [];

        return collected;
    }

    collectRegistration(code: string): void {
        this.registrationSink.push(code);
    }

    addBootstrapCall(code: string, options: BootstrapCallOptions = {}): void {
        const moduleExports = options.moduleExports ?? [];

        for (const name of moduleExports) {
            this.bootstrapModuleExports.add(name);
        }

        this.bootstrapCalls.push(code);
    }

    addCrossNamespaceImport(namespaceName: string): string {
        if (namespaceName === this.namespace.name) {
            return namespaceName;
        }

        const packageName = externalPackageFor(namespaceName);

        if (packageName === undefined) {
            addInternalNamespaceImport(this, namespaceName);
        } else {
            addExternalNamespaceImport(this, packageName, namespaceName);
        }

        return namespaceName;
    }

    declare(declaration: Declaration): void {
        const { name, code, types, owner, isLocal } = declaration;

        this.module.appendDeclaration({
            name,
            code,
            types,
            owner: owner === undefined ? undefined : `${this.namespace.name}.${owner}`,
            isLocal,
        });
    }

    qualify(namespaceName: string, name: string): string {
        if (namespaceName === this.namespace.name) {
            return name;
        }

        return `${this.addCrossNamespaceImport(namespaceName)}.${name}`;
    }

    qualifyType(namespaceName: string, name: string): string {
        const directory = namespaceName.toLowerCase();
        const namespace = this.library.namespaces.get(namespaceName);

        const override =
            namespace === undefined
                ? undefined
                : namespaceOverrides(namespace).find((entry) => entry.exports !== "*" && entry.exports.includes(name));

        if (override === undefined) {
            return this.qualify(namespaceName, name);
        }

        const prefix = namespaceName === this.namespace.name ? "." : `../${directory}`;
        const local = `Override${namespaceName}${name}`;
        this.module.imports.addNamed(`${prefix}/overrides/${override.module}.js`, name, true, local);

        if (namespaceName !== this.namespace.name) {
            this.dependencies.add(directory);
        }

        return local;
    }

    hoistBaseRef(expression: string): string {
        if (!expression.includes(".")) {
            return expression;
        }

        const existing = this.hoistedBases.get(expression);

        if (existing !== undefined) {
            return existing;
        }

        const local = privateName(expression.replaceAll(".", "_"));
        this.hoistedBases.set(expression, local);

        this.module.appendDeclaration({
            name: local,
            code: `const ${local}: typeof ${expression} = ${expression};`,
            isLocal: true,
        });

        return local;
    }
}

export { type GeneratedClass, type LibraryContext, ModuleContext };
