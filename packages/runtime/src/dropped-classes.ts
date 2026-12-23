import { createLogger, type Logger } from "@gtkx/utils";
import { TYPE_INVALID, typeInterfaces, typeIsA, typeName, typeParent } from "./type.js";

type GeneratedNamespace = {
    namespace: string;
    directory: string;
    typeNamePrefix: string;
    classNames: string;
};

type GeneratedClass = {
    namespace: string;
    directory: string;
    className: string;
};

const log: Logger = createLogger("runtime");
const namespaces: GeneratedNamespace[] = [];
const checkedTypes: Set<bigint> = new Set();
const warnedTypes: Set<bigint> = new Set();
let generatedClasses: Map<string, GeneratedClass> | undefined;

/**
 * Records the object classes and interfaces a generated namespace defines, so a production bundle can name those
 * tree shaking dropped when an object that has them in development is wrapped without them. The namespace's `@gtkx/gi`
 * module makes the call, so a namespace the app does not load records nothing. Development and tests load every class
 * of a namespace, so the call does nothing outside production.
 * @param namespace GIR namespace name, such as `Adw`.
 * @param directory The namespace's `@gtkx/gi` subpath, such as `adw`.
 * @param typeNamePrefix Prefix that turns a class name into its GType name, such as `Adw`.
 * @param classNames Space-separated class and interface names. One whose GType name does not follow the
 * prefix is written `Name:GTypeName`.
 */
function registerGeneratedClasses(
    namespace: string,
    directory: string,
    typeNamePrefix: string,
    classNames: string,
): void {
    if (process.env.NODE_ENV !== "production") {
        return;
    }

    namespaces.push({ namespace, directory, typeNamePrefix, classNames });
    generatedClasses = undefined;
}

function indexGeneratedClasses(): Map<string, GeneratedClass> {
    const index: Map<string, GeneratedClass> = new Map();

    for (const { namespace, directory, typeNamePrefix, classNames } of namespaces) {
        for (const entry of classNames.split(" ")) {
            const [className = entry, gtypeName = typeNamePrefix + className] = entry.split(":");
            index.set(gtypeName, { namespace, directory, className });
        }
    }

    return index;
}

function generatedClassFor(type: bigint): GeneratedClass | undefined {
    const name = typeName(type);

    if (name === null) {
        return undefined;
    }

    generatedClasses ??= indexGeneratedClasses();

    return generatedClasses.get(name);
}

function warnDroppedClass(type: bigint, dropped: GeneratedClass, baseType: bigint): void {
    const qualified = `${dropped.namespace}.${dropped.className}`;

    log.warn(
        `${typeName(type) ?? qualified} objects reach JavaScript as ${typeName(baseType) ?? "an ancestor"} ` +
            `because the production build dropped ${qualified}, so its methods and properties are missing. ` +
            `Reference it as a value to keep it, for example with \`instanceof ${qualified}\` after ` +
            `\`import * as ${dropped.namespace} from "@gtkx/gi/${dropped.directory}"\`.`,
    );
}

function nearestType(type: bigint, matches: (type: bigint) => boolean): bigint {
    let current = type;

    while (current !== TYPE_INVALID && !matches(current)) {
        current = typeParent(current);
    }

    return current;
}

/**
 * Warns once per class or interface when an object of `runtimeType` reaches JavaScript without a declared type, as
 * through a closure, and lacks members it has in development, because the production bundle dropped the nearest class
 * the loaded namespaces generate for it, or an interface it implements beyond those of that class. Types no loaded
 * namespace generates, such as private library classes, are not reported themselves.
 * @param runtimeType GType of the object being wrapped.
 * @param isRegistered Whether a wrapper class or interface is registered for a GType.
 */
function reportDroppedClass(runtimeType: bigint, isRegistered: (type: bigint) => boolean): void {
    if (namespaces.length === 0 || checkedTypes.has(runtimeType)) {
        return;
    }

    checkedTypes.add(runtimeType);

    const baseType = nearestType(runtimeType, isRegistered);
    const classType = nearestType(runtimeType, (type) => type === baseType || generatedClassFor(type) !== undefined);
    const interfaceTypes = typeInterfaces(runtimeType).filter((type) => !typeIsA(classType, type));

    for (const type of [classType, ...interfaceTypes]) {
        const dropped = isRegistered(type) || warnedTypes.has(type) ? undefined : generatedClassFor(type);

        if (dropped !== undefined) {
            warnedTypes.add(type);
            warnDroppedClass(type, dropped, baseType);
        }
    }
}

export { registerGeneratedClasses, reportDroppedClass };
