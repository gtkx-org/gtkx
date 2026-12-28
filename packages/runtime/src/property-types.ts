import type { declaredPropertyMember, propertyMapOverride, writablePropertyMapOverride } from "./property-brand.js";

/** Converts underscores in a property name to canonical dashes. */
type Dashed<TName extends string> = TName extends `${infer THead}_${infer TTail}` ? Dashed<`${THead}-${TTail}`> : TName;

/** Converts a property's JavaScript spelling, which starts in lower case, to the name `registerClass` expects of it. */
type Canonical<TName extends string, TResult extends string = ""> = TName extends `${infer THead}${infer TTail}`
    ? Canonical<TTail, `${TResult}${THead extends Lowercase<THead> ? THead : `-${Lowercase<THead>}`}`>
    : Dashed<TResult>;

/** Converts a dashed property name to its JavaScript spelling. */
type Camelized<TName extends string> = TName extends `${infer THead}-${infer TTail}`
    ? `${THead}${Capitalize<Camelized<TTail>>}`
    : TName;

type AvailableProperties<TMap> = {
    [K in keyof TMap as [TMap[K]] extends [never] ? never : K]: TMap[K];
};

type ReadableProperties<TInstance> = TInstance extends { [propertyMapOverride]?: infer TResolver }
    ? TResolver extends () => infer TMap
        ? AvailableProperties<NonNullable<TMap>>
        : TInstance extends { __properties__?: infer TMap }
          ? AvailableProperties<NonNullable<TMap>>
          : object
    : TInstance extends { __properties__?: infer TMap }
      ? AvailableProperties<NonNullable<TMap>>
      : object;

type WritableProperties<TInstance> = TInstance extends { [writablePropertyMapOverride]?: infer TResolver }
    ? TResolver extends () => infer TMap
        ? AvailableProperties<NonNullable<TMap>>
        : TInstance extends { __writableProperties__?: infer TMap }
          ? AvailableProperties<NonNullable<TMap>>
          : object
    : TInstance extends { __writableProperties__?: infer TMap }
      ? AvailableProperties<NonNullable<TMap>>
      : object;

type RegisteredPropertyName<TInstance> = keyof NonNullable<
    (TInstance & { [declaredPropertyMember]?: unknown })[typeof declaredPropertyMember]
>;

type PropertyValue<TMap, TName extends string> =
    Camelized<Dashed<TName>> extends keyof TMap ? TMap[Camelized<Dashed<TName>>] : unknown;

type ReadablePropertyValue<TInstance, TName extends string> = PropertyValue<ReadableProperties<TInstance>, TName>;

type WritablePropertyValue<TInstance, TName extends string> = PropertyValue<WritableProperties<TInstance>, TName>;

type BindingTransform<TBinding, TFrom, TTo> = (binding: TBinding, value: TFrom) => [boolean, TTo] | [false, unknown];

export {
    type BindingTransform,
    type Camelized,
    type Canonical,
    type Dashed,
    type ReadableProperties,
    type ReadablePropertyValue,
    type RegisteredPropertyName,
    type WritableProperties,
    type WritablePropertyValue,
};
