import type { GirClass } from "./class.js";
import type { Library } from "./library.js";
import type { GirNamespace } from "./namespace.js";
import type { TypeId } from "./type-id.js";
import type { GirType } from "./type.js";
import { splitOptionalNamespace } from "./type-ref.js";

type ResolvedAncestor = {
    klass: GirClass;
    namespace: GirNamespace;
    namespaceName: string;
};

type SupertypeSource = Pick<ResolvedAncestor, "klass" | "namespaceName">;

type ParentRef = {
    namespaceName: string | undefined;
    typeName: string;
};

const getParentRef = (klass: GirClass): ParentRef | undefined => {
    if (klass.parent === undefined) {
        return undefined;
    }

    const [namespaceName, typeName] = splitOptionalNamespace(klass.parent);

    return { namespaceName, typeName };
};

const getAncestor = (resolved: GirType | undefined): ResolvedAncestor | undefined =>
    resolved !== undefined && (resolved.kind === "class" || resolved.kind === "interface")
        ? { klass: resolved.value, namespace: resolved.namespace, namespaceName: resolved.namespace.name }
        : undefined;

const resolveClassOrInterface = (
    library: Library,
    defaultNamespace: string,
    name: string,
): ResolvedAncestor | undefined => getAncestor(library.resolveType(defaultNamespace, name));

const resolveInterface = (library: Library, defaultNamespace: string, name: string): ResolvedAncestor | undefined => {
    const resolved = library.resolveType(defaultNamespace, name);

    return resolved?.kind === "interface" ? getAncestor(resolved) : undefined;
};

const resolveInterfaces = (library: Library, defaultNamespace: string, names: string[]): ResolvedAncestor[] => {
    const interfaces: ResolvedAncestor[] = [];

    for (const name of names) {
        const iface = resolveInterface(library, defaultNamespace, name);

        if (iface !== undefined) {
            interfaces.push(iface);
        }
    }

    return interfaces;
};

const seedAncestor = (library: Library, klass: GirClass, namespaceName: string): ResolvedAncestor | undefined => {
    const namespace = library.namespaces.get(namespaceName);

    return namespace === undefined ? undefined : { klass, namespace, namespaceName };
};

function* ancestorChain(library: Library, klass: GirClass, namespaceName: string): Generator<ResolvedAncestor> {
    const visited: Set<string> = new Set();
    let current: ResolvedAncestor | undefined = seedAncestor(library, klass, namespaceName);

    while (current !== undefined) {
        const key = `${current.namespaceName}.${current.klass.name}`;

        if (visited.has(key)) {
            return;
        }

        visited.add(key);
        yield current;

        if (current.klass.parent === undefined) {
            return;
        }

        current = resolveClassOrInterface(library, current.namespaceName, current.klass.parent);
    }
}

const rootPrerequisite = (library: Library): ResolvedAncestor[] => {
    const root = resolveClassOrInterface(library, "GObject", "Object");

    return root === undefined ? [] : [root];
};

const interfaceSupertypes = (library: Library, { klass, namespaceName }: SupertypeSource): ResolvedAncestor[] => {
    const prerequisites = klass.prerequisites
        .map((name) => resolveClassOrInterface(library, namespaceName, name))
        .filter((prerequisite) => prerequisite !== undefined);

    return prerequisites.length === 0 ? rootPrerequisite(library) : prerequisites;
};

const classSupertypes = (library: Library, { klass, namespaceName }: SupertypeSource): ResolvedAncestor[] => {
    const interfaces = resolveInterfaces(library, namespaceName, klass.implements);

    if (klass.parent === undefined) {
        return interfaces;
    }

    const parent = resolveClassOrInterface(library, namespaceName, klass.parent);

    return parent === undefined ? interfaces : [parent, ...interfaces];
};

function* supertypes(
    library: Library,
    source: SupertypeSource,
    visited: Set<GirClass> = new Set(),
): Generator<ResolvedAncestor> {
    const direct = source.klass.isInterface ? interfaceSupertypes(library, source) : classSupertypes(library, source);

    for (const supertype of direct) {
        if (!visited.has(supertype.klass)) {
            visited.add(supertype.klass);
            yield supertype;
            yield* supertypes(library, supertype, visited);
        }
    }
}

const isSameType = (left: TypeId | undefined, right: TypeId | undefined): boolean =>
    left?.nsId === right?.nsId && left?.id === right?.id;

const isSubtype = (library: Library, ref: TypeId | undefined, baseRef: TypeId | undefined): boolean => {
    const type = ref === undefined ? undefined : getAncestor(library.typeFor(ref));
    const base = baseRef === undefined ? undefined : getAncestor(library.typeFor(baseRef));

    return (
        type !== undefined && base !== undefined && supertypes(library, type).some(({ klass }) => klass === base.klass)
    );
};

export {
    resolveClassOrInterface,
    resolveInterfaces,
    ancestorChain,
    getParentRef,
    isSameType,
    isSubtype,
    supertypes,
    type ResolvedAncestor,
    type SupertypeSource,
};
