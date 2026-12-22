import { toCamelIdentifier } from "@gtkx/utils";
import type { GirClass } from "../gir/class.js";
import type { GirFunction } from "../gir/function.js";
import type { Library } from "../gir/library.js";
import { ancestorChain, resolveInterfaces } from "../gir/ancestry.js";
import { isBindableCallable } from "../store/gi/callables.js";
import { memberName } from "../store/gi/method.js";
import { ModuleContext } from "../writer/context.js";
import { hasPropertyAccessor } from "./property-admission.js";

const hiddenMethodsByLibrary: WeakMap<Library, ReadonlySet<GirFunction>> = new WeakMap();

/**
 * The names of the properties a class inherits from its ancestors and from the interfaces it and they implement,
 * without those an older ancestor's method already has.
 */
const inheritedPropertyNames = (library: Library, klass: GirClass, namespaceName: string): Set<string> => {
    const methods: Set<string> = new Set();
    const properties: Set<string> = new Set();

    const addProperties = (owner: GirClass): void => {
        for (const property of owner.properties) {
            const name = toCamelIdentifier(property.name);

            if (hasPropertyAccessor(library, property) && !methods.has(name)) {
                properties.add(name);
            }
        }
    };

    for (const ancestor of ancestorChain(library, klass, namespaceName).toArray().toReversed()) {
        for (const iface of resolveInterfaces(library, ancestor.namespaceName, ancestor.klass.implements)) {
            addProperties(iface.klass);
        }

        if (ancestor.klass === klass) {
            break;
        }

        const context = new ModuleContext(ancestor.namespace, library);

        for (const method of ancestor.klass.methods) {
            const name = memberName(method.name);

            if (!properties.has(name) && isBindableCallable(context, method)) {
                methods.add(name);
            }
        }

        addProperties(ancestor.klass);
    }

    return properties;
};

const collectHiddenMethods = (library: Library): ReadonlySet<GirFunction> =>
    new Set(
        library.namespaces.values().flatMap((namespace) =>
            namespace.classes.flatMap((klass) => {
                const properties = inheritedPropertyNames(library, klass, namespace.name);

                return klass.methods.filter((method) => properties.has(memberName(method.name)));
            }),
        ),
    );

/** Whether a method has the name of a property its class inherits, which keeps the name as it does in GJS. */
const isHiddenByInheritedProperty = (library: Library, method: GirFunction): boolean =>
    hiddenMethodsByLibrary.getOrInsertComputed(library, collectHiddenMethods).has(method);

export { isHiddenByInheritedProperty };
