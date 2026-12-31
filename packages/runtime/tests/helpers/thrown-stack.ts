const getThrownStack = (action: () => void): string | undefined => {
    try {
        action();
    } catch (error) {
        return Error.isError(error) ? error.stack : undefined;
    }

    return undefined;
};

export { getThrownStack };
