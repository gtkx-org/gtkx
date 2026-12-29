const globals: typeof globalThis & { reportError?: (error: unknown) => void } = globalThis;

globals.reportError ??= (error) => {
    queueMicrotask(() => {
        throw error;
    });
};
