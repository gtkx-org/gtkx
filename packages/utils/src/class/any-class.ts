import type { AbstractConstructor } from "type-fest";

type AnyClass<T extends object = object> = AbstractConstructor<T, never[]> & {
    prototype: T;
};

export { type AnyClass };
