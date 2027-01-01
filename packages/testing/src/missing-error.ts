const missingErrors: WeakSet<Error> = new WeakSet();

const missingError = <T extends Error>(error: T): T => {
    missingErrors.add(error);

    return error;
};

const isMissingError = (reason: unknown): boolean => reason instanceof Error && missingErrors.has(reason);

export { isMissingError, missingError };
