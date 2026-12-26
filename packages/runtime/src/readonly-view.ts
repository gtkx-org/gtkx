/**
 * Names the fields of a generated record class that embed another record by value, sharing the record's memory, for
 * {@link ReadonlyView} to follow. No instance has the property at run time.
 */
const embeddedRecords: unique symbol = Symbol("gtkx.embeddedRecords");

type ReadonlyMember<T> = T extends (infer Element)[] ? ReadonlyView<Element>[] : ReadonlyView<T>;

/**
 * A record GTKX reads in place, in memory its library owns. None of its fields can be assigned, nor can those of the
 * records it embeds by value, which share that memory; assigning one throws. To change such a record, change a copy,
 * such as the one a boxed record's `copy()` returns.
 */
type ReadonlyView<T> = T extends { readonly [embeddedRecords]?: infer Embedded extends keyof T }
    ? Readonly<Omit<T, Embedded>> & { readonly [Field in Embedded]: ReadonlyMember<T[Field]> }
    : Readonly<T>;

export { embeddedRecords, type ReadonlyView };
