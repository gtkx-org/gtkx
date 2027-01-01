import type {
    Camelized,
    Dashed,
    DescriptorFreePropertySpec,
    InterfaceInstance,
    ReadableProperties,
    WritableProperties,
} from "@gtkx/runtime/internal";
import { type AnyClass, type Interface, type WrapperClass } from "@gtkx/runtime";
import { getJsObjectType, newParamSpecOverride, wrapHandle } from "@gtkx/runtime/internal";
import { type $ParamSpec, type ParamFlags, ParamSpec as GeneratedParamSpec, paramSpecObject } from "../gobject.js";

/** A parameter specification describing a GObject property. */
interface ParamSpec extends GeneratedParamSpec {}

type SourceInstance<TSource> = [TSource] extends [AnyClass]
    ? TSource extends Interface<never>
        ? InterfaceInstance<TSource>
        : TSource extends AnyClass<infer TInstance>
          ? TInstance
          : never
    : never;

type OverridePropertySpec<TName extends string, TSource> = [TSource] extends [AnyClass]
    ? [SourceInstance<TSource>] extends [never]
        ? ParamSpec
        : Camelized<Dashed<TName>> extends
                | keyof ReadableProperties<SourceInstance<TSource>>
                | keyof WritableProperties<SourceInstance<TSource>>
          ? DescriptorFreePropertySpec<ParamSpec>
          : ParamSpec
    : ParamSpec;

/** The native parameter specification class, including GJS-compatible property overrides. */
const ParamSpec: WrapperClass<typeof $ParamSpec, ParamSpec> & {
    /** Creates a property specification overriding a property declared by a parent class or interface. */
    override: typeof overrideProperty;
} = Object.assign(GeneratedParamSpec, { override: overrideProperty });

/**
 * Creates a `ParamSpec` overriding a property declared by a parent class or interface.
 * This exposes the non-introspectable `g_param_spec_override` operation.
 *
 * Install the result through `registerClass`'s `properties` option to give the subclass its
 * own storage and change notifications. The original type, flags, and default are preserved.
 *
 * @param name Canonical property name.
 * @param source GType, registered wrapper class, or interface declaring the property.
 * @returns An override spec ready to install on a subclass.
 * @throws If `source` is not a GType or registered class/interface, or declares no such property.
 */
function overrideProperty<const TName extends string, const TSource extends bigint | AnyClass>(
    name: TName,
    source: TSource,
): OverridePropertySpec<TName, TSource> {
    return wrapHandle(newParamSpecOverride(name, source), ParamSpec) as OverridePropertySpec<TName, TSource>;
}

/**
 * Creates the specification of a property that holds any JavaScript value, such as the array a chart draws, as
 * `GObject.ParamSpec.jsobject` does in GJS. Declare the property's type on the class, as in
 * `declare values: number[] | null`.
 *
 * The property holds the value itself, not a copy, and is `null` until it is set. Setting it to another value notifies,
 * and changing the value in place does not, so set a new array instead of adding to the one the property holds. The
 * value may refer to the object that holds it without keeping that object in memory.
 *
 * @param name canonical name of the property specified
 * @param nick nick name for the property specified
 * @param blurb description of the property specified
 * @param flags flags for the property specified
 * @returns a newly created parameter specification
 */
function paramSpecJsobject(
    name: string,
    nick: string | null,
    blurb: string | null,
    flags: ParamFlags,
): DescriptorFreePropertySpec<ParamSpec> {
    return paramSpecObject(name, nick, blurb, getJsObjectType(), flags);
}

export { ParamSpec, paramSpecJsobject };
