const globals: typeof globalThis & { reportError?: (error: unknown) => void } = globalThis;

// React reports an error of `startTransition` to the global `reportError`, which it looks up once, when it loads. Node.js
// has none, and React then emits an `uncaughtException` event of its own, which is lost when nothing listens for it.
// `gtkx dev` and the entry of a built app load this package before React.
globals.reportError ??= (error) => {
    queueMicrotask(() => {
        throw error;
    });
};
