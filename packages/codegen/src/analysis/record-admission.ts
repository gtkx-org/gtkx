import type { GirClass } from "../gir/class.js";
import type { GirField } from "../gir/field.js";
import type { GirFunction } from "../gir/function.js";
import type { Library } from "../gir/library.js";
import type { GirNamespace } from "../gir/namespace.js";
import type { GirCallable } from "../gir/parameter.js";
import type { GirRecord } from "../gir/record.js";
import type { TypeId } from "../gir/type-id.js";
import { isEmittableEntity } from "../gir/emittable.js";
import { externalPackageFor } from "../gir/external-namespaces.js";
import { sharedLibraryOf } from "../gir/namespace.js";
import { isBindableCallable } from "../store/gi/callables.js";
import { isBindableNamespaceFunction } from "../store/gi/function.js";
import { isEmittableField } from "../store/gi/record-field-accessor.js";
import { isConstructibleRecord } from "../store/gi/value-marshalable.js";
import { vfuncSlotCallbacks } from "../store/gi/vtable.js";
import { ModuleContext } from "../writer/context.js";
import { isEmittableProperty } from "./property-admission.js";
import { isEmittableSignal } from "./signal-admission.js";

/** One pass over the library, which binds only the calls whose record arguments are all `passable`. */
type Reach = {
    library: Library;
    passable: ReadonlySet<GirRecord>;
    reached: Set<GirRecord>;
    pending: { context: ModuleContext; record: GirRecord }[];
    contexts: Map<GirNamespace, ModuleContext>;
};

const obtainableByLibrary: WeakMap<Library, ReadonlySet<GirRecord>> = new WeakMap();

const holdsRecordOutside = (library: Library, ref: TypeId | undefined, records: ReadonlySet<GirRecord>): boolean => {
    const type = ref === undefined ? undefined : library.typeFor(ref);

    switch (type?.kind) {
        case "record": {
            return isEmittableEntity(type.value) && !records.has(type.value);
        }
        case "alias": {
            return holdsRecordOutside(library, type.value.target, records);
        }
        case "carray":
        case "list": {
            return holdsRecordOutside(library, type.element, records);
        }
        case "hashtable": {
            return holdsRecordOutside(library, type.key, records) || holdsRecordOutside(library, type.value, records);
        }
        default: {
            return false;
        }
    }
};

const takesRecordOutside = (library: Library, callable: GirFunction, records: ReadonlySet<GirRecord>): boolean =>
    [...(callable.instance === undefined ? [] : [callable.instance]), ...callable.parameters].some(
        (parameter) => parameter.direction === "in" && holdsRecordOutside(library, parameter.type, records),
    );

const contextFor = (reach: Reach, namespace: GirNamespace): ModuleContext => {
    const existing = reach.contexts.get(namespace);

    if (existing !== undefined) {
        return existing;
    }

    const context = new ModuleContext(namespace, reach.library);
    reach.contexts.set(namespace, context);

    return context;
};

const reachRecord = (reach: Reach, namespace: GirNamespace, record: GirRecord): void => {
    if (!reach.reached.has(record)) {
        reach.reached.add(record);
        reach.pending.push({ context: contextFor(reach, namespace), record });
    }
};

/** Marks the records a value of this type can hold when it reaches the application. */
const reachValue = (reach: Reach, ref: TypeId | undefined): void => {
    const type = ref === undefined ? undefined : reach.library.typeFor(ref);

    switch (type?.kind) {
        case "record": {
            reachRecord(reach, type.namespace, type.value);
            break;
        }
        case "alias": {
            reachValue(reach, type.value.target);
            break;
        }
        case "carray":
        case "list": {
            reachValue(reach, type.element);
            break;
        }
        case "hashtable": {
            reachValue(reach, type.key);
            reachValue(reach, type.value);
            break;
        }
        case "callback": {
            reachImplemented(reach, type.value);
            break;
        }
        default: {
            break;
        }
    }
};

/** Marks the records a callable the application implements receives or returns. */
const reachImplemented = (reach: Reach, callable: GirCallable): void => {
    reachValue(reach, callable.returnValue.type);

    for (const parameter of callable.parameters) {
        reachValue(reach, parameter.type);
    }
};

/**
 * Marks the records a call hands back, those the callbacks it takes receive, and those it accepts in place of
 * `null`, which keep the call's signature whole.
 */
const reachCalled = (reach: Reach, callable: GirFunction): void => {
    if (takesRecordOutside(reach.library, callable, reach.passable)) {
        return;
    }

    reachValue(reach, callable.returnValue.type);

    for (const parameter of callable.parameters) {
        const type = parameter.type === undefined ? undefined : reach.library.typeFor(parameter.type);

        if (parameter.direction !== "in" || parameter.nullable || type?.kind === "callback") {
            reachValue(reach, parameter.type);
        }
    }
};

const isBoundMember = (context: ModuleContext, callable: GirFunction): boolean =>
    isBindableCallable(context, callable) && sharedLibraryOf(context.namespace) !== undefined;

const reachMembers = (reach: Reach, context: ModuleContext, callables: GirFunction[]): void => {
    for (const callable of callables.filter((candidate) => isBoundMember(context, candidate))) {
        reachCalled(reach, callable);
    }
};

const reachFields = (reach: Reach, context: ModuleContext, fields: GirField[]): void => {
    for (const field of fields) {
        if (field.inlineMembers !== undefined) {
            reachFields(reach, context, field.inlineMembers);
        } else if (isEmittableField(context, field)) {
            reachValue(reach, field.type);
        }
    }
};

const reachClass = (reach: Reach, context: ModuleContext, klass: GirClass): void => {
    const { library, namespace } = context;
    reachMembers(reach, context, [...klass.constructors, ...klass.functions, ...klass.methods]);

    for (const signal of klass.signals.filter((candidate) => isEmittableSignal(library, candidate))) {
        reachImplemented(reach, signal);
    }

    for (const property of klass.properties.filter((candidate) => isEmittableProperty(library, candidate))) {
        reachValue(reach, property.type);
    }

    for (const callback of vfuncSlotCallbacks(context, namespace.name, klass)) {
        reachImplemented(reach, callback);
    }

    const instanceBase = library.resolveType("GObject", "TypeInstance");
    const typeStruct =
        klass.glibTypeStruct === undefined ? undefined : library.resolveType(namespace.name, klass.glibTypeStruct);

    for (const type of [instanceBase, klass.isInterface ? undefined : typeStruct]) {
        if (type?.kind === "record") {
            reachRecord(reach, type.namespace, type.value);
        }
    }
};

const isUsableRecord = (reach: Reach, context: ModuleContext, record: GirRecord): boolean =>
    record.glibGetType !== undefined ||
    externalPackageFor(context.namespace.name) !== undefined ||
    isConstructibleRecord(context, context.namespace.name, record) ||
    [...record.constructors, ...record.functions].some(
        (callable) => isBoundMember(context, callable) && !takesRecordOutside(reach.library, callable, reach.passable),
    );

const reachNamespace = (reach: Reach, namespace: GirNamespace): void => {
    const context = contextFor(reach, namespace);

    for (const fn of namespace.functions.filter((candidate) => isBindableNamespaceFunction(context, candidate))) {
        reachCalled(reach, fn);
    }

    for (const klass of [...namespace.classes, ...namespace.interfaces].filter(isEmittableEntity)) {
        reachClass(reach, context, klass);
    }

    for (const record of namespace.records.filter((candidate) => isUsableRecord(reach, context, candidate))) {
        reachRecord(reach, namespace, record);
    }
};

const reachRecords = (library: Library, passable: ReadonlySet<GirRecord>): Set<GirRecord> => {
    const reach: Reach = { library, passable, reached: new Set(), pending: [], contexts: new Map() };

    for (const namespace of library.namespaces.values()) {
        reachNamespace(reach, namespace);
    }

    for (let next = reach.pending.pop(); next !== undefined; next = reach.pending.pop()) {
        const { context, record } = next;
        reachMembers(reach, context, [...record.constructors, ...record.functions, ...record.methods]);
        reachFields(reach, context, record.fields);
    }

    return reach.reached;
};

/**
 * Narrows the records the calls may take until it reaches the records the remaining calls hand out: a call that
 * takes a record no application can obtain is not bound, so it hands out nothing either.
 */
const collectObtainableRecords = (library: Library): ReadonlySet<GirRecord> => {
    let passable: ReadonlySet<GirRecord> = new Set(library.namespaces.values().flatMap(({ records }) => records));

    for (;;) {
        const reached = reachRecords(library, passable);

        if (reached.size === passable.size) {
            return reached;
        }

        passable = reached;
    }
};

const obtainableRecords = (library: Library): ReadonlySet<GirRecord> => {
    let obtainable = obtainableByLibrary.get(library);

    if (obtainable === undefined) {
        obtainable = collectObtainableRecords(library);
        obtainableByLibrary.set(library, obtainable);
    }

    return obtainable;
};

/**
 * Whether an application can hold an instance of a record, so the bindings declare it. It can when the record has a
 * GType, which a `GObject.Value` can carry, when it can be constructed or has static functions, when it is the type
 * struct of a class or the instance struct every class extends, and when a generated function, method, signal,
 * virtual method, property or field hands one out, in any namespace. A record a call accepts in place of `null`
 * stays too, so the call keeps its signature.
 */
const isObtainableRecord = (library: Library, record: GirRecord): boolean => obtainableRecords(library).has(record);

/** Whether a call takes a record the bindings omit, which no application can pass. */
const takesUnobtainableRecord = (library: Library, callable: GirFunction): boolean =>
    takesRecordOutside(library, callable, obtainableRecords(library));

export { isObtainableRecord, takesUnobtainableRecord };
