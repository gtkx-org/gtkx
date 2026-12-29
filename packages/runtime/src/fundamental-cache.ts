const wrappers = new Map<number, WeakRef<object>>();

const finalizers = new FinalizationRegistry<number>((key) => {
    if (wrappers.get(key)?.deref() === undefined) {
        wrappers.delete(key);
    }
});

function getFundamentalWrapper(key: number): object | undefined {
    return wrappers.get(key)?.deref();
}

function forgetFundamentalWrapper(key: number): void {
    wrappers.delete(key);
}

function setFundamentalWrapper(key: number, wrapper: object): void {
    wrappers.set(key, new WeakRef(wrapper));
    finalizers.register(wrapper, key);
}

export { forgetFundamentalWrapper, getFundamentalWrapper, setFundamentalWrapper };
