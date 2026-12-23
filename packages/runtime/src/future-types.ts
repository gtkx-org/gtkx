/**
 * The `future` flags that types of GTKX's packages follow. Bindings generated with one of them on add it here, so the
 * types of every package match the project's config.
 */
interface FutureTypes extends Record<never, never> {}

/** An array that a prop takes: `readonly` under `future.v3WiderPropTypes`, and mutable without it. */
type ArrayProp<T> = "v3WiderPropTypes" extends keyof FutureTypes ? readonly T[] : T[];

export { type ArrayProp, type FutureTypes };
