const propertyMapOverride: unique symbol = Symbol("gtkx.propertyMapOverride");
const writablePropertyMapOverride: unique symbol = Symbol("gtkx.writablePropertyMapOverride");
const propertyReadComplete: unique symbol = Symbol("gtkx.propertyReadComplete");
const propertyWriteStart: unique symbol = Symbol("gtkx.propertyWriteStart");
const propertyWriteComplete: unique symbol = Symbol("gtkx.propertyWriteComplete");
const descriptorFreePropertySpec: unique symbol = Symbol("gtkx.descriptorFreePropertySpec");
const declaredPropertyMember: unique symbol = Symbol("gtkx.declaredPropertyMember");

type DescriptorFreePropertySpec<TSpec> = TSpec & { readonly [descriptorFreePropertySpec]: true };

export type { DescriptorFreePropertySpec };
export {
    declaredPropertyMember,
    descriptorFreePropertySpec,
    propertyMapOverride,
    propertyReadComplete,
    propertyWriteComplete,
    propertyWriteStart,
    writablePropertyMapOverride,
};
