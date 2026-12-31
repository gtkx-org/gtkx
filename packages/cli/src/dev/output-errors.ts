const ignoreError = (): void => undefined;

const ignoreOutputErrors = (): Disposable => {
    const streams = [process.stdout, process.stderr];

    for (const stream of streams) {
        stream.on("error", ignoreError);
    }

    return {
        [Symbol.dispose]: () => {
            for (const stream of streams) {
                stream.off("error", ignoreError);
            }
        },
    };
};

export { ignoreOutputErrors };
