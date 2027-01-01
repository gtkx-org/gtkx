type DescriptorFreePropertySpec<TSpec> = TSpec & { readonly [descriptorFreePropertySpec]: true };
type RemotePropertyMap<TProperties> = { [remoteProperties]: TProperties };

declare const remoteProperties: unique symbol;
const propertyMapOverride: unique symbol = Symbol("gtkx.propertyMapOverride");
const writablePropertyMapOverride: unique symbol = Symbol("gtkx.writablePropertyMapOverride");
const emulatedProperties: unique symbol = Symbol("gtkx.emulatedProperties");
const propertyReadComplete: unique symbol = Symbol("gtkx.propertyReadComplete");
const propertyWriteStart: unique symbol = Symbol("gtkx.propertyWriteStart");
const propertyWriteComplete: unique symbol = Symbol("gtkx.propertyWriteComplete");
const descriptorFreePropertySpec: unique symbol = Symbol("gtkx.descriptorFreePropertySpec");
const declaredPropertyMember: unique symbol = Symbol("gtkx.declaredPropertyMember");

export type { DescriptorFreePropertySpec, RemotePropertyMap };
export {
    declaredPropertyMember,
    descriptorFreePropertySpec,
    emulatedProperties,
    propertyMapOverride,
    propertyReadComplete,
    propertyWriteComplete,
    propertyWriteStart,
    writablePropertyMapOverride,
};
