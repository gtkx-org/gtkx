import { type AnyClass, getParentClass, walkClassChain } from "@gtkx/utils";
import type { classStruct, interfaceImpl, InterfaceImplSlot } from "./class-brand.js";
import type { DeclaredSignalEmitMap, DeclaredSignalMap } from "./declared-signal-types.js";
import type { Descriptor } from "./descriptor-types.js";
import type { FutureTypes } from "./future-types.js";
import type { Camelized, Canonical, Dashed, ReadableProperties, WritableProperties } from "./property-types.js";
import { asyncVfuncFinish, asyncVfuncStart } from "./async-vfunc.js";
import { bind } from "./bind.js";
import { callLayout } from "./call-layout.js";
import { wrapCallback } from "./callback.js";
import { prepareClassOptions } from "./class-options.js";
import { type ClassSignal, prepareClassSignals } from "./class-signals.js";
import { uint32T } from "./descriptors.js";
import { registerElementMetadata } from "./element-metadata.js";
import { guardLibraryMembers } from "./initialization.js";
import { insertMixinLayer } from "./mixin.js";
import {
    bindFunction,
    type ExternalObject,
    type Handle,
    registerClass as nativeRegisterClass,
    type RegisterClassInterface as NativeRegisterClassInterface,
    type RegisterClassOptions as NativeRegisterClassOptions,
    type RegisterClassVfunc as NativeRegisterClassVfunc,
} from "./native.js";
import {
    buildPropertyDispatch,
    GET_PROPERTY_VFUNC,
    installClassProperties,
    installPropertyDispatch,
    makeGetProperty,
    makeSetProperty,
    type PropertyDispatch,
    type PropertySpec,
    type PropertyVfunc,
    SET_PROPERTY_VFUNC,
} from "./properties.js";
import {
    declaredPropertyMember,
    descriptorFreePropertySpec,
    propertyMapOverride,
    writablePropertyMapOverride,
} from "./property-brand.js";
import {
    classLabel,
    getClassStructClass,
    getClassType,
    getExactWrapperClass,
    interfaceMembersFor,
    isCallScopedWrapper,
    isDerivedType,
    markDerivedClass,
    registerClassType,
    type VfuncDescriptor,
    wrapHandle,
} from "./registry.js";
import { callbackAdapter, compileDescriptors } from "./scalar-plan.js";
import {
    classSignalMember,
    declaredSignalMember,
    naturalSignalMember,
    signalEmitMapOverride,
    signalMapOverride,
} from "./signal-brand.js";
import {
    canonicalSignalName,
    connectClosureSignal,
    type DeclaredSignalTypes,
    emitDeclaredSignal,
    installSignalDispatch,
    overrideSignalClassClosure,
    signalForHandlerName,
    type SignalHandlerId,
    signalIdFor,
} from "./signal.js";
import {
    getErrorType,
    isTypedEnum,
    TYPE_INTERFACE,
    TYPE_INVALID,
    TYPE_NONE,
    type TypedClass,
    type TypedEnum,
    typeFromName,
    typeFundamental,
    typeInterfacePrerequisites,
    typeInterfaces,
    typeIsA,
    typeName,
    typeParent,
} from "./type.js";
import { callParent } from "./vfunc-call.js";
import {
    assertRequiredSlots,
    findClassVfuncDescriptor,
    findInterfaceVfuncDescriptor,
    type unfillableSlots,
    VFUNC_METHOD_PATTERN,
} from "./vfunc.js";

/** A generated interface value, such as `Gio.ListModel`, accepted by {@link registerClass}. */
type Interface<TImpl, TInstance = object> = AnyClass &
    InterfaceImplSlot<TImpl, TInstance> & {
        /**
         * @deprecated Since 2.19. Use the `Impl` type of the interface, such as `Gio.ListModelImpl`. It will be removed
         * in 3.0.
         */
        __impl__: (impl: Partial<TImpl> & object) => TInstance;
    };

/** The instance type of the interface value `TInterface`, such as `Gio.ListModel` for `typeof Gio.ListModel`. */
type InterfaceInstance<TInterface extends Interface<never>> = TInterface extends {
    [interfaceImpl]?: (...args: never[]) => infer TInstance;
    __impl__?: (...args: never[]) => infer TInstance;
}
    ? TInstance
    : never;

/** Property-map keys in the camelCase spelling hooks use. */
type InstalledNames<TProperties> = string extends keyof TProperties
    ? never
    : Camelized<Dashed<keyof TProperties & string>>;

/** The `notify` names of the declared properties. */
type DeclaredNotifyName<TProperties> = string extends keyof TProperties
    ? never
    : `notify::${Canonical<Uncapitalize<keyof TProperties & string>>}`;

/** Handler map of a registered instance: inherited and interface signals plus declared ones. */
type RegisteredSignalMap<TSignalSurface, TProperties, TSignals> = TSignalSurface &
    Record<DeclaredNotifyName<TProperties>, TSignalSurface["notify" & keyof TSignalSurface]> &
    DeclaredSignalMap<TSignals>;

/** Emission map of a registered instance: inherited and interface signals plus declared ones. */
type RegisteredSignalEmitMap<TSignalEmitSurface, TProperties, TSignals> = TSignalEmitSurface &
    Record<DeclaredNotifyName<TProperties>, TSignalEmitSurface["notify" & keyof TSignalEmitSurface]> &
    DeclaredSignalEmitMap<TSignals>;

/** Signal methods added for declared names. */
type DeclaredSignalMethods<
    TSignals,
    TBlockedMembers extends PropertyKey,
    THandlers = DeclaredSignalMap<TSignals>,
    TEmissions = DeclaredSignalEmitMap<TSignals>,
> = Pick<
    {
        connect<K extends keyof THandlers & string>(
            signal: K,
            handler: THandlers[K],
            isAfter?: boolean,
        ): SignalHandlerId;
        emit<K extends keyof TEmissions & string>(
            sigName: K,
            ...args: (TEmissions[K] & { args: unknown[] })["args"]
        ): unknown;
        on<K extends keyof THandlers & string>(sigName: K, callback: THandlers[K], isAfter?: boolean): unknown;
        once<K extends keyof THandlers & string>(sigName: K, callback: THandlers[K], isAfter?: boolean): unknown;
        off<K extends keyof THandlers & string>(sigName: K, callback: THandlers[K]): unknown;
    },
    Exclude<"connect" | "emit" | "off" | "on" | "once", TBlockedMembers>
>;

/** Camel-cased names of the declared properties whose ParamSpecs are descriptor-free. */
type DescriptorFreePropertyNames<TProperties> = string extends keyof TProperties
    ? never
    : {
          [K in keyof TProperties & string]: TProperties[K] extends { readonly [descriptorFreePropertySpec]: true }
              ? Camelized<Dashed<K>>
              : never;
      }[keyof TProperties & string];

/** The names among `TNames` that `TInstance` does not declare `readonly`, found without resolving their types. */
type WritableMemberNames<TInstance, TNames extends keyof TInstance> = {
    [K in TNames]: (<U>() => U extends { [P in keyof Pick<TInstance, K>]: 0 } ? 1 : 2) extends <U>() => U extends {
        -readonly [P in keyof Pick<TInstance, K>]: 0;
    }
        ? 1
        : 2
        ? K
        : never;
}[TNames];

/** The members {@link RegisteredInstance} adds to an instance of the class passed to {@link registerClass}. */
type RegisteredMembers<
    TInstance,
    TProperties,
    TSignals,
    TRemainingInterfaces extends readonly Interface<never>[],
    TMemberSurface = object,
    TSignalSurface = TInstance extends { [signalMapOverride]?: infer TResolver }
        ? TResolver extends () => infer TMap
            ? NonNullable<TMap>
            : TInstance extends { __signals__?: infer TMap }
              ? NonNullable<TMap>
              : object
        : TInstance extends { __signals__?: infer TMap }
          ? NonNullable<TMap>
          : object,
    TSignalEmitSurface = TInstance extends { [signalEmitMapOverride]?: infer TResolver }
        ? TResolver extends () => infer TMap
            ? NonNullable<TMap>
            : TInstance extends { __signalEmit__?: infer TMap }
              ? NonNullable<TMap>
              : object
        : TInstance extends { __signalEmit__?: infer TMap }
          ? NonNullable<TMap>
          : object,
    TPropertySurface = ReadableProperties<TInstance>,
    TWritablePropertySurface = WritableProperties<TInstance>,
    TNaturalInstanceMembers extends PropertyKey = TInstance extends {
        [naturalSignalMember]?: infer TMembers;
    }
        ? keyof NonNullable<TMembers>
        : never,
    TClassInstanceSignals extends PropertyKey = TInstance extends {
        [classSignalMember]?: infer TMembers;
    }
        ? keyof NonNullable<TMembers>
        : never,
    TLegacySignalMembers extends PropertyKey = "connect" | "disconnect" | "emit" | "off" | "on" | "once",
    TInstalledPropertyCandidate = TInstance & TMemberSurface,
    TRegisteredPropertySurface = Omit<TPropertySurface, InstalledNames<TProperties>> &
        Pick<TInstalledPropertyCandidate, DescriptorFreePropertyNames<TProperties> & keyof TInstalledPropertyCandidate>,
    TRegisteredWritablePropertySurface = Omit<TWritablePropertySurface, InstalledNames<TProperties>> &
        Pick<
            TInstalledPropertyCandidate,
            WritableMemberNames<
                TInstalledPropertyCandidate,
                DescriptorFreePropertyNames<TProperties> & keyof TInstalledPropertyCandidate
            >
        >,
> = TRemainingInterfaces extends readonly [
    infer TInterface extends Interface<never>,
    ...infer TRest extends readonly Interface<never>[],
]
    ? InterfaceInstance<TInterface> extends infer TInterfaceInstance extends object
        ? RegisteredMembers<
              TInstance,
              TProperties,
              TSignals,
              TRest,
              TMemberSurface &
                  Omit<
                      TInterfaceInstance,
                      | keyof TInstance
                      | keyof TMemberSurface
                      | "__properties__"
                      | "__writableProperties__"
                      | "__signalEmit__"
                      | "__signals__"
                      | TLegacySignalMembers
                  > & {
                      [
                          K in Extract<
                              TInterfaceInstance extends { [naturalSignalMember]?: infer TMembers }
                                  ? keyof NonNullable<TMembers>
                                  : never,
                              TLegacySignalMembers
                          > as K extends TNaturalInstanceMembers | keyof TMemberSurface ? never : K
                      ]: K extends keyof TInterfaceInstance ? TInterfaceInstance[K] : never;
                  },
              TInterfaceInstance extends { __signals__?: infer TNextSignalMap }
                  ? TSignalSurface & NonNullable<TNextSignalMap>
                  : TSignalSurface,
              TInterfaceInstance extends { __signalEmit__?: infer TNextSignalEmitMap }
                  ? TSignalEmitSurface & NonNullable<TNextSignalEmitMap>
                  : TSignalEmitSurface,
              TPropertySurface & Omit<ReadableProperties<TInterfaceInstance>, keyof TPropertySurface>,
              TWritablePropertySurface & Omit<WritableProperties<TInterfaceInstance>, keyof TWritablePropertySurface>,
              TNaturalInstanceMembers,
              TClassInstanceSignals,
              TLegacySignalMembers
          >
        : never
    : TMemberSurface &
          DeclaredSignalMethods<
              TSignals,
              TNaturalInstanceMembers | Extract<keyof TMemberSurface, TLegacySignalMembers>
          > & {
              [naturalSignalMember]?: Record<
                  TNaturalInstanceMembers | Extract<keyof TMemberSurface, TLegacySignalMembers>,
                  true
              >;
              [classSignalMember]?: Record<TClassInstanceSignals | Dashed<keyof TSignals & string>, true>;
              [declaredSignalMember]?: Record<Dashed<keyof TSignals & string>, true>;
              [signalMapOverride]?: () => RegisteredSignalMap<TSignalSurface, TProperties, TSignals>;
              [signalEmitMapOverride]?: () => RegisteredSignalEmitMap<TSignalEmitSurface, TProperties, TSignals>;
              __signals__?: RegisteredSignalMap<TSignalSurface, TProperties, TSignals>;
              __signalEmit__?: RegisteredSignalEmitMap<TSignalEmitSurface, TProperties, TSignals>;
              [propertyMapOverride]?: () => TRegisteredPropertySurface;
              [writablePropertyMapOverride]?: () => TRegisteredWritablePropertySurface;
              [declaredPropertyMember]?: Record<InstalledNames<TProperties>, true>;
              __properties__: TRegisteredPropertySurface;
              __writableProperties__: TRegisteredWritablePropertySurface;
          };

/**
 * The instance type of a class that {@link registerClass} returns: the instance type of the class it registered, with
 * the members of the interfaces it implements and the properties and signals its registration declares.
 */
type RegisteredInstance<TInstance, TProperties, TSignals, TInterfaces extends readonly Interface<never>[]> = TInstance &
    RegisteredMembers<TInstance, TProperties, TSignals, TInterfaces>;

/**
 * The members {@link RegisteredInstance} adds to an instance of the class passed to {@link registerClass}, as one object
 * type that declarations can name.
 */
type RegisteredInstanceMembers<TInstance, TProperties, TSignals, TInterfaces extends readonly Interface<never>[]> = {
    [K in keyof RegisteredMembers<TInstance, TProperties, TSignals, TInterfaces>]: RegisteredMembers<
        TInstance,
        TProperties,
        TSignals,
        TInterfaces
    >[K];
};

/**
 * `TClass`, whose own construct signatures, with their documentation and every overload, create instances that also
 * have `TMembers`.
 */
type ClassWithMembers<TClass extends AnyClass, TMembers> = (abstract new (
    ...args: any[]
) => InstanceType<TClass> & TMembers) &
    TClass & {
        /** Object the class's instances inherit from. */
        prototype: TMembers;
    };

/** A registered class's construct signature and prototype. */
type RegisteredConstructor<TClass, TArgs extends unknown[], TInstance> = {
    /** Object the class's instances inherit from. */
    prototype: TInstance;
} & (TClass extends new (...args: never) => unknown
    ? new (...args: TArgs) => TInstance
    : abstract new (...args: TArgs) => TInstance);

/**
 * A class that {@link registerClass} returns: the static members of `TClass`, the class it registered, with a constructor
 * that takes `TArgs` and creates a `TInstance`.
 */
type RegisteredParts<TClass, TArgs extends unknown[], TInstance> = Omit<TClass, "prototype"> &
    RegisteredConstructor<TClass, TArgs, TInstance>;

/** The writable properties of the interfaces in `TInterfaces`. */
type InterfaceWritableProperties<TInterfaces> = TInterfaces extends readonly [
    infer TInterface extends Interface<never>,
    ...infer TRest,
]
    ? WritableProperties<InterfaceInstance<TInterface>> & InterfaceWritableProperties<TRest>
    : object;

/** A props bag that also takes a registered class's declared properties and its interfaces' writable properties. */
type RegisteredProps<TProps, TInstance, TProperties, TInterfaces> = NonNullable<TProps> &
    Partial<Omit<InterfaceWritableProperties<TInterfaces>, keyof NonNullable<TProps>>> &
    Partial<Pick<TInstance, InstalledNames<TProperties> & keyof TInstance>>;

/**
 * Construct arguments of a registered class: a props bag inherited from its parent also takes the declared properties
 * and the properties of the interfaces it implements.
 */
type RegisteredConstructorArgs<TArgs extends unknown[], TInstance, TProperties, TInterfaces> = TArgs extends [
    props?: infer TProps,
]
    ? unknown extends TProps
        ? TArgs
        : [] extends TArgs
          ? [props?: RegisteredProps<TProps, TInstance, TProperties, TInterfaces>]
          : [props: RegisteredProps<TProps, TInstance, TProperties, TInterfaces>]
    : TArgs;

/**
 * The registered class with its declared properties and signals. A registration that adds no property to the class's
 * props bag keeps the class's own construct signatures, and their documentation, unless the class's constructor accepts
 * every argument list, as a mixin constructor's `...args: any[]` does.
 */
type RegisteredClass<
    TClass extends AnyClass,
    TProperties,
    TSignals,
    TInterfaces extends readonly Interface<never>[],
> = [InstalledNames<TProperties> | keyof InterfaceWritableProperties<TInterfaces>] extends [never]
    ? unknown[] extends ConstructorParameters<TClass>
        ? RegisteredParts<
              TClass,
              ConstructorParameters<TClass>,
              RegisteredInstance<InstanceType<TClass>, TProperties, TSignals, TInterfaces>
          >
        : ClassWithMembers<TClass, RegisteredInstanceMembers<InstanceType<TClass>, TProperties, TSignals, TInterfaces>>
    : RegisteredParts<
          TClass,
          RegisteredConstructorArgs<ConstructorParameters<TClass>, InstanceType<TClass>, TProperties, TInterfaces>,
          RegisteredInstance<InstanceType<TClass>, TProperties, TSignals, TInterfaces>
      >;

/** An instance of the base class {@link withSignals} returns. */
type SignalBaseInstance<TInstance extends object, TSignals> = RegisteredInstance<
    TInstance,
    Record<never, PropertySpec>,
    TSignals,
    readonly []
>;

/**
 * The class {@link withSignals} returns: `TClass`, whose instances also have the signals that `TSignals` declares. It
 * keeps `TClass`'s static members and its own construct signatures, with their documentation and every overload,
 * unless `TClass`'s constructor accepts every argument list, as a mixin constructor's `...args: any[]` does.
 */
type SignalClass<TClass extends AnyClass, TSignals> = RegisteredClass<
    TClass,
    Record<never, PropertySpec>,
    TSignals,
    readonly []
>;

/**
 * A class whose instances are `TInstance` with the signals that `TSignals` declares, constructed with `TArgs`, and
 * abstract when `TAbstract` is `true`.
 *
 * @deprecated Since 2.5. Use {@link SignalClass}, the type {@link withSignals} returns. It will be removed in 3.0.
 */
type SignalBaseClass<TInstance extends object, TArgs extends unknown[], TSignals, TAbstract extends boolean> = {
    /** Object the class's instances inherit from. */
    prototype: SignalBaseInstance<TInstance, TSignals>;
} & (TAbstract extends true
    ? abstract new (...args: TArgs) => SignalBaseInstance<TInstance, TSignals>
    : new (...args: TArgs) => SignalBaseInstance<TInstance, TSignals>);

/** A numeric GType, a generated or registered wrapper class, or a generated enum or flags type. */
type SignalGType = bigint | AnyClass<TypedClass> | TypedEnum;

/** A signal installed by {@link registerClass}. */
type SignalSpec = {
    /** `GObject.SignalFlags` bit mask, defaulting to `RUN_FIRST`. */
    flags?: number;
    /**
     * Argument GTypes, defaulting to none. Under `future.v3ExactHandlerTypes`, they type the handlers and emissions of
     * the signal, and a `TypedGType` types an argument whose GType does not say what it holds.
     */
    paramTypes?: SignalGType[];
    /** Return GType, defaulting to none. */
    returnType?: SignalGType;
    /** Combines handler results; omitted means the last result wins. */
    accumulator?: "first-wins" | "true-handled";
};

/**
 * `TSignals` with each name that holds an upper-case letter mapped to `never`: GObject keeps a signal under the exact
 * name it was declared with, which its dashed spelling does not reach.
 */
type LowerCaseSignals<TSignals> = {
    [K in keyof TSignals]: string extends K ? SignalSpec : K extends Lowercase<K & string> ? SignalSpec : never;
};

/**
 * The class struct `classInit` receives for a subclass of the class whose instances are `TInstance`: the generated
 * class-struct wrapper of that class, such as `GstTag.TagDemuxClass`, with the members of its ancestors' class
 * structs, or `object` for a class whose ancestors register none.
 */
type ClassStruct<TInstance> = TInstance extends { [classStruct]?: infer TStruct; __classStruct__?: infer TDeclared }
    ? NonNullable<TStruct> & NonNullable<TDeclared> & object
    : object;

/** What {@link registerClass} adds to the new GType beyond the vtable slots it discovers on the class. */
type RegisterClassOptions<
    TInstance extends object,
    TProperties extends Record<string, PropertySpec>,
    TSignals extends Record<string, SignalSpec>,
    TInterfaces extends readonly Interface<never>[],
> = {
    /** Registered GType name, defaulting to the class name. */
    typeName?: string;
    /** Prevents direct construction while allowing registered subclasses. */
    abstract?: boolean;
    /** CSS node name for a `Gtk.Widget` subclass. */
    cssName?: string;
    /**
     * Runs once after registration with the new type's class struct, once the declared properties, signals and
     * virtual functions are installed. It is typed as the generated class-struct wrapper of the class it extends,
     * such as `GstTag.TagDemuxClass`, with the members of its ancestors' class structs, such as `Gst.ElementClass`,
     * and sets the fields a C subclass sets in `class_init`, such as `minStartSize`. An exception propagates after
     * the static GType has already been registered and cannot be undone.
     *
     * @example
     * ```ts
     * const Waveform = registerClass(WaveformBase, {
     *     typeName: "ExampleWaveform",
     *     cssName: "waveform",
     *     classInit(klass) {
     *         klass.setAccessibleRole(Gtk.AccessibleRole.IMG);
     *     },
     * });
     * ```
     */
    classInit?(typeStruct: ClassStruct<TInstance>): void;
    /**
     * Interfaces implemented through matching `vfunc` methods. TypeScript checks the signatures of those methods
     * through the class's own `implements` clause, such as `implements Gio.ListModelImpl`, not through this list.
     * Every member of an `Impl` type is optional, so TypeScript rejects that clause on a class that defines none of
     * them, such as a `Gtk.Scrollable` widget that only overrides the interface's properties: leave the clause out.
     * Inside the class, TypeScript does not accept `this` where the interface is expected. Cast it to the registered
     * class's instance type, as in `new Gtk.SingleSelection({ model: this as LevelStore })`.
     * An interface's prerequisites must be listed too, such as `Gio.Initable` for `Gio.NetworkMonitor`, unless the
     * parent class implements them.
     * To connect to or emit an interface's own signals inside the class body, declare its signal maps there, as in
     * `declare __signals__?: Gio.NetworkMonitorSignals;` and `declare __signalEmit__?: Gio.NetworkMonitorSignalEmit;`.
     */
    implements?: TInterfaces;
    /**
     * ParamSpecs keyed by their JavaScript property names. Keys and ParamSpec names must canonicalize
     * to the same member. A ParamSpec belongs to the class it is declared on, so create one for each class.
     * Writes validate flags, types, and ranges and notify only on changes. Nullish values require a nullable
     * GType; constructor `undefined` means omitted. Leave the object without a wider annotation such as
     * `Record<string, ParamSpec>`, so its keys stay available to `useProperty` and other typed consumers.
     *
     * The properties of an implemented interface are overridden without being listed here. To redeclare a property of
     * the parent class, list the result of `GObject.ParamSpec.override`.
     *
     * A camelCase getter and setter that the class defines for a property remain authoritative, and native reads and
     * writes go through them. JavaScript assignments and element props call the setter directly, so call
     * `this.notify()` with the property's name from it, or `useProperty` and bindings do not see the change. The setter
     * also runs while `super()` executes, when the constructor or the element's first render gives the property a value
     * and always for a construct property. Keep the value in a field declared with `declare`, as in
     * `declare private current: number | undefined;`, and return the default while it is unset: a `#private` field
     * throws there, and a field initializer runs afterwards and overwrites the value.
     */
    properties?: TProperties;
    /**
     * New canonical signal names, in lower case, and specs. Declared GTypes validate emissions, and a matching
     * `on<SignalName>` method, such as `onCycleCompleted` for `cycle-completed`, becomes the default handler, with
     * `this` set to the instance. A registered subclass chains to it with `super.onCycleCompleted()`. When an inherited
     * signal has a generated `vfunc` member, as `clicked` of `Gtk.Button` has `vfuncClicked`, override that member
     * instead.
     */
    signals?: TSignals & NoInfer<LowerCaseSignals<TSignals>>;
};

/** {@link RegisterClassOptions} with the widest instance and property types {@link registerClass} accepts. */
type AnyRegisterClassOptions = RegisterClassOptions<
    object,
    Record<string, PropertySpec>,
    Record<string, SignalSpec>,
    Interface<object>[]
>;

type VfuncFn = NativeRegisterClassVfunc["fn"];
type VfuncGuard = (fn: VfuncFn) => VfuncFn;
type DiscoveredVfunc = VfuncDescriptor & { methodName: string; fn: VfuncFn };
type MethodTable = Map<string, VfuncFn>;
type InstanceMembers = { methods: MethodTable; names: Set<string>; inheritedNames: Set<string> };

type InterfaceVfuncBinding = {
    gtype: bigint;
    vfuncs: DiscoveredVfunc[];
};

type PropertyVfuncSource = {
    klass: AnyClass;
    methods: MethodTable;
    dispatch: PropertyDispatch;
    adoptedTypes: bigint[];
};

type PropertyVfuncSpec = {
    methodName: string;
    isValueOut: boolean;
    makeDispatch: (dispatch: PropertyDispatch) => PropertyVfunc;
};

type ArgPatch = { isCallerAllocated: true } | { isCallScoped: true };
type SignalEntry = [name: string, spec: SignalSpec];
type DeclaredSignals = { native: ClassSignal[]; table: Map<string, DeclaredSignalTypes> };

const INSTANCE_ARG_INDEX = 0;
const VALUE_ARG_INDEX = 2;
const TEARDOWN_VFUNC_NAMES: Set<string> = new Set(["dispose", "finalize"]);
const DISPOSE_METHOD_NAME = "vfuncDispose";
const ACCESSIBLE_PARENT_METHOD_NAME = "vfuncGetAccessibleParent";
const IO_ERROR_NOT_SUPPORTED = 15;

/* TODO: GtkSourceView 5 reads the error of a hover provider that answers false, also when there is none, which ends the
 * process. Answer with an error too. Remove once every GtkSourceView release that GTKX supports accepts false without
 * an error, or GTKX requires Glitter, which does.
 * https://github.com/gtkx-org/gtkx/issues/3430
 */
const vfuncGuards: Map<string, VfuncGuard> = new Map([
    ["HoverProviderInterface.populate", failForFalse],
    ["HoverProviderInterface.populate_finish", failForFalse],
]);

const gIoErrorQuark = bind("libgio-2.0.so.0", "g_io_error_quark", [], uint32T);
const ASYNC_INITABLE_TYPE_NAME = "GAsyncInitable";
const INIT_ASYNC_METHOD_NAME = "vfuncInitAsync";
const baseSignals: WeakMap<AnyClass, Record<string, SignalSpec>> = new WeakMap();

const PROPERTY_VFUNC_SPECS: PropertyVfuncSpec[] = [
    { methodName: GET_PROPERTY_VFUNC, isValueOut: true, makeDispatch: makeGetProperty },
    { methodName: SET_PROPERTY_VFUNC, isValueOut: false, makeDispatch: makeSetProperty },
];

const PROPERTY_VFUNC_NAMES: Set<string> = new Set(PROPERTY_VFUNC_SPECS.map((spec) => spec.methodName));
const TYPE_NAME_PATTERN = /^[A-Za-z_][A-Za-z0-9\-_+]{2,}$/;
const SIGNAL_OVERRIDE_PATTERN = /^on[A-Z]/;

/**
 * Returns an unregistered subclass of `base` that declares `signals`, so a class extending it can emit,
 * connect and listen to them on `this` inside its own body. {@link registerClass} installs these signals
 * together with its `signals` option when it registers that class; a name declared in both is an error.
 *
 * @example
 * ```ts
 * class Counter extends withSignals(GObject.Object, { "cycle-completed": { paramTypes: [GObject.TYPE_INT] } }) {
 *     tick(cycles: number): void {
 *         this.emit("cycle-completed", cycles);
 *     }
 * }
 *
 * const RegisteredCounter = registerClass(Counter, { typeName: "ExampleCounter" });
 * ```
 *
 * @param base The generated or registered class to extend.
 * @param signals Signal specs keyed by name, as in the `signals` option of {@link registerClass}.
 * @returns A base class with the constructors and static members of `base`, whose instances have the declared signals
 * in their type.
 */
function withSignals<T extends AnyClass, const TSignals extends Record<string, SignalSpec>>(
    base: T,
    signals: TSignals & NoInfer<LowerCaseSignals<TSignals>>,
): SignalClass<
    T,
    "v3ExactHandlerTypes" extends keyof FutureTypes ? TSignals : Record<keyof TSignals & string, SignalSpec>
>;
function withSignals(base: AnyClass, signals: Record<string, SignalSpec>): AnyClass {
    const klass: AnyClass = class extends base {};
    Object.defineProperty(klass, "name", { value: base.name });
    baseSignals.set(klass, signals);

    return klass;
}

/**
 * Registers a wrapper subclass as a GType with discovered vfuncs, properties, signals, and interfaces.
 * Vfuncs must be prototype methods; function-valued fields never reach the vtable. A matching
 * `on<SignalName>` method becomes the signal's default handler.
 *
 * `vfuncConstructed` runs before field initializers and the constructor body, so keep the state it sets in
 * properties or in fields declared with `declare`. Of the properties given to the constructor or as element
 * props, only construct properties are set by then. Native-created
 * instances never run the JavaScript constructor, so native-required state belongs in properties
 * or `vfuncConstructed`. A new `Gio.AsyncInitable` must implement `vfuncInitAsync`.
 *
 * An object of a class that extends a library's `Gio.Initable` or `Gio.AsyncInitable` class, such as `UDisks.Client`,
 * has to be initialized after construction. Until `init` or `initAsync` succeeds, except while either runs, the
 * methods it inherits from the library throw, and so do reads of the properties the library declares, including those
 * of `useProperty` and of a binding with `SYNC_CREATE`. Its signals, property writes, the properties the class itself
 * declares and construct properties work before that, a construct-only one when the constructor was given it.
 *
 * As in GJS, `vfuncDispose` runs only while the instance's JavaScript object is alive. A disposal
 * that follows its garbage collection skips the override and runs the parent implementation. It also skips a default
 * handler such as `onDestroy`, signal handlers and emission hooks. For a widget that JavaScript never referenced,
 * `onDestroy` receives an instance that is valid only until the handler returns.
 *
 * A ParamSpec from the `properties` option exposes `name`, `nick`, `blurb`, `flags`, `valueType` and
 * `ownerType` as fields, and its default through `getDefaultValue()`. To look a property up on a
 * registered class, use its class-struct wrapper, as in
 * `GObject.ObjectClass.peek(TaggedScale).findProperty("tag")`.
 *
 * To tell an instance from another type with `instanceof`, test against the class that you passed in, as in
 * `owner instanceof CanvasBase`. The result is the same as with the returned class, for which TypeScript narrows the type
 * only where the test is true, and not in the `else` branch.
 *
 * @param klass The wrapper subclass to register.
 * @param options Additional GType configuration.
 * @returns The registered class with declared properties and signals in its type.
 * @throws For invalid parents, names, interfaces, vfuncs, properties or signals, and for a `cssName` on a class that is
 * not a `Gtk.Widget`. With a `TypeError` when the parent requires a virtual function that JavaScript cannot implement,
 * as `Gio.DBusInterfaceSkeleton` does, when the class is already registered, or identifying the class that took it first
 * when the GType name is, as when two installed versions of one package both register it. A `classInit` exception
 * propagates after the static type has been registered and cannot be undone.
 */
function registerClass<
    T extends AnyClass<TypedClass & { [unfillableSlots]?: never }>,
    TProperties extends Record<string, PropertySpec> = Record<never, PropertySpec>,
    const TSignals extends Record<string, SignalSpec> = Record<never, SignalSpec>,
    const TInterfaces extends readonly Interface<never>[] = readonly [],
>(
    klass: T,
    options?: RegisterClassOptions<T["prototype"], TProperties, TSignals, TInterfaces>,
): RegisteredClass<
    T,
    TProperties,
    "v3ExactHandlerTypes" extends keyof FutureTypes ? TSignals : Record<keyof TSignals & string, SignalSpec>,
    TInterfaces
>;
function registerClass(klass: AnyClass, options: AnyRegisterClassOptions = {}): AnyClass {
    assertUnregistered(klass);
    const parentType = resolveParentType(klass);
    const name = resolveTypeName(klass, options);
    assertTypeNameAvailable(klass, name, parentType);
    const declaredTypes = resolveInterfaceTypes(klass, options.implements ?? []);
    assertInterfacePrerequisites(klass, parentType, declaredTypes);
    sortInterfaceTypes(parentType, declaredTypes);
    const adoptedTypes = declaredTypes.filter((gtype) => !typeIsA(parentType, gtype));
    const properties = options.properties ?? {};
    const signals = resolveDeclaredSignals(klass, collectSignalEntries(klass, options.signals ?? {}));
    const { methods, inheritedNames } = collectInstanceMembers(klass);
    checkAsyncInitable(klass, adoptedTypes, methods);
    assertRequiredSlots(klass, parentType, methods);
    const dispatch = buildPropertyDispatch({ klass, properties, adoptedTypes, methods });

    const classVfuncs = [
        ...discoverClassVfuncs(klass, methods),
        ...propertyVfuncs({ klass, methods, dispatch, adoptedTypes }),
    ];

    const claimedMethodNames = new Set(classVfuncs.map((vfunc) => vfunc.methodName));
    const slotMethods = keepAccessibleParent(klass, parentType, methods);
    const interfaceBindings = discoverInterfaceBindings(slotMethods, parentType, declaredTypes, claimedMethodNames);
    assertClaimedVfuncs(klass, methods, claimedMethodNames, interfaceBindings);
    const installSignals = prepareClassSignals(signals.native, parentType, declaredTypes);
    const initializeClassOptions = prepareClassOptions(klass, { cssName: options.cssName });
    const nativeOptions = toNativeOptions(klass, classVfuncs, interfaceBindings, options);
    let classStruct: ExternalObject<Handle> | undefined;

    nativeOptions.initialize = (handle, type) => {
        classStruct = handle;
        initializeClassOptions(handle);
        installSignals(type);
        installClassProperties(handle, properties, adoptedTypes);
    };

    const newType: bigint = nativeRegisterClass(name, parentType, nativeOptions);
    registerClassType(klass, newType);
    markDerivedClass(klass);

    if (!isDerivedType(parentType)) {
        guardLibraryMembers(klass, parentType);
    }

    installSignalOverrides(newType, methods);
    installPropertyDispatch(klass, dispatch);
    applyInterfaceMixins(klass, adoptedTypes, inheritedNames);
    installDeclaredSignalMethods(klass, signals.table);
    registerElementMetadata(name, {}, dispatch.elementProperties);
    invokeClassInit(options, newType, classStruct);

    return klass;
}

function invokeClassInit(
    options: AnyRegisterClassOptions,
    newType: bigint,
    classStruct: ExternalObject<Handle> | undefined,
): void {
    if (options.classInit === undefined) {
        return;
    }

    const structClass = getClassStructClass(newType);

    if (structClass === undefined) {
        throw new Error("registerClass: no ancestor of the new type registers a class struct wrapper");
    }

    if (classStruct === undefined) {
        throw new Error("registerClass: GLib did not initialize the class struct of the new type");
    }

    options.classInit(wrapHandle(classStruct, structClass));
}

function resolveTypeName(klass: AnyClass, options: AnyRegisterClassOptions): string {
    const name = options.typeName ?? klass.name;

    if (!name) {
        throw new TypeError("registerClass: cannot derive a GType name (anonymous class with no typeName option)");
    }

    if (!TYPE_NAME_PATTERN.test(name)) {
        throw new TypeError(
            `registerClass: '${name}' is not a valid GType name (a letter or underscore, then at ` +
                "least two more characters, all from A-Z, a-z, 0-9, '-', '_' and '+')",
        );
    }

    return name;
}

const describeClass = (klass: AnyClass, parentType: bigint): string =>
    `${classLabel(klass)} extending ${typeName(parentType)}`;

function assertUnregistered(klass: AnyClass): void {
    const registered = getClassType(klass);

    if (registered === TYPE_INVALID) {
        return;
    }

    throw new TypeError(
        `registerClass: ${classLabel(klass)} is already registered as '${typeName(registered)}'. Register each class ` +
            "once, outside components, and extend it to register another type",
    );
}

function assertTypeNameAvailable(klass: AnyClass, name: string, parentType: bigint): void {
    const registered = typeFromName(name);

    if (registered === TYPE_INVALID) {
        return;
    }

    const owner = isDerivedType(registered)
        ? describeClass(getExactWrapperClass(registered), typeParent(registered))
        : "a native library";

    throw new TypeError(
        `registerClass: the GType name '${name}' is already registered by ${owner}, so ` +
            `${describeClass(klass, parentType)} cannot use it. When two installed versions of one package both ` +
            "register the name, install a single version of that package; otherwise choose another typeName.",
    );
}

function resolveInterfaceType(klass: AnyClass, entry: AnyClass): bigint {
    const gtype = getClassType(entry);

    if (typeFundamental(gtype) !== TYPE_INTERFACE) {
        const label = typeof entry === "function" ? entry.name : String(entry);

        throw new TypeError(
            `registerClass: ${klass.name} lists '${label}' in implements, which is not a registered interface`,
        );
    }

    return gtype;
}

function resolveInterfaceTypes(klass: AnyClass, entries: AnyClass[]): bigint[] {
    return [...new Set(entries.map((entry) => resolveInterfaceType(klass, entry)))];
}

function checkAsyncInitable(klass: AnyClass, adoptedTypes: bigint[], methods: MethodTable): void {
    const isAsyncInitable = adoptedTypes.some((gtype) => typeName(gtype) === ASYNC_INITABLE_TYPE_NAME);

    if (isAsyncInitable && !methods.has(INIT_ASYNC_METHOD_NAME)) {
        throw new TypeError(
            `registerClass: ${klass.name} implements Gio.AsyncInitable without overriding 'vfuncInitAsync'; ` +
                "the default 'init_async' would run 'vfuncInit' on a worker thread",
        );
    }
}

function applyInterfaceMixins(klass: AnyClass, adoptedTypes: bigint[], inheritedNames: Set<string>): void {
    for (const gtype of adoptedTypes) {
        const members = interfaceMembersFor(gtype);

        if (members !== undefined) {
            insertMixinLayer(klass, members, inheritedNames);
        }
    }
}

function resolveParentType(klass: AnyClass): bigint {
    return (
        walkClassChain(getParentClass(klass), (cls) => {
            const gtype = getClassType(cls);

            return gtype === TYPE_INVALID ? undefined : gtype;
        }) ?? TYPE_INVALID
    );
}

function addOwnMember(members: InstanceMembers, proto: object, name: string, isInherited: boolean): void {
    if (name === "constructor") {
        return;
    }

    if (isInherited) {
        members.inheritedNames.add(name);
    }

    if (members.names.has(name)) {
        return;
    }

    members.names.add(name);
    const descriptor = Object.getOwnPropertyDescriptor(proto, name);

    if (typeof descriptor?.value === "function") {
        members.methods.set(name, descriptor.value as VfuncFn);
    }
}

function addOwnMembers(members: InstanceMembers, klass: AnyClass, isInherited: boolean): void {
    const proto = (klass as { prototype?: object }).prototype;

    if (proto === undefined) {
        return;
    }

    for (const name of Object.getOwnPropertyNames(proto)) {
        addOwnMember(members, proto, name, isInherited);
    }
}

function collectInstanceMembers(klass: AnyClass): InstanceMembers {
    const members: InstanceMembers = { methods: new Map(), names: new Set(), inheritedNames: new Set() };
    let cls: AnyClass | null = klass;

    while (cls !== null && getClassType(cls) === TYPE_INVALID) {
        addOwnMembers(members, cls, cls !== klass);
        cls = getParentClass(cls);
    }

    return members;
}

function registerVfuncGuard(slotName: string, guard: VfuncGuard): void {
    vfuncGuards.set(slotName, guard);
}

function failForFalse(fn: VfuncFn): VfuncFn {
    return function (this: object, ...args): unknown {
        const result = fn.apply(this, args);

        if (result === false) {
            throw Object.assign(new Error("Nothing to show"), {
                __type__: getErrorType(),
                domain: gIoErrorQuark(),
                code: IO_ERROR_NOT_SUPPORTED,
            });
        }

        return result;
    };
}

function buildDiscoveredVfunc(fn: VfuncFn, methodName: string, descriptor: VfuncDescriptor): DiscoveredVfunc {
    const argDescriptors = slotArgDescriptors(descriptor);
    const guard = vfuncGuards.get(`${descriptor.className}.${descriptor.vfuncName}`);

    return {
        ...descriptor,
        methodName,
        argDescriptors,
        fn: wrapVfunc(guard === undefined ? fn : guard(fn), argDescriptors, descriptor),
    };
}

function buildDiscoveredVfuncs(fn: VfuncFn, methodName: string, descriptor: VfuncDescriptor): DiscoveredVfunc[] {
    const pair = descriptor.async;

    return pair === undefined
        ? [buildDiscoveredVfunc(fn, methodName, descriptor)]
        : [
              buildDiscoveredVfunc(asyncVfuncStart(fn, methodName, pair), methodName, descriptor),
              buildDiscoveredVfunc(asyncVfuncFinish(pair.finish), methodName, pair.finish),
          ];
}

function collectDiscoveredVfuncs(
    methods: MethodTable,
    resolveDescriptor: (methodName: string) => VfuncDescriptor | undefined,
    skip?: Set<string>,
): DiscoveredVfunc[] {
    const result: DiscoveredVfunc[] = [];

    for (const [methodName, fn] of methods) {
        const descriptor = skip?.has(methodName) ? undefined : resolveDescriptor(methodName);

        if (descriptor) {
            result.push(...buildDiscoveredVfuncs(fn, methodName, descriptor));
        }
    }

    return result;
}

function skipDisposeWithoutWrapper(klass: AnyClass, dispose: VfuncFn): VfuncFn {
    return function (this: object): unknown {
        return isCallScopedWrapper(this) ? callParent(klass, DISPOSE_METHOD_NAME, this) : dispose.call(this);
    };
}

function guardDispose(klass: AnyClass, methods: MethodTable): MethodTable {
    const dispose = methods.get(DISPOSE_METHOD_NAME);

    return dispose === undefined
        ? methods
        : new Map(methods).set(DISPOSE_METHOD_NAME, skipDisposeWithoutWrapper(klass, dispose));
}

function discoverClassVfuncs(klass: AnyClass, methods: MethodTable): DiscoveredVfunc[] {
    return collectDiscoveredVfuncs(
        guardDispose(klass, methods),
        (methodName) => findClassVfuncDescriptor(klass, methodName) ?? undefined,
        PROPERTY_VFUNC_NAMES,
    );
}

function wrapVfunc(fn: VfuncFn, argDescriptors: Descriptor[], descriptor: VfuncDescriptor): VfuncFn {
    return wrapCallback(
        fn as (...args: unknown[]) => unknown,
        { argDescriptors, returnDescriptor: descriptor.returnDescriptor, hiddenArgs: descriptor.hiddenArgs },
        descriptor.hasInstanceArg === false ? "static-vfunc" : "vfunc",
    );
}

const claimedVfuncNames = (
    claimedMethodNames: Set<string>,
    interfaceBindings: InterfaceVfuncBinding[],
): Set<string> => {
    const claimed = new Set(claimedMethodNames);

    for (const binding of interfaceBindings) {
        for (const vfunc of binding.vfuncs) {
            claimed.add(vfunc.methodName);
        }
    }

    return claimed;
};

const isPrerequisiteMet = (parentType: bigint, declaredTypes: bigint[], prerequisite: bigint): boolean =>
    typeIsA(parentType, prerequisite) || declaredTypes.includes(prerequisite);

function assertPrerequisitesFor(klass: AnyClass, parentType: bigint, declaredTypes: bigint[], iface: bigint): void {
    for (const prerequisite of typeInterfacePrerequisites(iface)) {
        if (!isPrerequisiteMet(parentType, declaredTypes, prerequisite)) {
            throw new TypeError(
                `registerClass: ${klass.name} does not meet prerequisite ` +
                    `'${typeName(prerequisite) ?? String(prerequisite)}' of interface ` +
                    `'${typeName(iface) ?? String(iface)}'`,
            );
        }
    }
}

function assertInterfacePrerequisites(klass: AnyClass, parentType: bigint, declaredTypes: bigint[]): void {
    for (const iface of declaredTypes) {
        assertPrerequisitesFor(klass, parentType, declaredTypes, iface);
    }
}

function assertClaimedVfuncs(
    klass: AnyClass,
    methods: MethodTable,
    claimedMethodNames: Set<string>,
    interfaceBindings: InterfaceVfuncBinding[],
): void {
    const claimed = claimedVfuncNames(claimedMethodNames, interfaceBindings);

    for (const methodName of methods.keys()) {
        if (VFUNC_METHOD_PATTERN.test(methodName) && !claimed.has(methodName)) {
            throw new Error(
                `registerClass: ${klass.name}.${methodName} matches no vtable slot on any ancestor ` +
                    "or implemented interface, so the override would never be called; check the name against " +
                    "the parent class's virtual methods",
            );
        }
    }
}

/* TODO: GTK 4.22 ends the process when a widget below the window says it has no accessible parent. Answer with the
 * widget's own parent instead. Remove once every GTK release that GTKX supports accepts a widget without an accessible
 * parent, or GTKX requires Glitter, which does.
 * https://github.com/gtkx-org/gtkx/issues/3764
 */
function keepAccessibleParent(klass: AnyClass, parentType: bigint, methods: MethodTable): MethodTable {
    const getParent = methods.get(ACCESSIBLE_PARENT_METHOD_NAME);

    const isInherited = typeInterfaces(parentType).some(
        (type) => findInterfaceVfuncDescriptor(type, ACCESSIBLE_PARENT_METHOD_NAME) !== undefined,
    );

    return getParent === undefined || !isInherited
        ? methods
        : new Map(methods).set(ACCESSIBLE_PARENT_METHOD_NAME, function (this: object): unknown {
              return getParent.call(this) ?? callParent(klass, ACCESSIBLE_PARENT_METHOD_NAME, this);
          });
}

function discoverInterfaceBindings(
    methods: MethodTable,
    parentGtype: bigint,
    declaredTypes: bigint[],
    claimedMethodNames: Set<string>,
): InterfaceVfuncBinding[] {
    const declared: Set<bigint> = new Set(declaredTypes);
    const gtypes: Set<bigint> = new Set([...typeInterfaces(parentGtype), ...declaredTypes]);
    const bindings: InterfaceVfuncBinding[] = [];

    for (const gtype of gtypes) {
        const vfuncs = discoverInterfaceVfuncs(methods, gtype, claimedMethodNames);

        if (vfuncs.length > 0 || declared.has(gtype)) {
            bindings.push({ gtype, vfuncs });
        }
    }

    return bindings;
}

function discoverInterfaceVfuncs(
    methods: MethodTable,
    interfaceGtype: bigint,
    claimedMethodNames: Set<string>,
): DiscoveredVfunc[] {
    return collectDiscoveredVfuncs(
        methods,
        (methodName) => findInterfaceVfuncDescriptor(interfaceGtype, methodName),
        claimedMethodNames,
    );
}

const hasDispatchedProperties = (dispatch: PropertyDispatch, adoptedTypes: bigint[]): boolean =>
    dispatch.accessors.length > 0 || adoptedTypes.length > 0;

function propertyVfuncFor(source: PropertyVfuncSource, spec: PropertyVfuncSpec): DiscoveredVfunc | undefined {
    const { klass, methods, dispatch, adoptedTypes } = source;
    const method = methods.get(spec.methodName);

    if (method !== undefined) {
        return buildPropertyVfunc(klass, spec, (descriptor, argDescriptors) =>
            wrapVfunc(method, argDescriptors, descriptor),
        );
    }

    if (!hasDispatchedProperties(dispatch, adoptedTypes)) {
        return undefined;
    }

    return buildPropertyVfunc(klass, spec, () => spec.makeDispatch(dispatch));
}

function propertyVfuncs(source: PropertyVfuncSource): DiscoveredVfunc[] {
    return PROPERTY_VFUNC_SPECS.map((spec) => propertyVfuncFor(source, spec)).filter((vfunc) => vfunc !== undefined);
}

function markArg(argDescriptors: Descriptor[], index: number, patch: ArgPatch): Descriptor[] {
    return argDescriptors.map((arg, at) => (at === index ? { ...arg, ...patch } : arg));
}

function isTeardownSlot(descriptor: VfuncDescriptor): boolean {
    return (
        TEARDOWN_VFUNC_NAMES.has(descriptor.vfuncName) &&
        descriptor.argDescriptors[INSTANCE_ARG_INDEX]?.kind === "object"
    );
}

function slotArgDescriptors(descriptor: VfuncDescriptor): Descriptor[] {
    if (!isTeardownSlot(descriptor)) {
        return descriptor.argDescriptors;
    }

    return markArg(descriptor.argDescriptors, INSTANCE_ARG_INDEX, { isCallScoped: true });
}

function buildPropertyVfunc(
    klass: AnyClass,
    spec: PropertyVfuncSpec,
    makeFn: (descriptor: VfuncDescriptor, argDescriptors: Descriptor[]) => VfuncFn,
): DiscoveredVfunc {
    const { methodName } = spec;
    const descriptor = findClassVfuncDescriptor(klass, methodName);

    if (!descriptor) {
        throw new Error(`registerClass: the parent class exposes no '${methodName}' vtable slot`);
    }

    const argDescriptors = spec.isValueOut
        ? markArg(descriptor.argDescriptors, VALUE_ARG_INDEX, { isCallerAllocated: true })
        : descriptor.argDescriptors;

    return {
        ...descriptor,
        methodName,
        argDescriptors,
        fn: makeFn(descriptor, argDescriptors),
    };
}

function overriddenSignalId(type: bigint, methodName: string): number {
    if (!SIGNAL_OVERRIDE_PATTERN.test(methodName)) {
        return 0;
    }

    const signal = signalForHandlerName(type, methodName);

    return signal === undefined ? 0 : signalIdFor(type, signal);
}

function installSignalOverrides(newType: bigint, methods: MethodTable): void {
    for (const [methodName, fn] of methods) {
        const signalId = overriddenSignalId(newType, methodName);

        if (signalId === 0) {
            continue;
        }

        overrideSignalClassClosure(newType, signalId, fn as (...args: unknown[]) => unknown);
    }
}

function resolveSignalGType(klass: AnyClass, signalName: string, role: string, entry: SignalGType): bigint {
    if (typeof entry === "bigint") {
        return entry;
    }

    if (isTypedEnum(entry)) {
        return entry.__type__;
    }

    const gtype = getClassType(entry);

    if (gtype === TYPE_INVALID) {
        throw new TypeError(
            `registerClass: signal '${signalName}' of ${klass.name} has a class with no registered ` +
                `GType as its ${role}`,
        );
    }

    return gtype;
}

function resolveSignalReturnType(klass: AnyClass, name: string, spec: SignalSpec): bigint | undefined {
    if (spec.returnType === undefined) {
        return undefined;
    }

    const returnType = resolveSignalGType(klass, name, "return type", spec.returnType);

    return returnType === TYPE_NONE ? undefined : returnType;
}

function resolveDeclaredSignal(
    klass: AnyClass,
    name: string,
    spec: SignalSpec,
): { native: ClassSignal; declared: DeclaredSignalTypes } {
    const paramTypes = (spec.paramTypes ?? []).map((entry, index) =>
        resolveSignalGType(klass, name, `parameter ${String(index)}`, entry),
    );

    const returnType = resolveSignalReturnType(klass, name, spec);
    const native: ClassSignal = { name, paramTypes };
    const declared: DeclaredSignalTypes = { paramTypes };

    if (spec.flags !== undefined) {
        native.flags = spec.flags;
    }

    if (spec.accumulator !== undefined) {
        native.accumulator = spec.accumulator;
    }

    if (returnType !== undefined) {
        native.returnType = returnType;
        declared.returnType = returnType;
    }

    return { native, declared };
}

function collectSignalEntries(klass: AnyClass, signals: Record<string, SignalSpec>): SignalEntry[] {
    const entries: SignalEntry[] = Object.entries(signals);
    let cls: AnyClass | null = klass;

    while (cls !== null && getClassType(cls) === TYPE_INVALID) {
        entries.push(...Object.entries(baseSignals.get(cls) ?? {}));
        cls = getParentClass(cls);
    }

    return entries;
}

function resolveDeclaredSignals(klass: AnyClass, entries: SignalEntry[]): DeclaredSignals {
    const native: ClassSignal[] = [];
    const table: Map<string, DeclaredSignalTypes> = new Map();

    for (const [name, spec] of entries) {
        const canonicalName = canonicalSignalName(name);

        if (table.has(canonicalName)) {
            throw new TypeError(`registerClass: ${klass.name} declares the signal '${canonicalName}' more than once`);
        }

        const resolved = resolveDeclaredSignal(klass, name, spec);
        native.push(resolved.native);
        table.set(canonicalName, resolved.declared);
    }

    return { native, table };
}

function installDeclaredSignalMethods(klass: AnyClass, table: Map<string, DeclaredSignalTypes>): void {
    if (table.size === 0) {
        return;
    }

    const findDeclared = (signal: string): DeclaredSignalTypes | undefined => table.get(canonicalSignalName(signal));

    installSignalDispatch(klass, table.keys().toArray(), {
        connect(instance, signal, handler, isAfter): SignalHandlerId {
            findDeclared(signal);

            return connectClosureSignal(instance, signal, handler, isAfter ?? false);
        },
        emit(instance, signal, args): unknown {
            const declared = findDeclared(signal);

            if (declared === undefined) {
                throw new Error(`Unknown signal '${signal}'`);
            }

            return emitDeclaredSignal(instance, signal, declared, args);
        },
    });
}

const toNativeVfunc = (klass: AnyClass, descriptor: DiscoveredVfunc): NativeRegisterClassVfunc => {
    const plans = compileDescriptors(descriptor.argDescriptors, descriptor.returnDescriptor);
    const name = `${klass.name}.${descriptor.methodName}`;

    return {
        byteOffset: descriptor.byteOffset,
        signature: bindFunction(
            plans.args.map((argument) => argument.compiled),
            plans.returns.compiled,
            name,
            callLayout(descriptor.argDescriptors),
            {
                canThrow: descriptor.canThrow ?? false,
                ...(descriptor.errorReturn === undefined ? {} : { errorReturn: descriptor.errorReturn }),
                isReturnRequired: descriptor.isReturnRequired ?? false,
            },
        ),
        fn: callbackAdapter({ ...descriptor, name }, plans)(descriptor.fn as (...args: unknown[]) => unknown),
    };
};

function toNativeInterface(klass: AnyClass, binding: InterfaceVfuncBinding): NativeRegisterClassInterface {
    const nativeInterface: NativeRegisterClassInterface = {
        type: binding.gtype,
        vfuncs: binding.vfuncs.map((descriptor) => toNativeVfunc(klass, descriptor)),
    };

    const vtableSize = binding.vfuncs[0]?.vtableSize;

    if (vtableSize !== undefined) {
        nativeInterface.vtableSize = vtableSize;
    }

    return nativeInterface;
}

function sortInterfaceTypes(parentType: bigint, types: bigint[]): void {
    const pending = new Set(types);
    types.length = 0;

    while (pending.size > 0) {
        const ready = [...pending].filter((type) =>
            typeInterfacePrerequisites(type).every(
                (prerequisite) => typeIsA(parentType, prerequisite) || types.includes(prerequisite),
            ),
        );

        if (ready.length === 0) {
            throw new TypeError("Interface prerequisites cannot be satisfied");
        }

        for (const type of ready) {
            pending.delete(type);
            types.push(type);
        }
    }
}

function toNativeOptions(
    klass: AnyClass,
    classVfuncs: DiscoveredVfunc[],
    interfaceBindings: InterfaceVfuncBinding[],
    source: AnyRegisterClassOptions,
): NativeRegisterClassOptions {
    return {
        flags: source.abstract === true ? 16 : 0,
        vfuncs: classVfuncs.map((descriptor) => toNativeVfunc(klass, descriptor)),
        interfaces: interfaceBindings.map((binding) => toNativeInterface(klass, binding)),
    };
}

function getSharedClass<C>(key: symbol, klass: C, register: () => unknown): C {
    const cached: unknown = Reflect.get(globalThis, key);

    if (typeof cached === "function") {
        return cached as C;
    }

    register();
    Reflect.set(globalThis, key, klass);

    return klass;
}

export {
    type ClassStruct,
    type Interface,
    type InterfaceInstance,
    type LowerCaseSignals,
    registerClass,
    type RegisterClassOptions,
    type RegisteredClass,
    type RegisteredInstance,
    type RegisteredInstanceMembers,
    type RegisteredParts,
    getSharedClass,
    registerVfuncGuard,
    type SignalBaseClass,
    type SignalClass,
    type SignalGType,
    type SignalSpec,
    withSignals,
};
