declare const undeclaredName: unique symbol;

/**
 * A property or signal name that no generated type declares, made with {@link undeclared}. The typed property and
 * signal functions accept it beside the names a type declares.
 */
type UndeclaredName = string & { readonly [undeclaredName]: true };

const undeclared = (name: string): UndeclaredName => name as UndeclaredName;

export { undeclared, type UndeclaredName };
