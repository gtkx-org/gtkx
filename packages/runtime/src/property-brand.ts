const propertyMapOverride: unique symbol = Symbol("gtkx.propertyMapOverride");
const writablePropertyMapOverride: unique symbol = Symbol("gtkx.writablePropertyMapOverride");
const propertyWriteComplete: unique symbol = Symbol("gtkx.propertyWriteComplete");
const descriptorFreePropertySpec: unique symbol = Symbol("gtkx.descriptorFreePropertySpec");
const declaredPropertyMember: unique symbol = Symbol("gtkx.declaredPropertyMember");

type DescriptorFreePropertySpec<TSpec> = TSpec & { readonly [descriptorFreePropertySpec]: true };

export type { DescriptorFreePropertySpec };
export {
    declaredPropertyMember,
    descriptorFreePropertySpec,
    propertyMapOverride,
    propertyWriteComplete,
    writablePropertyMapOverride,
};
