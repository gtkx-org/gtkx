import type { GirClass } from "../gir/class.js";
import type { GirFunction } from "../gir/function.js";
import type { Library } from "../gir/library.js";
import type { ModuleContext } from "../writer/context.js";
import { ancestorChain, supertypes, type SupertypeSource } from "../gir/ancestry.js";
import { memberName } from "../store/gi/method.js";
import { collectInheritedMethods } from "./inheritance.js";

type OwnedMethod = { owner: GirClass; method: GirFunction };

const subclassMethodNames: WeakMap<Library, Map<GirClass, Set<string>>> = new WeakMap();

const collectSubclassMethodNames = (library: Library): Map<GirClass, Set<string>> => {
    const names: Map<GirClass, Set<string>> = new Map();

    for (const namespace of library.namespaces.values()) {
        for (const klass of namespace.classes) {
            for (const ancestor of ancestorChain(library, klass, namespace.name).drop(1)) {
                const redeclared = names.getOrInsertComputed(ancestor.klass, () => new Set());

                for (const method of klass.methods) {
                    redeclared.add(memberName(method.name));
                }
            }
        }
    }

    return names;
};

/** Methods that a class takes from an interface and that one of its subclasses declares again. */
const redeclaredInterfaceMethods = (context: ModuleContext, klass: GirClass, iface: SupertypeSource): OwnedMethod[] => {
    const { library } = context;

    const redeclared = subclassMethodNames.getOrInsertComputed(library, collectSubclassMethodNames).get(klass);

    if (redeclared === undefined) {
        return [];
    }

    const claimed = new Set([
        ...collectInheritedMethods(context, klass).keys(),
        ...klass.methods.map((method) => memberName(method.name)),
    ]);

    return [iface, ...supertypes(library, iface)]
        .filter((source) => source.klass.isInterface)
        .flatMap(({ klass: owner }) => owner.methods.map((method) => ({ owner, method })))
        .filter(({ method }) => {
            const name = memberName(method.name);
            const isTaken = claimed.has(name);
            claimed.add(name);

            return redeclared.has(name) && !isTaken;
        });
};

export { redeclaredInterfaceMethods };
