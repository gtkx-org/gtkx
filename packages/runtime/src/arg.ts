import type { ArgumentRejection } from "./call.js";
import type { Descriptor } from "./descriptor-types.js";
import type { CallbackDescriptor } from "./descriptors.js";

type Arg = {
    type: Descriptor;
    direction?: "out" | "inout";
    isCallerAllocated?: boolean;
    isConsumed?: boolean;
    isUnpacked?: boolean;
    isReleased?: boolean;
    isReleasedOnFailure?: boolean;
    isRequired?: boolean;
    isHidden?: boolean;
    isValueRead?: boolean;
    isClosureInvoked?: boolean;
    closureSignature?: CallbackDescriptor;
    name?: string;
};

type RejectionClass = new (message: string, options: ErrorOptions) => TypeError | RangeError;

const isMissingArg = (arg: Arg, value: unknown): boolean => arg.isRequired === true && value == null;

const argLabel = (arg: Pick<Arg, "name"> | undefined, index: number): string =>
    arg?.name === undefined ? String(index + 1) : `"${arg.name}"`;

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
const requiresInputArg = (arg: Arg): boolean => arg.isHidden !== true && (!isRefArg(arg) || isInoutArg(arg));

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
