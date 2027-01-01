import {
    disconnectSignal,
    offSignal,
    onceSignal,
    onSignal,
    type SignalHandler,
    type SignalHandlerId,
} from "@gtkx/runtime";
import {
    type BindingTransform,
    fromPropertyValue,
    getHandle,
    intoValue,
    setObjectProperty,
    type TypedSignalHandler,
    type SignalMethodReceiver,
    type SignalName,
    t,
} from "@gtkx/runtime/internal";
import { Binding, BindingGroup, type Closure, Object as GObject, type Value } from "../gobject.js";

declare module "../gobject.js" {
    interface Object {
        /** GType the instance's class is registered under, stored on the prototype. */
        __type__: Type;

        /**
         * Disconnects the handler `connect` returned the given id for.
         *
         * @param handlerId Id of the handler to disconnect.
         */
        disconnect<TThis extends object>(
            this: TThis & SignalMethodReceiver<TThis, "disconnect">,
            handlerId: SignalHandlerId,
        ): void;

        /**
         * Connects a handler that runs on every emission of `sigName`, remembering it so `off` can
         * take the same callback back off again. As with `connect`, the handler stops running once the
         * object is garbage-collected.
         *
         * @param sigName Signal to connect to.
         * @param callback Handler invoked on each emission.
         * @param isAfter Run the handler after the default handler rather than before it.
         * @returns The same object, so calls chain.
         */
        on<TThis extends object, K extends SignalName<TThis>>(
            this: TThis & SignalMethodReceiver<TThis, "on">,
            sigName: K,
            callback: TypedSignalHandler<TThis, K>,
            isAfter?: boolean,
        ): TThis;

        /**
         * Connects a handler that runs at most once and disconnects itself after the first emission.
         *
         * @param sigName Signal to connect to.
         * @param callback Handler invoked on the first emission.
         * @param isAfter Run the handler after the default handler rather than before it.
         * @returns The same object, so calls chain.
         */
        once<TThis extends object, K extends SignalName<TThis>>(
            this: TThis & SignalMethodReceiver<TThis, "once">,
            sigName: K,
            callback: TypedSignalHandler<TThis, K>,
            isAfter?: boolean,
        ): TThis;

        /**
         * Disconnects a handler previously connected with `on` or `once`, given the same callback.
         *
         * @param sigName Signal the handler was connected to.
         * @param callback The handler that was connected.
         * @returns The same object, so calls chain.
         */
        off<TThis extends object, K extends SignalName<TThis>>(
            this: TThis & SignalMethodReceiver<TThis, "off">,
            sigName: K,
            callback: TypedSignalHandler<TThis, K>,
        ): TThis;
    }
}

type Transform<TFrom, TTo> = BindingTransform<Binding, TFrom, TTo> | Closure | null | undefined;
type BindingClosure = Closure | ((binding: Binding, from: Value, to: Value) => boolean) | null | undefined;

const LIBRARY = "libgobject-2.0.so.0";

const CLOSURE_ARG = {
    type: t.boxed("GClosure", { ownership: "borrowed", sharedLibrary: LIBRARY, getTypeFnName: "g_closure_get_type" }),
    isClosureInvoked: true,
};

const BINDING_ARGS = [
    { type: t.string("borrowed"), isRequired: true },
    { type: t.object("borrowed", undefined, "GObject"), isRequired: true },
    { type: t.string("borrowed"), isRequired: true },
    { type: t.flags(LIBRARY, "g_binding_flags_get_type", false) },
    CLOSURE_ARG,
    CLOSURE_ARG,
];

const bindPropertyWithClosures = t.fn(LIBRARY, "g_object_bind_property_with_closures", () => ({
    args: [{ type: t.object("borrowed", undefined, "GObject"), isRequired: true }, ...BINDING_ARGS],
    returns: t.object("borrowed", () => Binding, "GBinding"),
}));

const bindingGroupBindWithClosures = t.fn(LIBRARY, "g_binding_group_bind_with_closures", () => ({
    args: [{ type: t.object("borrowed", undefined, "GBindingGroup"), isRequired: true }, ...BINDING_ARGS],
    returns: t.void,
}));

const readSource = (binding: Binding, value: Value): unknown =>
    fromPropertyValue(binding.dupSource(), binding.getSourceProperty(), getHandle(value));

const readTarget = (binding: Binding, value: Value): unknown =>
    fromPropertyValue(binding.dupTarget(), binding.getTargetProperty(), getHandle(value));

const transformClosure = <TFrom, TTo>(
    transform: Transform<TFrom, TTo>,
    read: (binding: Binding, value: Value) => unknown,
): BindingClosure => {
    if (typeof transform !== "function") {
        return transform;
    }

    return (binding: Binding, from: Value, to: Value): boolean => {
        const [hasSucceeded, value] = transform(binding, read(binding, from) as TFrom);

        if (hasSucceeded) {
            intoValue(getHandle(to), value);
        }

        return hasSucceeded;
    };
};

GObject.prototype.bindPropertyFull = function (
    sourceProperty,
    target,
    targetProperty,
    flags,
    transformTo,
    transformFrom,
): Binding {
    return bindPropertyWithClosures(
        this,
        sourceProperty,
        target,
        targetProperty,
        flags,
        transformClosure(transformTo, readSource),
        transformClosure(transformFrom, readTarget),
    ) as Binding;
};

BindingGroup.prototype.bindFull = function (
    sourceProperty,
    target,
    targetProperty,
    flags,
    transformTo,
    transformFrom,
): void {
    bindingGroupBindWithClosures(
        this,
        sourceProperty,
        target,
        targetProperty,
        flags,
        transformClosure(transformTo, readSource),
        transformClosure(transformFrom, readTarget),
    );
};

GObject.prototype.setProperty = function (propertyName, value): void {
    setObjectProperty(this, propertyName, value);
};

GObject.prototype.disconnect = function <TThis extends object>(this: TThis, handlerId: SignalHandlerId): void {
    disconnectSignal(this, handlerId);
};

GObject.prototype.on = function <TThis extends object, K extends SignalName<TThis>>(
    this: TThis,
    signal: K,
    handler: SignalHandler & TypedSignalHandler<TThis, K>,
    isAfter?: boolean,
): TThis {
    onSignal(this, signal, handler, isAfter);

    return this;
};

GObject.prototype.once = function <TThis extends object, K extends SignalName<TThis>>(
    this: TThis,
    signal: K,
    handler: SignalHandler & TypedSignalHandler<TThis, K>,
    isAfter?: boolean,
): TThis {
    onceSignal(this, signal, handler, isAfter);

    return this;
};

GObject.prototype.off = function <TThis extends object, K extends SignalName<TThis>>(
    this: TThis,
    signal: K,
    handler: SignalHandler & TypedSignalHandler<TThis, K>,
): TThis {
    offSignal(this, signal, handler);

    return this;
};
