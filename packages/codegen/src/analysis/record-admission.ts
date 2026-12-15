import { sanitizeTypeIdentifier } from "@gtkx/utils";
import type { GirClass } from "../gir/class.js";
import type { GirField } from "../gir/field.js";
import type { GirFunction } from "../gir/function.js";
import type { Library } from "../gir/library.js";
import type { GirAlias, GirNamespace } from "../gir/namespace.js";
import { type GirCallable, type GirParameter, isOutParameter } from "../gir/parameter.js";
import type { GirRecord } from "../gir/record.js";
import type { TypeId } from "../gir/type-id.js";
import { isStaticKind, overrideMembers, overrideMembersFor } from "../docs/override-members.js";
import { isEmittableEntity } from "../gir/emittable.js";
import { EMPTY_ARRAY_PARAMETERS } from "../gir/empty-array-parameters.js";
import { externalPackageFor } from "../gir/external-namespaces.js";
import { getSharedLibrary } from "../gir/namespace.js";
import { VALUE_RECORDS } from "../gir/value-records.js";
import { isBindableCallable } from "../store/gi/callables.js";
import { instanceFieldSlots } from "../store/gi/class.js";
import { isBindableNamespaceFunction } from "../store/gi/function.js";
import { memberName } from "../store/gi/method.js";
import { isEmittableField } from "../store/gi/record-field-accessor.js";
import { isConstructibleRecord } from "../store/gi/value-marshalable.js";
import { vfuncSlotCallbacks } from "../store/gi/vtable.js";
import { ModuleContext } from "../writer/context.js";
import { isEmittableProperty } from "./property-admission.js";
import { declaresPointerType } from "./scalar-pointer.js";
import { isEmittableSignal } from "./signal-admission.js";

/** A type a call can require: a record, or a handle a library names with a pointer alias, such as `Gst.ClockID`. */
type RequiredType = GirRecord | GirAlias;

/**
 * One pass over the library, which binds only the calls whose record arguments are all `passable` and whose required
 * records and handles are all `obtainable`, unless an override redeclares the call. A declaring pass collects the
 * records the bindings declare; any other pass collects the records and handles an application can construct or
 * receive.
 */
type Reach = {
    library: Library;
    interfaceStructs: ReadonlySet<GirRecord>;
    constructible: ReadonlySet<GirRecord>;
    passable: ReadonlySet<RequiredType>;
    obtainable: ReadonlySet<RequiredType>;
    redeclared: ReadonlySet<GirFunction>;
    isDeclaring: boolean;
    reached: Set<RequiredType>;
    pending: { context: ModuleContext; record: GirRecord }[];
    contexts: Map<GirNamespace, ModuleContext>;
};

type Admission = {
    declared: ReadonlySet<RequiredType>;
    obtainable: ReadonlySet<RequiredType>;
    redeclared: ReadonlySet<GirFunction>;
};

const admissionByLibrary: WeakMap<Library, Admission> = new WeakMap();

const holdsRecordOutside = (library: Library, ref: TypeId | undefined, records: ReadonlySet<RequiredType>): boolean => {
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

const takesRecordOutside = (library: Library, callable: GirFunction, records: ReadonlySet<RequiredType>): boolean =>
    [...(callable.instance === undefined ? [] : [callable.instance]), ...callable.parameters].some(
        (parameter) => parameter.direction === "in" && holdsRecordOutside(library, parameter.type, records),
    );

const isEmptyArrayParameter = (callable: GirFunction, parameter: GirParameter): boolean =>
    EMPTY_ARRAY_PARAMETERS.has(`${callable.cIdentifier ?? ""}:${parameter.name}`);

/** Whether a value of this type is a handle outside `types` that a library names with a pointer alias. */
const isHandleOutside = (library: Library, ref: TypeId | undefined, types: ReadonlySet<RequiredType>): boolean => {
    const type = ref === undefined ? undefined : library.typeFor(ref);

    if (type?.kind !== "alias") {
        return false;
    }

    return declaresPointerType(library, type.value)
        ? !types.has(type.value)
        : isHandleOutside(library, type.value.target, types);
};

/**
 * Whether a call requires, as its instance or an argument that does not accept `null`, a record outside `types`, or
 * an array, list or hash table of them, which it could only be given empty, or a handle outside `types`.
 */
const requiresTypeOutside = (library: Library, callable: GirFunction, types: ReadonlySet<RequiredType>): boolean =>
    [...(callable.instance === undefined ? [] : [callable.instance]), ...callable.parameters].some(
        (parameter) =>
            parameter.direction !== "out" &&
            !parameter.nullable &&
            !isEmptyArrayParameter(callable, parameter) &&
            (holdsRecordOutside(library, parameter.type, types) || isHandleOutside(library, parameter.type, types)),
    );

const isReachableCall = (
    scope: Pick<Reach, "library" | "passable" | "obtainable" | "redeclared">,
    callable: GirFunction,
): boolean =>
    !takesRecordOutside(scope.library, callable, scope.passable) &&
    (scope.redeclared.has(callable) || !requiresTypeOutside(scope.library, callable, scope.obtainable));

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

/** Marks the records and the handle a value of this type can hold when it reaches the application. */
const reachValue = (reach: Reach, ref: TypeId | undefined): void => {
    const type = ref === undefined ? undefined : reach.library.typeFor(ref);

    switch (type?.kind) {
        case "record": {
            reachRecord(reach, type.namespace, type.value);
            break;
        }
        case "alias": {
            if (declaresPointerType(reach.library, type.value)) {
                reach.reached.add(type.value);
            } else {
                reachValue(reach, type.value.target);
            }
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
            reachCallbackValue(reach, type.value);
            break;
        }
        default: {
            break;
        }
    }
};

/** Marks the records a callable the application implements receives, and when declaring, every record it names. */
const reachImplemented = (reach: Reach, callable: GirCallable): void => {
    if (reach.isDeclaring) {
        reachValue(reach, callable.returnValue.type);
    }

    for (const parameter of callable.parameters.filter(
        (candidate) => reach.isDeclaring || !isOutParameter(candidate),
    )) {
        reachValue(reach, parameter.type);
    }
};

/** Marks the records a callback the application holds hands back, and when declaring, every record it names. */
const reachCallbackValue = (reach: Reach, callable: GirCallable): void => {
    reachValue(reach, callable.returnValue.type);

    for (const parameter of callable.parameters.filter(({ direction }) => reach.isDeclaring || direction !== "in")) {
        reachValue(reach, parameter.type);
    }
};

/**
 * Marks the records a call hands back and those the callbacks it takes receive, and when declaring, those it accepts in
 * place of `null`, which keep the call's signature whole.
 */
const reachCalled = (reach: Reach, callable: GirFunction): void => {
    if (!isReachableCall(reach, callable)) {
        return;
    }

    reachValue(reach, callable.returnValue.type);

    for (const parameter of callable.parameters) {
        const type = parameter.type === undefined ? undefined : reach.library.typeFor(parameter.type);

        if (parameter.direction === "in" && type?.kind === "callback") {
            reachImplemented(reach, type.value);
        } else if (parameter.direction !== "in" || (reach.isDeclaring && parameter.nullable)) {
            reachValue(reach, parameter.type);
        }
    }
};

const isBoundMember = (context: ModuleContext, callable: GirFunction): boolean =>
    isBindableCallable(context, callable) && getSharedLibrary(context.namespace) !== undefined;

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

    for (const property of klass.properties.filter(
        (candidate) => isEmittableProperty(library, candidate) && (reach.isDeclaring || candidate.readable),
    )) {
        reachValue(reach, property.type);
    }

    reachFields(
        reach,
        context,
        instanceFieldSlots(context, klass).map(({ field }) => field),
    );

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

/**
 * Whether a pass starts from a record: one an application can construct, or receive in a `GObject.Value`, or when
 * declaring, one with fields, a GType or static functions.
 */
const isUsableRecord = (reach: Reach, context: ModuleContext, record: GirRecord): boolean =>
    reach.constructible.has(record) ||
    VALUE_RECORDS.has(record.cType ?? "") ||
    (reach.isDeclaring &&
        ((record.fields.length > 0 && !reach.interfaceStructs.has(record)) ||
            record.glibGetType !== undefined ||
            [...record.constructors, ...record.functions].some(
                (callable) => isBoundMember(context, callable) && isReachableCall(reach, callable),
            )));

const reachNamespace = (reach: Reach, namespace: GirNamespace): void => {
    const context = contextFor(reach, namespace);

    for (const fn of namespace.functions.filter((candidate) => isBindableNamespaceFunction(context, candidate))) {
        reachCalled(reach, fn);
    }

    for (const klass of [...namespace.classes, ...namespace.interfaces].filter(isEmittableEntity)) {
        reachClass(reach, context, klass);
    }

    for (const record of namespace.records) {
        if (isUsableRecord(reach, context, record)) {
            reachRecord(reach, namespace, record);
        } else if (!reach.isDeclaring && reach.passable.has(record)) {
            reachMembers(reach, context, [...record.constructors, ...record.functions]);
        }
    }
};

/** The type structs of the library's interfaces, which only describe the interfaces' virtual methods. */
const interfaceTypeStructs = (library: Library): Set<GirRecord> =>
    new Set(
        library.namespaces.values().flatMap((namespace) =>
            namespace.interfaces.flatMap((iface) => {
                const type =
                    iface.glibTypeStruct === undefined
                        ? undefined
                        : library.resolveType(namespace.name, iface.glibTypeStruct);

                return type?.kind === "record" ? [type.value] : [];
            }),
        ),
    );

/** The records an application can construct with `new`, and those of a namespace another package provides. */
const constructibleRecords = (library: Library): Set<GirRecord> =>
    new Set(
        library.namespaces
            .values()
            .flatMap(({ name, records }) =>
                externalPackageFor(name) === undefined
                    ? records.filter((record) => isConstructibleRecord({ library }, name, record))
                    : records,
            ),
    );

/**
 * The calls an override module redeclares on their generated class, interface or record, which take the form the
 * override gives them, as `Gtk.RecentManager.addFull` takes its record as a plain object.
 */
const redeclaredCalls = (library: Library): Set<GirFunction> => {
    const members = overrideMembers([...library.namespaces.values()]);

    return new Set(
        library.namespaces.values().flatMap((namespace) =>
            [...namespace.classes, ...namespace.interfaces, ...namespace.records].flatMap((owner) => {
                const redeclared = overrideMembersFor(members, namespace.name, sanitizeTypeIdentifier(owner.name));
                const namesOf = (isStatic: boolean): Set<string> =>
                    new Set(
                        redeclared
                            .filter(({ kind }) => (isStatic ? isStaticKind(kind) : kind === "method"))
                            .map(({ name }) => name),
                    );
                const statics = namesOf(true);
                const methods = namesOf(false);

                return [
                    ...[...owner.constructors, ...owner.functions].filter((callable) =>
                        statics.has(memberName(callable.name)),
                    ),
                    ...owner.methods.filter((callable) => methods.has(memberName(callable.name))),
                ];
            }),
        ),
    );
};

const reachTypes = (
    scope: Pick<
        Reach,
        "library" | "interfaceStructs" | "constructible" | "passable" | "obtainable" | "redeclared" | "isDeclaring"
    >,
): Set<RequiredType> => {
    const reach: Reach = { ...scope, reached: new Set(), pending: [], contexts: new Map() };

    for (const namespace of reach.library.namespaces.values()) {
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
 * The records and handles an application can obtain when calls may take only `passable` records: grown from the
 * records it can construct or receive in a `GObject.Value`, through the calls whose required records and handles it
 * already obtains, until no further call hands out another, so two records whose calls only hand out each other stay
 * out.
 */
const obtainableTypes = (
    scope: Pick<Reach, "library" | "interfaceStructs" | "constructible" | "passable" | "redeclared">,
): Set<RequiredType> => {
    let obtainable: Set<RequiredType> = new Set();

    for (;;) {
        const next = reachTypes({ ...scope, obtainable, isDeclaring: false });

        if (next.size === obtainable.size) {
            return next;
        }

        obtainable = next;
    }
};

/**
 * Narrows the records the calls may take until it reaches the records the remaining calls hand out: a call that takes
 * a record the bindings leave out, or requires a record or handle no application can obtain, is not bound, so it hands
 * out nothing either.
 */
const collectAdmission = (library: Library): Admission => {
    const interfaceStructs = interfaceTypeStructs(library);
    const constructible = constructibleRecords(library);
    const redeclared = redeclaredCalls(library);
    const allTypes: ReadonlySet<RequiredType> = new Set(
        library.namespaces.values().flatMap(({ records, aliases }) => [...records, ...aliases]),
    );
    let admitted: Admission = { declared: allTypes, obtainable: allTypes, redeclared };

    for (;;) {
        const scope = {
            library,
            interfaceStructs,
            constructible,
            redeclared,
            passable: admitted.declared,
            obtainable: admitted.obtainable,
        };
        const declared = reachTypes({ ...scope, isDeclaring: true });
        const obtainable = obtainableTypes({ ...scope, passable: declared });

        if (declared.size === admitted.declared.size && obtainable.size === admitted.obtainable.size) {
            return admitted;
        }

        admitted = { declared, obtainable, redeclared };
    }
};

const admissionFor = (library: Library): Admission => {
    let admission = admissionByLibrary.get(library);

    if (admission === undefined) {
        admission = collectAdmission(library);
        admissionByLibrary.set(library, admission);
    }

    return admission;
};

/**
 * Whether the bindings declare a record. They leave out a record without fields and an interface's type struct when no
 * application can obtain one: it has no GType, which a `GObject.Value` can carry, it cannot be constructed and has no
 * static functions, and no generated function, method, signal, virtual method, property or field hands one out in any
 * namespace, nor does a generated call accept one in place of `null`. Every other record stays, including a struct
 * with fields that no application can obtain.
 */
const isAdmittedRecord = (library: Library, record: GirRecord): boolean => admissionFor(library).declared.has(record);

/**
 * Whether a call takes a record the bindings leave out, or requires, as its instance or an argument, a record, or an
 * array, list or hash table of records, that no application can construct, nor receive from a call, a field, a
 * property, a `GObject.Value` or the arguments of a callback, signal or virtual method it implements, or a handle that
 * a library names with a pointer alias, such as `CudaGst.context`, that no application can receive that way, so no
 * application can call it, or only with an empty array. A call that an override redeclares keeps the form the override
 * gives it.
 */
const takesUnobtainableArgument = (library: Library, callable: GirFunction): boolean => {
    const { declared, obtainable, redeclared } = admissionFor(library);

    return !isReachableCall({ library, passable: declared, obtainable, redeclared }, callable);
};

export { isAdmittedRecord, takesUnobtainableArgument };
