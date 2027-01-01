import type { FutureTypes } from "@gtkx/runtime";
import { close, Error as GLibError, Variant, type VariantInput, type VariantValue } from "@gtkx/gi/glib";
import { areReplyDescriptorsClosed, type RemotePropertyMap } from "@gtkx/runtime/internal";
import type { ContextualInput } from "../../glib/overrides/variant.js";
import {
    type Cancellable,
    DBusAnnotationInfo,
    type DBusArgInfo,
    DBusCallFlags,
    type DBusConnection,
    type DBusInterfaceInfo,
    DBusMethodInvocation,
    DBusNodeInfo,
    DBusPropertyInfoFlags,
    DBusProxy,
    DBusProxyFlags,
    dbusIsInterfaceName,
    dbusIsMemberName,
    dbusIsName,
    IOErrorEnum,
    UnixFDList,
} from "../gio.js";
import { DBusError } from "./dbus-error.js";

type Whitespace = " " | "\n" | "\t" | "\r";

type QuotedAttribute<
    Tag extends string,
    Separator extends string,
    Name extends string,
> = Tag extends `${string}${Separator}${Name}="${infer Value}"${string}`
    ? Value
    : Tag extends `${string}${Separator}${Name}='${infer Value}'${string}`
      ? Value
      : false;

type Attribute<Tag extends string, Name extends string> =
    QuotedAttribute<Tag, " ", Name> extends infer Value extends string
        ? Value
        : QuotedAttribute<Tag, "\n", Name> extends infer Value extends string
          ? Value
          : QuotedAttribute<Tag, "\t", Name> extends infer Value extends string
            ? Value
            : QuotedAttribute<Tag, "\r", Name>;

type TypeAttribute<Tag extends string> = Attribute<Tag, "type"> extends infer Type extends string ? Type : string;

type ParseArgs<S extends string, In extends string, Out extends string> = S extends `${string}<${infer After}`
    ? After extends `!--${string}-->${infer Rest}`
        ? ParseArgs<Rest, In, Out>
        : After extends `${infer Tag}>${infer Rest}`
          ? Tag extends `arg${Whitespace}${string}`
              ? Attribute<Tag, "direction"> extends "out"
                  ? ParseArgs<Rest, In, `${Out}${TypeAttribute<Tag>}`>
                  : ParseArgs<Rest, `${In}${TypeAttribute<Tag>}`, Out>
              : ParseArgs<Rest, In, Out>
          : [In, Out]
    : [In, Out];

type MemberBody<Tag extends string, Rest extends string, Element extends string> = Tag extends `${string}/`
    ? ["", Rest]
    : Rest extends `${infer Body}</${Element}>${infer After}`
      ? [Body, After]
      : ["", ""];

type ParsedMember<Tag extends string, Element extends string, Body extends string> = Element extends "property"
    ? { kind: Element; name: Attribute<Tag, "name">; type: TypeAttribute<Tag>; access: Attribute<Tag, "access"> }
    : ParseArgs<Body, "", ""> extends [infer In, infer Out]
      ? { kind: Element; name: Attribute<Tag, "name">; in: In; out: Out }
      : never;

/**
 * The kind of member that `Tag` declares, or `false`. An `infer` in front of {@link Whitespace} would give every kind
 * for a tag with both spaces and line breaks.
 */
type MemberKind<Tag extends string> = Tag extends `method${Whitespace}${string}`
    ? "method"
    : Tag extends `signal${Whitespace}${string}`
      ? "signal"
      : Tag extends `property${Whitespace}${string}`
        ? "property"
        : false;

type ParsedInterface = { name: unknown; members: unknown };

type ParseNodes<
    S extends string,
    Interfaces extends ParsedInterface,
    Name,
    Members,
> = S extends `${string}<${infer After}`
    ? After extends `!--${string}-->${infer Rest}`
        ? ParseNodes<Rest, Interfaces, Name, Members>
        : After extends `${infer Tag}>${infer Rest}`
          ? Tag extends `interface${Whitespace}${string}`
              ? ParseNodes<Rest, Interfaces, Attribute<Tag, "name">, never>
              : Tag extends `/interface${string}`
                ? ParseNodes<Rest, Interfaces | { name: Name; members: Members }, undefined, never>
                : MemberKind<Tag> extends infer Element extends string
                  ? MemberBody<Tag, Rest, Element> extends [infer Body extends string, infer Next extends string]
                      ? ParseNodes<Next, Interfaces, Name, Members | ParsedMember<Tag, Element, Body>>
                      : never
                  : ParseNodes<Rest, Interfaces, Name, Members>
          : Interfaces
    : Interfaces;

type MemberName<Member, Kind extends string> = Member extends { kind: Kind; name: infer Name extends string }
    ? Name
    : never;

/**
 * The members of one D-Bus interface, each described by its GVariant type strings: the concatenated `in` and `out`
 * argument types of a method, the type and access of a property, and the concatenated argument types of a signal.
 */
type InterfaceDescription = {
    methods: Record<string, { in: string; out: string }>;
    properties: Record<string, { type: string; access: unknown }>;
    signals: Record<string, string>;
};

type Describe<Members> = {
    methods: {
        [Member in Members as MemberName<Member, "method">]: Member extends { in: infer In; out: infer Out }
            ? { in: In; out: Out }
            : never;
    };
    properties: {
        [Member in Members as MemberName<Member, "property">]: Member extends {
            type: infer Type;
            access: infer Access;
        }
            ? { type: Type; access: Access }
            : never;
    };
    signals: {
        [Member in Members as MemberName<Member, "signal">]: Member extends { in: infer In } ? In : never;
    };
};

type Interfaces<Xml extends string> =
    ParseNodes<Xml, never, undefined, never> extends infer Parsed extends ParsedInterface
        ? { [Interface in Parsed as Interface["name"] & string]: Describe<Interface["members"]> }
        : never;

/**
 * The name of an interface that D-Bus introspection XML declares: one the XML declares when it is a string literal,
 * and any string otherwise.
 */
type DBusInterfaceName<Xml extends string> = string extends Xml ? string : keyof Interfaces<Xml> & string;

type Described<Xml extends string, Name extends string> = Interfaces<Xml>[Name &
    keyof Interfaces<Xml>] extends infer Description extends InterfaceDescription
    ? Description
    : never;

type Tuple<Value> = Value extends readonly unknown[] ? Value : unknown[];
type Unpacked<Signature extends string> = Tuple<VariantValue<`(${Signature})`>>;
type Packed<Signature extends string, Flags = "v3WiderPropTypes"> = Tuple<VariantInput<`(${Signature})`, Flags>>;

/**
 * `Values` with each item as a {@link ContextualInput}. Without the intersection, TypeScript takes an item for `unknown`
 * until it knows `Values`.
 */
type ContextualArguments<Values extends readonly unknown[]> = {
    [Index in keyof Values]: ContextualInput<Values[Index]> & (NonNullable<unknown> | null | undefined);
};

type Single<Values extends readonly unknown[]> = Values extends readonly []
    ? void
    : Values extends readonly [infer Only]
      ? Only
      : Values;

type WithFileDescriptors<Signature extends string, Value, Flags = never> = Signature extends `${string}h${string}`
    ? "v3WiderPropTypes" extends Flags
        ? readonly [value: Value, fdList: UnixFDList | null]
        : [value: Value, fdList: UnixFDList | null]
    : Value;

type Readable<Description extends InterfaceDescription> = {
    [Name in keyof Description["properties"]]: Description["properties"][Name]["access"] extends "write" ? never : Name;
}[keyof Description["properties"]] &
    string;

type Writable<Description extends InterfaceDescription> = {
    [Name in keyof Description["properties"]]: Description["properties"][Name]["access"] extends "read" ? never : Name;
}[keyof Description["properties"]] &
    string;

type MethodResult<Out extends string, Flags> = WithFileDescriptors<Out, Single<Packed<Out, Flags>>, Flags>;

type PropertyInput<
    Description extends InterfaceDescription,
    Name extends keyof Description["properties"],
    Flags = "v3WiderPropTypes",
> = ContextualInput<VariantInput<Description["properties"][Name]["type"], Flags>>;

/**
 * The function that implements a method. TypeScript resolves a generic call in the implementation before it knows the
 * XML, and reads this type for a property too, so the name of a property gives `unknown`. XML that is not a string
 * literal does not tell methods from properties, so any value fits then.
 */
type MethodInput<
    Description extends InterfaceDescription,
    Name extends keyof Description["methods"],
    Flags,
> = Name extends keyof Description["methods"]
    ? | ((
            ...args: [...Unpacked<Description["methods"][Name]["in"]>, invocation: DBusMethodInvocation]
        ) =>
            | MethodResult<Description["methods"][Name]["out"], Flags>
            | PromiseLike<MethodResult<Description["methods"][Name]["out"], Flags>>)
      | (string extends keyof Description["methods"] ? NonNullable<unknown> : never)
    : unknown;

type ImplementationMembers<Description extends InterfaceDescription, Flags> = {
    [Name in keyof Description["methods"]]: MethodInput<Description, Name, Flags>;
} & {
    readonly [Name in Readable<Description>]: PropertyInput<Description, Name, Flags>;
} & {
    [Name in Writable<Description>]: PropertyInput<Description, Name, Flags>;
};

type Implementation<Description extends InterfaceDescription, Flags> = ImplementationMembers<Description, Flags> &
    ThisType<ImplementationMembers<Description, never>>;

/**
 * An object implementing interface `Name` of D-Bus introspection XML `Xml` for {@link exportDBusObject}, typed from the
 * XML when it is a string literal.
 *
 * Each method is called with its `in` arguments, unpacked as `GLib.Variant.deepUnpack()` unpacks them, followed by the
 * `Gio.DBusMethodInvocation`, which gives the sender and the message with its file descriptors. An `h` argument is an
 * index into `invocation.getMessage().getUnixFdList()`. Take the descriptors with the list's `stealFds()` and close each
 * of them: its `get()` returns a duplicate and leaves the original open until the message is garbage collected.
 *
 * A method returns its `out` arguments, or a promise of them: nothing, the one value, or an array of them. When they
 * have file descriptors (`h`), it returns the value and the `Gio.UnixFDList` holding them as a pair. The descriptors in
 * the list stay open until it is garbage collected; under `future.v3ClosedReplyDescriptors` they close once the reply is
 * sent, so return a new list from each call. Each readable property is read from the object, and each writable one is
 * assigned its unpacked value. The arrays it returns or holds are `readonly` when `Flags`, the project's `future` flags
 * unless given, includes `v3WiderPropTypes`; {@link exportDBusObject} takes them `readonly` either way.
 *
 * @example
 * const files = {
 *     Read(index: number, invocation: Gio.DBusMethodInvocation) {
 *         const descriptors = invocation.getMessage().getUnixFdList()?.stealFds() ?? [];
 *         try {
 *             return readFileSync(descriptors[index] ?? -1, "utf8");
 *         } finally {
 *             for (const descriptor of descriptors) closeSync(descriptor);
 *         }
 *     },
 *     Open() {
 *         return [0, Gio.UnixFDList.newFromArray([openSync(path, "r")])];
 *     },
 * };
 */
type DBusImplementation<
    Xml extends string = string,
    Name extends string = string,
    Flags = keyof FutureTypes,
> = string extends Xml ? object : Implementation<Described<Xml, Name>, Flags>;

type ControlledProperties<Description extends InterfaceDescription> = {
    [Name in Writable<Description>]: {
        /** Runs with the value that a client writes. */
        onChange: (value: VariantValue<Description["properties"][Name]["type"]>) => void;
    } & (Name extends Readable<Description>
        ? {
              /** The value that clients read. */
              value: PropertyInput<Description, Name>;
          }
        : NonNullable<unknown>);
};

/**
 * The properties of interface `Name` of D-Bus introspection XML `Xml` that clients can write, each as the value they read
 * and a handler of the values they write. `useDBusObject` from `@gtkx/react` takes a property in this form, like a
 * controlled prop. A property that clients can only write has no `value`. Since GTKX 2.15.
 */
type DBusControlledProperties<Xml extends string = string, Name extends string = string> = string extends Xml
    ? object
    : ControlledProperties<Described<Xml, Name>>;

/** An implementation whose arrays may be `readonly` whatever the project's flags. */
type AcceptedImplementation<Xml extends string, Name extends string> =
    | DBusImplementation<Xml, Name>
    | DBusImplementation<Xml, Name, "v3WiderPropTypes">;

type Exported<Description extends InterfaceDescription, Replacement> = {
    /**
     * Emits one of the interface's signals to every client that subscribed to it on the bus, packing the arguments with
     * the signal's signature. A client that waits for a signal addressed to it alone, as GTK does for a portal's
     * `Response`, misses one sent to every client. To address a single client, call `Gio.DBusConnection.emitSignal()`
     * with its unique name, such as the caller's from `invocation.getSender()`.
     *
     * @param name the signal's name
     * @param args the signal's arguments
     * @throws A `TypeError` when the arguments do not fit the signal's signature, and an `Error` when the interface
     * declares no such signal.
     * @example
     * connection.emitSignal(
     *     invocation.getSender(),
     *     "/com/example/Counter",
     *     "com.example.Counter",
     *     "Changed",
     *     new Variant("(u)", [value]),
     * );
     */
    emitSignal<Signal extends keyof Description["signals"] & string>(
        name: Signal,
        ...args: ContextualArguments<Packed<Description["signals"][Signal]>>
    ): void;
    /**
     * Emits `org.freedesktop.DBus.Properties.PropertiesChanged` with the property's current value, read from the
     * implementation, so clients update their cached copy. When the XML sets the annotation
     * `org.freedesktop.DBus.Property.EmitsChangedSignal` to `invalidates` on the property, or on the interface and not
     * on the property, the signal only identifies the property, and clients drop their cached copy.
     *
     * @param name the property's name
     * @throws An `Error` when the interface declares no such property, and a `TypeError` when its value does not fit its
     * type.
     */
    emitPropertyChanged(name: Readable<Description>): void;
    /**
     * Replaces the implementation and emits one `org.freedesktop.DBus.Properties.PropertiesChanged` for the readable
     * properties whose values differ from those last reported to clients, or from those of the implementation it
     * replaces at the first call. It emits nothing when no value differs, and an array with equal items does not
     * differ. The signal only identifies a property whose `org.freedesktop.DBus.Property.EmitsChangedSignal` annotation is
     * `invalidates`, and leaves out one whose annotation is `const` or `false`. Since GTKX 2.10.
     *
     * @param implementation the object that implements the interface from now on
     * @throws A `TypeError` when the implementation lacks a method or property of the interface, or a value does not
     * fit its property's type. The export then keeps the implementation it had.
     */
    setImplementation(implementation: Replacement): void;
} & Disposable;

/**
 * Interface `Name` of D-Bus introspection XML `Xml`, exported by {@link exportDBusObject} and typed from the XML when it
 * is a string literal. Disposing it unexports the interface.
 */
type DBusExportedObject<Xml extends string = string, Name extends string = string> = Exported<
    string extends Xml ? InterfaceDescription : Described<Xml, Name>,
    AcceptedImplementation<Xml, Name>
>;

/** Options for each method call of a proxy from {@link createDBusProxy}. */
type DBusCallOptions = {
    /** Flags for the call. */
    flags?: DBusCallFlags;
    /** The timeout in milliseconds, or `-1` for the proxy's default timeout. */
    timeoutMsec?: number;
    /** The file descriptors that `h` arguments refer to. */
    fdList?: UnixFDList | null;
    /** Cancels the call: a `Gio.Cancellable`, or an `AbortSignal`. */
    cancellable?: Cancellable | AbortSignal | null;
};

/** Options for {@link createDBusProxy}. */
type DBusProxyOptions = {
    /** Flags for the proxy. */
    flags?: DBusProxyFlags;
    /** Cancels creating the proxy: a `Gio.Cancellable`, or an `AbortSignal`. */
    cancellable?: Cancellable | AbortSignal | null;
};

type CachedProperties<Description extends InterfaceDescription> = {
    readonly [Property in Readable<Description>]: VariantValue<Description["properties"][Property]["type"]> | null;
};

type RemoteProperties<Description extends InterfaceDescription, Cached> = RemotePropertyMap<Cached> & {
    /** @deprecated Since 2.19. Only `useProperty` reads it, and it has no replacement. It will be removed in 3.0. */
    __remoteProperties__: Cached;
    /**
     * Reads the current value of a readable property of the remote object through `org.freedesktop.DBus.Properties.Get`.
     * Use it for a property whose changes the service does not report, such as the `Position` of an MPRIS player: the
     * cached value of such a property is out of date, and this call leaves it as it is. Since GTKX 2.15.
     *
     * @param name the property's name
     * @param options the call's options
     * @returns a promise of the value, unpacked as the cached value is
     * @throws A `GLib.Error` when the service refuses the call or replies with a value of another type than the XML
     * declares, and an `Error` when the interface declares no such property.
     * @example
     * const position = await player.getRemoteProperty("Position");
     */
    getRemoteProperty<Property extends Readable<Description>>(
        name: Property,
        options?: DBusCallOptions,
    ): Promise<VariantValue<Description["properties"][Property]["type"]>>;
    /**
     * Sets a writable property of the remote object through `org.freedesktop.DBus.Properties.Set`. The cached value
     * changes when the service reports the change.
     *
     * @param name the property's name
     * @param value the new value, packed with the property's type
     * @param options the call's options
     * @returns a promise that resolves once the service has set the property
     * @throws A `GLib.Error` when the service refuses the value, and an `Error` when the interface declares no such
     * property.
     */
    setRemoteProperty<Property extends Writable<Description>>(
        name: Property,
        value: PropertyInput<Description, Property>,
        options?: DBusCallOptions,
    ): Promise<void>;
};

type ProxyMembers<Description extends InterfaceDescription> = {
    [Method in keyof Description["methods"]]: (
        ...args: [...Packed<Description["methods"][Method]["in"]>, options?: DBusCallOptions]
    ) => Promise<
        WithFileDescriptors<
            Description["methods"][Method]["out"],
            Single<Unpacked<Description["methods"][Method]["out"]>>
        >
    >;
} & CachedProperties<Description>;

type UntypedMembers = { readonly [member: string]: unknown };

/**
 * A `Gio.DBusProxy` for interface `Name` of D-Bus introspection XML `Xml`, with the members {@link createDBusProxy}
 * adds, typed from the XML when it is a string literal and as `unknown` otherwise.
 */
type DBusInterfaceProxy<Xml extends string = string, Name extends string = string> = string extends Xml
    ? DBusProxy & UntypedMembers & RemoteProperties<InterfaceDescription, UntypedMembers>
    : DBusProxy &
          ProxyMembers<Described<Xml, Name>> &
          RemoteProperties<Described<Xml, Name>, CachedProperties<Described<Xml, Name>>>;

type Arguments = { signature: string; count: number };
type PropertyChange = [name: string, value: Variant | null];

type Introspected = {
    info: DBusInterfaceInfo;
    name: string;
    methods: { name: string; inArgs: Arguments; outArgs: Arguments }[];
    signals: { name: string; args: Arguments }[];
    properties: { name: string; signature: string; flags: DBusPropertyInfoFlags; emitsChangedSignal: string }[];
};

const PROPERTIES_INTERFACE = "org.freedesktop.DBus.Properties";
const EMITS_CHANGED_SIGNAL = "org.freedesktop.DBus.Property.EmitsChangedSignal";
const FAILED = "org.freedesktop.DBus.Error.Failed";
const introspections: Map<string, WeakRef<Introspected>> = new Map();

const finalizers = new FinalizationRegistry<string>((key) => {
    if (introspections.get(key)?.deref() === undefined) {
        introspections.delete(key);
    }
});

const parsed = <Value>(value: Value | null, field: string): Value => {
    if (value === null) {
        throw new Error(`GDBus parsed the introspection XML without a ${field}`);
    }

    return value;
};

const toArguments = (args: DBusArgInfo[] | null): Arguments => {
    const list = parsed(args, "argument list");

    return { signature: list.map((arg) => parsed(arg.signature, "argument signature")).join(""), count: list.length };
};

const readInterface = (xml: string, interfaceName: string): Introspected => {
    const info = DBusNodeInfo.newForXml(xml).lookupInterface(interfaceName);

    if (info === null) {
        throw new Error(`The D-Bus introspection XML declares no interface ${interfaceName}`);
    }

    const emitsChangedSignal = DBusAnnotationInfo.lookup(info.annotations, EMITS_CHANGED_SIGNAL) ?? "true";

    return {
        info,
        name: interfaceName,
        methods: parsed(info.methods, "method list").map((method) => ({
            name: parsed(method.name, "method name"),
            inArgs: toArguments(method.inArgs),
            outArgs: toArguments(method.outArgs),
        })),
        signals: parsed(info.signals, "signal list").map((signal) => ({
            name: parsed(signal.name, "signal name"),
            args: toArguments(signal.args),
        })),
        properties: parsed(info.properties, "property list").map((property) => ({
            name: parsed(property.name, "property name"),
            signature: parsed(property.signature, "property signature"),
            flags: property.flags,
            emitsChangedSignal:
                DBusAnnotationInfo.lookup(property.annotations, EMITS_CHANGED_SIGNAL) ?? emitsChangedSignal,
        })),
    };
};

const introspect = (xml: string, interfaceName: string): Introspected => {
    const key = `${interfaceName} ${xml}`;
    const known = introspections.get(key)?.deref();

    if (known !== undefined) {
        return known;
    }

    const iface = readInterface(xml, interfaceName);
    introspections.set(key, new WeakRef(iface));
    finalizers.register(iface, key);

    return iface;
};

const checkObjectPath = (objectPath: string): void => {
    if (!Variant.isObjectPath(objectPath)) {
        throw new TypeError(`"${objectPath}" is not a valid D-Bus object path`);
    }
};

const findDescriptor = (object: object | null, name: string): PropertyDescriptor | undefined =>
    object === null
        ? undefined
        : (Reflect.getOwnPropertyDescriptor(object, name) ?? findDescriptor(Reflect.getPrototypeOf(object), name));

const hasFlag = (flags: DBusPropertyInfoFlags, flag: DBusPropertyInfoFlags): boolean => (flags & flag) !== 0;

const checkProperty = (
    iface: Introspected,
    implementation: object,
    { name, flags }: Introspected["properties"][number],
): void => {
    const descriptor = findDescriptor(implementation, name);

    if (descriptor === undefined) {
        throw new TypeError(`The implementation of ${iface.name} has no property ${name}`);
    }

    if (hasFlag(flags, DBusPropertyInfoFlags.READABLE) && descriptor.get === undefined && !("value" in descriptor)) {
        throw new TypeError(
            `Clients can read property ${name} of ${iface.name}, but the implementation has no getter for it`,
        );
    }

    if (hasFlag(flags, DBusPropertyInfoFlags.WRITABLE) && descriptor.set === undefined && !descriptor.writable) {
        throw new TypeError(
            `Clients can write property ${name} of ${iface.name}, but the implementation has no setter for it`,
        );
    }
};

const checkImplementation = (iface: Introspected, implementation: object): void => {
    for (const { name } of iface.methods) {
        if (typeof Reflect.get(implementation, name) !== "function") {
            throw new TypeError(`The implementation of ${iface.name} has no method ${name}`);
        }
    }

    for (const property of iface.properties) {
        checkProperty(iface, implementation, property);
    }
};

const declared = <Member extends { name: string }>(
    iface: Introspected,
    members: Member[],
    kind: string,
    name: string,
): Member => {
    const member = members.find((candidate) => candidate.name === name);

    if (member === undefined) {
        throw new Error(`${iface.name} declares no ${kind} ${name}`);
    }

    return member;
};

const packProperty = (iface: Introspected, implementation: object, name: string): Variant =>
    new Variant(declared(iface, iface.properties, "property", name).signature, Reflect.get(implementation, name));

const isOnlyInvalidated = (iface: Introspected, name: string): boolean =>
    declared(iface, iface.properties, "property", name).emitsChangedSignal === "invalidates";

const packReportedProperties = (iface: Introspected, implementation: object): Map<string, Variant> =>
    new Map(
        iface.properties
            .filter(
                ({ flags, emitsChangedSignal }) =>
                    hasFlag(flags, DBusPropertyInfoFlags.READABLE) && !["const", "false"].includes(emitsChangedSignal),
            )
            .map(({ name }) => [name, packProperty(iface, implementation, name)]),
    );

const closeOnceSent = (connection: DBusConnection, fdList: UnixFDList): void => {
    const closeDescriptors = (): void => {
        for (const descriptor of fdList.stealFds()) {
            close(descriptor);
        }
    };

    void connection.flush().then(closeDescriptors, closeDescriptors);
};

const replyTo = (invocation: DBusMethodInvocation, outArgs: Arguments, result: unknown): void => {
    const { signature, count } = outArgs;
    const [value, fdList] = signature.includes("h") ? (result as [unknown, UnixFDList | null]) : [result, null];
    const values = count === 0 ? [] : count === 1 ? [value] : value;

    try {
        invocation.returnValueWithUnixFdList(new Variant(`(${signature})`, values), fdList);
    } finally {
        if (fdList instanceof UnixFDList && areReplyDescriptorsClosed(fdList)) {
            closeOnceSent(invocation.getConnection(), fdList);
        }
    }
};

const replyWithError = (invocation: DBusMethodInvocation, error: unknown): void => {
    if (!(error instanceof GLibError)) {
        invocation.returnDbusError(FAILED, error instanceof Error ? error.message : String(error));

        return;
    }

    const remoteName = DBusError.getRemoteError(error);

    if (remoteName === null) {
        invocation.returnGerror(error);

        return;
    }

    const stripped = error.copy();
    DBusError.stripRemoteError(stripped);
    invocation.returnDbusError(remoteName, stripped.message);
};

const isPromiseLike = (value: unknown): value is PromiseLike<unknown> =>
    typeof value === "object" && value !== null && typeof Reflect.get(value, "then") === "function";

const checkInterfaceName = (interfaceName: string): void => {
    if (!dbusIsInterfaceName(interfaceName)) {
        throw new TypeError(`"${interfaceName}" is not a valid D-Bus interface name`);
    }
};

const checkTimeout = (timeoutMsec: number): void => {
    if (timeoutMsec < -1) {
        throw new TypeError(`${timeoutMsec} is not a valid D-Bus timeout`);
    }
};

const handleMethodCall = (
    iface: Introspected,
    implementation: object,
    methodName: string,
    parameters: Variant,
    invocation: unknown,
): void => {
    if (!(invocation instanceof DBusMethodInvocation)) {
        throw new TypeError("Expected a D-Bus method invocation");
    }

    const reply = (result: unknown): void => {
        try {
            replyTo(invocation, declared(iface, iface.methods, "method", methodName).outArgs, result);
        } catch (error) {
            replyWithError(invocation, error);
        }
    };

    let result: unknown;

    try {
        const method = Reflect.get(implementation, methodName) as (...args: unknown[]) => unknown;
        result = method.apply(implementation, [...(parameters.deepUnpack() as unknown[]), invocation]);
    } catch (error) {
        replyWithError(invocation, error);

        return;
    }

    if (isPromiseLike(result)) {
        result.then(reply, (error: unknown) => {
            replyWithError(invocation, error);
        });
    } else {
        reply(result);
    }
};

const readProperty = (iface: Introspected, implementation: object, name: string): Variant | null => {
    try {
        return packProperty(iface, implementation, name);
    } catch {
        return null;
    }
};

const writeProperty = (implementation: object, name: string, value: Variant): boolean => {
    try {
        return Reflect.set(implementation, name, value.deepUnpack());
    } catch {
        return false;
    }
};

const registerInterface = (
    connection: DBusConnection,
    objectPath: string,
    iface: Introspected,
    getImplementation: () => object,
): number =>
    connection.registerObjectWithClosures2(
        objectPath,
        iface.info,
        (
            _connection: DBusConnection,
            _sender: string | null,
            _objectPath: string,
            _interfaceName: string | null,
            methodName: string,
            parameters: Variant,
            invocation: unknown,
        ): void => {
            handleMethodCall(iface, getImplementation(), methodName, parameters, invocation);
        },
        (
            _connection: DBusConnection,
            _sender: string | null,
            _objectPath: string,
            _interfaceName: string,
            propertyName: string,
        ): Variant | null => readProperty(iface, getImplementation(), propertyName),
        (
            _connection: DBusConnection,
            _sender: string | null,
            _objectPath: string,
            _interfaceName: string,
            propertyName: string,
            value: Variant,
        ): boolean => writeProperty(getImplementation(), propertyName, value),
    );

const findPropertyChanges = (
    iface: Introspected,
    previous: Map<string, Variant>,
    values: Map<string, Variant>,
): PropertyChange[] =>
    [...values]
        .filter(([name, value]) => previous.get(name)?.equal(value) !== true)
        .map(([name, value]) => [name, isOnlyInvalidated(iface, name) ? null : value]);

const packPropertyChanges = (iface: Introspected, changes: PropertyChange[]): Variant =>
    new Variant("(sa{sv}as)", [
        iface.name,
        Object.fromEntries(changes.filter((change): change is [string, Variant] => change[1] !== null)),
        changes.filter(([, value]) => value === null).map(([name]) => name),
    ]);

/**
 * Exports an object implementing one interface of D-Bus introspection XML at a path on a connection, as GJS's
 * `Gio.DBusExportedObject.wrapJSObject` and `export` do. When `xml` is a string literal, the implementation, the
 * signals and the properties are typed from it.
 *
 * Each method call runs the implementation's method of that name and replies with its result, or with the error it
 * throws or its promise rejects with: a `GLib.Error` keeps its D-Bus error name, so throw
 * `Gio.DBusError.newForDbusError(name, message)` for a specific one, and any other error replies
 * `org.freedesktop.DBus.Error.Failed` with its message. A property read or written by a client reads or assigns the
 * implementation's property of that name; a getter or setter that throws replies `org.freedesktop.DBus.Error.Failed`
 * with GDBus's own message, since GDBus takes no error from a property handler. GDBus answers calls to members the XML
 * does not declare, and arguments of the wrong type, with the standard errors. A string literal `xml` types the
 * implementation when its attributes are written as `name="value"` and it declares fewer than 900 members; type any
 * other XML as `string`. In a component, `useDBusObject` exports an object whose properties follow props and state.
 *
 * When a method replies with the path of an object that a component exports, set the state that renders the component
 * inside `flushSync` from `@gtkx/react`. Otherwise the client can receive the path before the object exists.
 *
 * @param connection the connection to export on
 * @param objectPath the object path to export at
 * @param xml D-Bus introspection XML declaring the interface
 * @param interfaceName the interface to export
 * @param implementation the object implementing it, called with `this` set to it
 * @returns the exported interface, which emits its signals and property changes and unexports when disposed
 * @throws A `GLib.Error` when the XML is malformed or the connection already exports the interface at the path, an
 * `Error` when the XML declares an invalid GVariant type or does not declare the interface, and a `TypeError` when the
 * path or the interface name is invalid or the implementation lacks a method or property of the interface, or the
 * getter or setter that clients need for a property.
 * @example
 * const COUNTER_XML = `<node>
 *   <interface name="com.example.Counter">
 *     <method name="Increment">
 *       <arg type="u" name="step" direction="in"/>
 *       <arg type="u" name="value" direction="out"/>
 *     </method>
 *     <property name="Value" type="u" access="read"/>
 *     <signal name="Changed"><arg type="u" name="value"/></signal>
 *   </interface>
 * </node>`;
 *
 * let value = 0;
 * using counter = Gio.exportDBusObject(connection, "/com/example/Counter", COUNTER_XML, "com.example.Counter", {
 *     Increment(step) {
 *         value += step;
 *         counter.emitSignal("Changed", value);
 *         counter.emitPropertyChanged("Value");
 *         return value;
 *     },
 *     get Value() {
 *         return value;
 *     },
 * });
 */
function exportDBusObject<Xml extends string, Name extends DBusInterfaceName<Xml>>(
    connection: DBusConnection,
    objectPath: string,
    xml: Xml,
    interfaceName: Name,
    implementation: AcceptedImplementation<Xml, Name>,
): DBusExportedObject<Xml, Name> {
    checkObjectPath(objectPath);
    checkInterfaceName(interfaceName);
    const iface = introspect(xml, interfaceName);
    checkImplementation(iface, implementation);
    let current: object = implementation;
    let reported: Map<string, Variant> | undefined;

    const emitPropertiesChanged = (changes: PropertyChange[]): void => {
        const parameters = packPropertyChanges(iface, changes);
        connection.emitSignal(null, objectPath, PROPERTIES_INTERFACE, "PropertiesChanged", parameters);
    };

    const registrationId = registerInterface(connection, objectPath, iface, () => current);

    return {
        emitSignal(name, ...args): void {
            const { args: signalArgs } = declared(iface, iface.signals, "signal", name);
            connection.emitSignal(null, objectPath, iface.name, name, new Variant(`(${signalArgs.signature})`, args));
        },
        emitPropertyChanged(name): void {
            if (isOnlyInvalidated(iface, name)) {
                reported?.delete(name);
                emitPropertiesChanged([[name, null]]);
            } else {
                const value = packProperty(iface, current, name);
                reported?.set(name, value);
                emitPropertiesChanged([[name, value]]);
            }
        },
        setImplementation(next): void {
            checkImplementation(iface, next);
            const values = packReportedProperties(iface, next);
            const previous = reported ?? (next === current ? values : packReportedProperties(iface, current));
            reported = values;
            current = next;
            const changes = findPropertyChanges(iface, previous, values);

            if (changes.length > 0) {
                emitPropertiesChanged(changes);
            }
        },
        [Symbol.dispose](): void {
            connection.unregisterObject(registrationId);
        },
    };
}

const defineMember = (proxy: DBusProxy, name: string, descriptor: PropertyDescriptor): void => {
    if (name in proxy) {
        throw new TypeError(`The D-Bus member ${name} has the name of a member the proxy already has`);
    }

    Object.defineProperty(proxy, name, { ...descriptor, enumerable: true });
};

const callOptions = (args: unknown[], count: number): DBusCallOptions =>
    (args.length > count ? (args.pop() as DBusCallOptions | undefined) : undefined) ?? {};

const unpackOutArguments = (reply: Variant, count: number): unknown => {
    const values = reply.deepUnpack() as unknown[];

    if (count === 0) {
        return undefined;
    }

    return count === 1 ? values[0] : values;
};

const defineMethods = (proxy: DBusProxy, iface: Introspected): void => {
    for (const { name, inArgs, outArgs } of iface.methods) {
        const inSignature = `(${inArgs.signature})`;
        const hasFileDescriptors = outArgs.signature.includes("h");

        defineMember(proxy, name, {
            value: async (...args: unknown[]): Promise<unknown> => {
                const { flags, timeoutMsec = -1, fdList, cancellable } = callOptions(args, inArgs.count);

                if (!dbusIsMemberName(name)) {
                    throw new TypeError(`"${name}" is not a valid D-Bus method name`);
                }

                checkTimeout(timeoutMsec);

                const [reply, replyFdList] = await proxy.callWithUnixFdList(
                    name,
                    new Variant(inSignature, args),
                    flags ?? DBusCallFlags.NONE,
                    timeoutMsec,
                    fdList ?? null,
                    cancellable,
                );

                const value = unpackOutArguments(reply, outArgs.count);

                return hasFileDescriptors ? [value, replyFdList] : value;
            },
        });
    }
};

const callProperties = (
    proxy: DBusProxy,
    method: "Get" | "Set",
    parameters: Variant,
    { flags, timeoutMsec = -1, cancellable }: DBusCallOptions = {},
): Promise<Variant> => {
    checkTimeout(timeoutMsec);

    return proxy.call(
        `${PROPERTIES_INTERFACE}.${method}`,
        parameters,
        flags ?? DBusCallFlags.NONE,
        timeoutMsec,
        cancellable,
    );
};

const defineProperties = (proxy: DBusProxy, iface: Introspected): void => {
    for (const { name, flags } of iface.properties) {
        if (hasFlag(flags, DBusPropertyInfoFlags.READABLE)) {
            defineMember(proxy, name, { get: () => proxy.getCachedProperty(name)?.deepUnpack() ?? null });
        }
    }

    defineMember(proxy, "getRemoteProperty", {
        value: async (name: string, options?: DBusCallOptions): Promise<unknown> => {
            const { signature } = declared(iface, iface.properties, "property", name);
            const reply = await callProperties(proxy, "Get", new Variant("(ss)", [iface.name, name]), options);
            const value = reply.getChildValue(0).getVariant();
            const type = value.getTypeString();

            if (type !== signature) {
                throw new GLibError(
                    IOErrorEnum,
                    IOErrorEnum.INVALID_ARGUMENT,
                    `Property "${name}" has a value of type "${type}", but the XML declares "${signature}"`,
                );
            }

            return value.deepUnpack();
        },
    });

    defineMember(proxy, "setRemoteProperty", {
        value: async (name: string, value: unknown, options?: DBusCallOptions): Promise<void> => {
            const { signature } = declared(iface, iface.properties, "property", name);
            const parameters = new Variant("(ssv)", [iface.name, name, new Variant(signature, value)]);
            await callProperties(proxy, "Set", parameters, options);
        },
    });
};

/**
 * Creates a `Gio.DBusProxy` for one interface of D-Bus introspection XML on a remote object, with the interface's
 * members added, as GJS's `Gio.DBusProxy.makeProxyWrapper` does. When `xml` is a string literal, the members are
 * typed from it.
 *
 * Each D-Bus method becomes a method that takes the `in` arguments, packed with their signature, and an optional
 * {@link DBusCallOptions}, and resolves with the `out` arguments unpacked as `GLib.Variant.deepUnpack()` unpacks
 * them: nothing, the one value, or an array of them. When they have file descriptors (`h`), it resolves with the value
 * and the `Gio.UnixFDList` that holds them. Take them with the list's `stealFds()` and close each of them: its `get()`
 * returns a duplicate and leaves the original open until the list is garbage collected. A failed call rejects with a
 * `GLib.Error`, whose D-Bus error name `Gio.DBusError.getRemoteError()` reads, and a reply whose type the XML does not
 * declare rejects with a `GLib.Error` in the `Gio.IOErrorEnum` domain. A method whose name D-Bus does not allow, and a
 * call with a timeout below -1, reject with a `TypeError`.
 *
 * Each readable property reads the proxy's cached value, unpacked, or `null` while the cache holds none, as when the
 * name has no owner or the service reported the property as invalidated; `g-properties-changed` reports changes, and
 * the flag `Gio.DBusProxyFlags.GET_INVALIDATED_PROPERTIES` loads an invalidated property again. In a component,
 * `useProperty` follows a property. `getRemoteProperty` asks the service for the current value of a property, and
 * `setRemoteProperty` writes one. Each D-Bus signal is emitted as the detailed `g-signal::<name>`, so `connect`, `on`,
 * `once` and `useSignal` subscribe to it, and its parameters unpack with the signal's signature in parentheses. Keep
 * the proxy where running code can reach it for as long as its handlers should run.
 *
 * @param connection the connection to the bus or peer
 * @param busName the bus name owning the remote object, unique or well-known, or `null` on a peer-to-peer connection
 * @param objectPath the remote object's path
 * @param xml D-Bus introspection XML declaring the interface
 * @param interfaceName the interface to use
 * @param options the proxy's flags, and a cancellable or `AbortSignal` that cancels its creation
 * @returns a promise of the proxy, once it has loaded the properties unless its flags say otherwise
 * @throws A `GLib.Error` when the XML is malformed, an `Error` when it declares an invalid GVariant type or does not
 * declare the interface, and a `TypeError` when the bus name, the path or the interface name is invalid or a member of
 * the interface has the name of a member the proxy already has, such as `call`.
 * @example
 * const counter = await Gio.createDBusProxy(
 *     connection,
 *     "com.example.Counter",
 *     "/com/example/Counter",
 *     COUNTER_XML,
 *     "com.example.Counter",
 * );
 * const value = await counter.Increment(1);
 * counter.connect("g-signal::Changed", (_sender, _signal, parameters) => {
 *     const [changed] = parameters.deepUnpack<"(u)">();
 *     console.log(changed, counter.Value);
 * });
 */
async function createDBusProxy<Xml extends string, Name extends DBusInterfaceName<Xml>>(
    connection: DBusConnection,
    busName: string | null,
    objectPath: string,
    xml: Xml,
    interfaceName: Name,
    options: DBusProxyOptions = {},
): Promise<DBusInterfaceProxy<Xml, Name>> {
    if (busName === null && connection.getUniqueName() !== null) {
        throw new TypeError("A message bus connection needs a bus name");
    }

    if (busName !== null && !dbusIsName(busName)) {
        throw new TypeError(`"${busName}" is not a valid D-Bus name`);
    }

    checkObjectPath(objectPath);
    checkInterfaceName(interfaceName);
    const iface = introspect(xml, interfaceName);

    const proxy = await DBusProxy.new(
        connection,
        options.flags ?? DBusProxyFlags.NONE,
        iface.info,
        busName,
        objectPath,
        interfaceName,
        options.cancellable,
    );

    defineMethods(proxy, iface);
    defineProperties(proxy, iface);

    return proxy as DBusInterfaceProxy<Xml, Name>;
}

export {
    createDBusProxy,
    type DBusCallOptions,
    type DBusControlledProperties,
    type DBusExportedObject,
    type DBusImplementation,
    type DBusInterfaceName,
    type DBusInterfaceProxy,
    type DBusProxyOptions,
    exportDBusObject,
};
