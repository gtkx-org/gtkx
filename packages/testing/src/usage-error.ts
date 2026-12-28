const usageErrors: WeakSet<Error> = new WeakSet();

const usageError = <T extends Error>(error: T): T => {
    usageErrors.add(error);

    return error;
};

const isUsageError = (reason: unknown): boolean => reason instanceof Error && usageErrors.has(reason);

export { isUsageError, usageError };
