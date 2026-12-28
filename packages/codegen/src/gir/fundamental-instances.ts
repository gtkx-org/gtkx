import type { GirClass } from "./class.js";
import type { Library } from "./library.js";
import type { GirNamespace } from "./namespace.js";
import { ancestorChain } from "./ancestry.js";

const declaredRefPair = (cls: GirClass): { refFunc: string; unrefFunc: string } | undefined => {
    const identifier = (name: string): string | undefined =>
        cls.methods.find((method) => method.name === name)?.cIdentifier;

    const refFunc = cls.glibRefFunc ?? identifier("ref");
    const unrefFunc = cls.glibUnrefFunc ?? identifier("unref");

    return refFunc === undefined || unrefFunc === undefined ? undefined : { refFunc, unrefFunc };
};

const isInstancelessFundamental = (library: Library, namespace: GirNamespace, cls: GirClass): boolean => {
    const fundamentals = [...ancestorChain(library, cls, namespace.name)]
        .map(({ klass }) => klass)
        .filter((klass) => klass.fundamental);

    return fundamentals.length > 0 && fundamentals.every((klass) => declaredRefPair(klass) === undefined);
};

const markInstancelessFundamentals = (library: Library, namespace: GirNamespace): void => {
    for (const cls of namespace.classes) {
        cls.isInstanceless = isInstancelessFundamental(library, namespace, cls);
    }
};

export { declaredRefPair, markInstancelessFundamentals };
