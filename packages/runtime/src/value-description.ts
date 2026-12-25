function instanceClassName(instance: object): string {
    return (instance as { constructor?: { name?: string } }).constructor?.name ?? "object";
}

/** Names the kind of a value: its class for an object, and its JavaScript type otherwise. */
function describeValueKind(value: unknown): string {
    if (value === null) {
        return "null";
    }

    if (typeof value !== "object") {
        return typeof value;
    }

    return instanceClassName(value);
}

/** Describes a value for the error that refuses it: the value itself, or its class for an object. */
function describeValue(value: unknown): string {
    if (typeof value === "string") {
        return JSON.stringify(value);
    }

    if (typeof value === "bigint") {
        return `${value}n`;
    }

    if (typeof value === "function") {
        return "a function";
    }

    if (typeof value === "object" && value !== null) {
        return instanceClassName(value);
    }

    return String(value);
}

export { describeValue, describeValueKind, instanceClassName };
