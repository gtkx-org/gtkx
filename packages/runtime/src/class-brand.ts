type InterfaceImplSlot<TImpl, TInstance> = { [interfaceImpl]?: (impl: Partial<TImpl> & object) => TInstance };

const classStruct: unique symbol = Symbol("gtkx.classStruct");
declare const interfaceImpl: unique symbol;

export { classStruct, type interfaceImpl, type InterfaceImplSlot };
