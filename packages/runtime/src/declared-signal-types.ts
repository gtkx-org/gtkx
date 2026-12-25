import type { AnyClass } from "@gtkx/utils";
import type { FutureTypes } from "./future-types.js";
import type { Dashed } from "./property-types.js";
import type { TypedEnum } from "./type.js";

/** The value a signal carries for a parameter declared with the GType, class or enumeration `TType`. */
type SignalValue<TType> =
    TType extends AnyClass<infer TInstance>
        ? TInstance
        : TType extends TypedEnum
          ? Extract<TType[keyof TType], number>
          : TType extends { readonly __value__?: infer TValue }
            ? Exclude<TValue, undefined>
            : unknown;

/** The values that a signal declared with `TSpec` carries, from its `paramTypes`. */
type SignalValues<TSpec> = "paramTypes" extends keyof TSpec
    ? TSpec extends { paramTypes?: infer TTypes extends unknown[] }
        ? { [I in keyof TTypes]: SignalValue<TTypes[I]> }
        : never
    : [];

/** What an emission takes for `TValues`: a 64-bit integer may also be a number. */
type EmittedValues<TValues> = {
    [I in keyof TValues]: TValues[I] extends bigint ? TValues[I] | number : TValues[I];
};

type DeclaredSignalHandler<TSpec> = "v3ExactHandlerTypes" extends keyof FutureTypes
    ? (...args: SignalValues<TSpec>) => unknown
    : (...args: never[]) => unknown;

type DeclaredSignalEmission<TSpec> = {
    args: "v3ExactHandlerTypes" extends keyof FutureTypes ? EmittedValues<SignalValues<TSpec>> : unknown[];
    result: unknown;
};

/** The names that reach a declared signal: its original and canonical spellings, also with a detail. */
type DeclaredSignalName<TName extends string> = TName | Dashed<TName> | `${TName | Dashed<TName>}::${string}`;

/** Handlers of the signals `TSignals` declares, whose parameters are typed under `future.v3ExactHandlerTypes`. */
type DeclaredSignalMap<TSignals> = {
    [K in keyof TSignals & string as DeclaredSignalName<K>]: DeclaredSignalHandler<TSignals[K]>;
};

/** Emissions of the signals `TSignals` declares, whose arguments are typed under `future.v3ExactHandlerTypes`. */
type DeclaredSignalEmitMap<TSignals> = {
    [K in keyof TSignals & string as DeclaredSignalName<K>]: DeclaredSignalEmission<TSignals[K]>;
};

export { type DeclaredSignalEmitMap, type DeclaredSignalMap };
