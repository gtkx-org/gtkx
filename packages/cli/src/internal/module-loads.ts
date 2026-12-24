type ModuleExports = Record<string, unknown>;

type ModuleLoader = {
    load: (url: string) => Promise<ModuleExports>;
};

const loadChains: WeakMap<ModuleLoader, Promise<void>> = new WeakMap();

const settled = async (load: Promise<unknown>): Promise<void> => {
    try {
        await load;
    } catch {
        return;
    }
};

const withExclusiveLoad = <T>(loader: ModuleLoader, run: () => Promise<T>): Promise<T> => {
    const pending = loadChains.get(loader) ?? Promise.resolve();

    const result = (async (): Promise<T> => {
        await pending;

        return run();
    })();

    loadChains.set(loader, settled(result));

    return result;
};

const loadModuleExclusively = (loader: ModuleLoader, url: string): Promise<ModuleExports> =>
    withExclusiveLoad(loader, () => loader.load(url));

export { loadModuleExclusively, type ModuleExports, type ModuleLoader, withExclusiveLoad };
