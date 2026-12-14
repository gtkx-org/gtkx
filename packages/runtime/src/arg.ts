import type { Descriptor } from "./descriptor-types.js";

/** How one argument of a native call or signal emission is marshalled and which way it flows. */
type Arg = {
    /** Descriptor the value is marshalled with, wrapped in a pointer to it for an output argument. */
    type: Descriptor;
    /** Direction of an output argument, omitted for a plain input argument. */
    direction?: "out" | "inout";
    /** When true, the caller supplies the storage the callee writes into, rather than a pointer to fill. */
    isCallerAllocated?: boolean;
    /** When true, the argument is consumed internally and left out of the packed result. */
    isConsumed?: boolean;
    /** When true, the argument is a `GValue` the callee fills in, packed into the result as what it holds. */
    isUnpacked?: boolean;
    /**
     * When true, the call releases what the record holds, such as a mapping, so the record ends once
     * the call returns: every later use of it, and of every record a call filled or returned that
     * points into it, throws.
     */
    isReleased?: boolean;
    /**
     * When true, the argument is a record the callee fills only when it returns true, so the record
     * ends when the call returns false: every later use of it throws.
     */
    isReleasedOnFailure?: boolean;
    /**
     * When true, the caller must provide the argument: `undefined` is rejected instead of reaching
     * C as `NULL`, and so is `null` for a type that reaches C as a pointer.
     */
    isRequired?: boolean;
    /**
     * The parameter's name, which an error for a value the call rejects names. Without it, the
     * error gives the argument's position among the C arguments, counting from 1.
     */
    name?: string;
};

const KINDS_PASSED_AS_POINTER: ReadonlySet<Descriptor["kind"]> = new Set<Descriptor["kind"]>([
    "array",
    "boxed",
    "matchInfo",
    "buffer",
    "indirect",
    "pointerValue",
    "callback",
    "fundamental",
    "hashtable",
    "object",
    "string",
    "struct",
]);

/**
 * Whether `value` leaves out an argument the caller must provide: `undefined`, or `null` for a type
 * that reaches C as a pointer.
 */
const isMissingArg = (arg: Arg, value: unknown): boolean =>
    arg.isRequired === true && (value === undefined || (value === null && KINDS_PASSED_AS_POINTER.has(arg.type.kind)));

/** Names the argument at `index` in an error: by its parameter name, or else by its position counting from 1. */
const argLabel = (arg: Arg | undefined, index: number): string =>
    arg?.name === undefined ? String(index + 1) : `"${arg.name}"`;

const isOutputArg = (arg: Arg): boolean => arg.direction !== undefined;
const isInoutArg = (arg: Arg): boolean => arg.direction === "inout";
const isCallerAllocatedArg = (arg: Arg): boolean => arg.isCallerAllocated === true;
const isUnpackedArg = (arg: Arg): boolean => arg.isUnpacked === true;
const isRefArg = (arg: Arg): boolean => arg.direction !== undefined && arg.isCallerAllocated !== true;
const requiresInputArg = (arg: Arg): boolean => !isRefArg(arg) || isInoutArg(arg);

export {
    argLabel,
    isMissingArg,
    isOutputArg,
    isInoutArg,
    isCallerAllocatedArg,
    isRefArg,
    isUnpackedArg,
    requiresInputArg,
    type Arg,
};
