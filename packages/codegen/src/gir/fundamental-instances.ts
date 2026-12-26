import type { GirClass } from "./class.js";
import type { Library } from "./library.js";
import type { GirNamespace } from "./namespace.js";
import { ancestorChain } from "./ancestry.js";

/**
 * The functions that take and release a reference to an instance of a fundamental class: `glib:ref-func` and
 * `glib:unref-func`, or the methods named `ref` and `unref` where GIR leaves those attributes out.
 */
const declaredRefPair = (cls: GirClass): { refFunc: string; unrefFunc: string } | undefined => {
    const identifier = (name: string): string | undefined =>
        cls.methods.find((method) => method.name === name)?.cIdentifier;

    const refFunc = cls.glibRefFunc ?? identifier("ref");
    const unrefFunc = cls.glibUnrefFunc ?? identifier("unref");

    return refFunc === undefined || unrefFunc === undefined ? undefined : { refFunc, unrefFunc };
};

/**
 * Whether a class belongs to a fundamental type without instances: its ancestry has a class GIR marks
 * `glib:fundamental`, but none of those declares how to reference and release an instance. A value of such a type
 * is held in a `GValue` or is an integer, so nothing passed for it points to an instance.
 */
const isInstancelessFundamental = (library: Library, namespace: GirNamespace, cls: GirClass): boolean => {
    const fundamentals = [...ancestorChain(library, cls, namespace.name)]
        .map(({ klass }) => klass)
        .filter((klass) => klass.fundamental);

    return fundamentals.length > 0 && fundamentals.every((klass) => declaredRefPair(klass) === undefined);
};

/** Marks each class of a fundamental type without instances, which the bindings keep only as a holder of its GType. */
const markInstancelessFundamentals = (library: Library, namespace: GirNamespace): void => {
    for (const cls of namespace.classes) {
        cls.isInstanceless = isInstancelessFundamental(library, namespace, cls);
    }
};

export { declaredRefPair, markInstancelessFundamentals };
