import type { ArgumentRejection } from "./call.js";
import type { Descriptor } from "./descriptor-types.js";
import type { CallbackDescriptor } from "./descriptors.js";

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
     * When true, the argument is a `GValue` the callee only reads, or an array or hash table of them,
     * so the call also takes any value a `GObject.Value` can hold in its place and stores it in a new
     * `GValue`.
     */
    isValueRead?: boolean;
    /**
     * When true, the argument is a `GObject.Closure` the callee invokes, so the call also takes a
     * function in its place and wraps it in a new closure.
     */
    isClosureInvoked?: boolean;
    /** The signature a function passed for a closure the callee invokes is called with. */
    closureSignature?: CallbackDescriptor;
    /**
     * The parameter's name, which an error for a value the call rejects names. Without it, the
     * error gives the argument's position among the C arguments, counting from 1.
     */
    name?: string;
};

/** A class of error built from a message and options, as `TypeError`, `RangeError` and their subclasses are. */
type RejectionClass = new (message: string, options: ErrorOptions) => TypeError | RangeError;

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
const argLabel = (arg: Pick<Arg, "name"> | undefined, index: number): string =>
    arg?.name === undefined ? String(index + 1) : `"${arg.name}"`;

/**
 * Names what `label` calls, such as a function's symbol or a signal emission, and the parameter in the error for an
 * argument it rejects, and starts the error's stack at the caller of `entry`. The error keeps the class of the one it
 * replaces, such as `ValueMarshalError`, and holds that one as its cause.
 */
const argumentRejection =
    (label: string, args: readonly Pick<Arg, "name">[], entry: (...inputs: never[]) => unknown): ArgumentRejection =>
    (index, error) => {
        if (!(error instanceof TypeError || error instanceof RangeError)) {
            return error;
        }
        const Rejection = error.constructor as RejectionClass;
        const rejection = new Rejection(`${label}: argument ${argLabel(args[index], index)}: ${error.message}`, {
            cause: error,
        });
        Error.captureStackTrace(rejection, entry);

        return rejection;
    };

const isOutputArg = (arg: Arg): boolean => arg.direction !== undefined;
const isInoutArg = (arg: Arg): boolean => arg.direction === "inout";
const isCallerAllocatedArg = (arg: Arg): boolean => arg.isCallerAllocated === true;
const isUnpackedArg = (arg: Arg): boolean => arg.isUnpacked === true;
const isRefArg = (arg: Arg): boolean => arg.direction !== undefined && arg.isCallerAllocated !== true;
const requiresInputArg = (arg: Arg): boolean => !isRefArg(arg) || isInoutArg(arg);

export {
    argumentRejection,
    isMissingArg,
    isOutputArg,
    isInoutArg,
    isCallerAllocatedArg,
    isRefArg,
    isUnpackedArg,
    requiresInputArg,
    type Arg,
};
