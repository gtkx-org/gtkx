type WrapperCache<Key> = {
    get: (key: Key) => object | undefined;
    forget: (key: Key) => void;
    set: (key: Key, wrapper: object) => void;
};

const createWrapperCache = <Key>(): WrapperCache<Key> => {
    const wrappers = new Map<Key, WeakRef<object>>();

    const finalizers = new FinalizationRegistry<Key>((key) => {
        if (wrappers.get(key)?.deref() === undefined) {
            wrappers.delete(key);
        }
    });

    return {
        get: (key) => wrappers.get(key)?.deref(),
        forget: (key) => {
            wrappers.delete(key);
        },
        set: (key, wrapper) => {
            wrappers.set(key, new WeakRef(wrapper));
            finalizers.register(wrapper, key);
        },
    };
};

export { createWrapperCache };
