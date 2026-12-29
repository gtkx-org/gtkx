import { sourceStringLiteral, toCamelIdentifier } from "@gtkx/utils";
import type { GlCommand, GlParam } from "./model.js";
import type { ParamPlan } from "./plan.js";

type GlPixelTransfer = "pack" | "unpack" | "compressed-unpack";

type GlTrackedCommand = {
    helper: string;
    args: string;
    commits: "none" | "call" | "result";
    throws: string[];
};

type GlCheckPolicy = {
    trackedCommands: Map<string, GlTrackedCommand>;
    pixelTransferParams: Map<string, GlPixelTransfer>;
    nullableDataCommands: Set<string>;
    valueCountGroups: Map<string, string>;
};

type CommandChecks = {
    before: string[];
    after: string[];
    throws: string[];
    helpers: string[];
};

type ParamChecks = {
    statements: string[];
    throws: string[];
};

type BufferLength = {
    expression: string;
    limit: string;
};

type CheckContext = {
    command: GlCommand;
    params: ParamPlan[];
    policy: GlCheckPolicy;
};

const COMPSIZE = /^COMPSIZE\(([^)]*)\)$/;
const PRODUCT = /^(\w+)\*(\d+)$/;
const HELPER_CALL = /\b([a-z]\w*)\(/g;
const IMAGE_DIMENSIONS = ["width", "height", "depth"];
const UNSIZED_PIXELS = ", or when the bindings cannot size its format and type";
const COMPRESSED_BLOCK_STORE = ", or while the `UNPACK_COMPRESSED_BLOCK_*` state is not 0";
const NO_CHECKS: ParamChecks = { statements: [], throws: [] };

const TRANSFER_BINDINGS: Record<GlPixelTransfer, string> = {
    pack: "PIXEL_PACK_BUFFER",
    unpack: "PIXEL_UNPACK_BUFFER",
    "compressed-unpack": "PIXEL_UNPACK_BUFFER",
};

const ARRAY_KINDS: Set<ParamPlan["kind"]> = new Set(["array-in", "byte-offset-array", "string-array-in"]);

const paramKey = (command: GlCommand, param: GlParam): string => `${command.name}:${param.name}`;

const compsizeArgs = (len: string): string[] | undefined => {
    const match = COMPSIZE.exec(len);

    if (match === null) {
        return undefined;
    }

    const [, list = ""] = match;

    return list.length === 0 ? [] : list.split(",").map((arg) => arg.trim());
};

const paramNamed = (command: GlCommand, name: string): GlParam | undefined =>
    command.params.find((param) => param.name === name);

const plainLength = (command: GlCommand, len: string): string | undefined => {
    if (/^\d+$/.test(len)) {
        return len;
    }

    const product = PRODUCT.exec(len);

    if (product !== null) {
        const [, name = "", factor = ""] = product;

        return paramNamed(command, name) === undefined ? undefined : `${toCamelIdentifier(name)} * ${factor}`;
    }

    return paramNamed(command, len) === undefined ? undefined : toCamelIdentifier(len);
};

const imageExpression = (view: string, args: string[], transfer: GlPixelTransfer | undefined): string | undefined => {
    const [format, type, ...dimensions] = args;

    if (format !== "format" || type !== "type" || dimensions.some((name, index) => name !== IMAGE_DIMENSIONS[index])) {
        return undefined;
    }

    if (dimensions.length === 0) {
        return "pixelBytes(format, type)";
    }

    if (transfer === "unpack") {
        const [width, height = "1", depth = "1"] = dimensions;
        const size = `{ width: ${width}, height: ${height}, depth: ${depth} }`;

        return `unpackedImageBytes(${view}, ${String(dimensions.length)}, format, type, ${size})`;
    }

    return transfer === "pack" && dimensions.length === 2
        ? `packedImageBytes(${view}, format, type, width, height)`
        : undefined;
};

const imageLength = (view: string, args: string[], transfer: GlPixelTransfer | undefined): BufferLength | undefined => {
    const expression = imageExpression(view, args, transfer);

    return expression === undefined ? undefined : { expression, limit: UNSIZED_PIXELS };
};

const transferLength = (view: string, length: string, transfer: GlPixelTransfer | undefined): BufferLength => {
    switch (transfer) {
        case "pack": {
            return { expression: `packedBytes(${view}, ${length})`, limit: "" };
        }
        case "compressed-unpack": {
            return { expression: `compressedBytes(${view}, ${length})`, limit: COMPRESSED_BLOCK_STORE };
        }
        case "unpack":
        case undefined: {
            return { expression: length, limit: "" };
        }
    }
};

const bufferLength = (
    context: CheckContext,
    param: GlParam,
    transfer: GlPixelTransfer | undefined,
): BufferLength | undefined => {
    const view = toCamelIdentifier(param.name);
    const len = param.len;

    if (len === undefined) {
        return undefined;
    }

    const args = compsizeArgs(len);

    if (args !== undefined) {
        return imageLength(view, args, transfer);
    }

    const length = plainLength(context.command, len);

    return length === undefined ? undefined : transferLength(view, length, transfer);
};

const bufferChecks = (context: CheckContext, param: GlParam): ParamChecks | undefined => {
    const transfer = context.policy.pixelTransferParams.get(paramKey(context.command, param));
    const length = bufferLength(context, param, transfer);

    if (length === undefined) {
        return undefined;
    }

    const name = toCamelIdentifier(param.name);
    const call = `requireBytes(${sourceStringLiteral(name)}, ${name}, ${length.expression});`;
    const isNullable = context.policy.nullableDataCommands.has(context.command.name);
    const statement = isNullable ? `if (${name} !== null) {\n    ${call}\n}` : call;

    return {
        statements: [statement],
        throws: [
            `When \`${name}\` is shorter than the data the call transfers${length.limit}.`,
            ...(transfer === undefined
                ? []
                : [
                      `When \`${name}\` is a typed array while a buffer is bound to \`${TRANSFER_BINDINGS[transfer]}\`.`,
                      `When \`${name}\` is an offset and it is negative or not a safe integer, no buffer is bound to \`${TRANSFER_BINDINGS[transfer]}\`, or the transfer runs past the end of that buffer.`,
                  ]),
        ],
    };
};

const groupLength = (context: CheckContext, args: string[]): string | undefined => {
    const [name] = args;
    const subject = name === undefined || args.length !== 1 ? undefined : paramNamed(context.command, name);
    const helper = subject?.group === undefined ? undefined : context.policy.valueCountGroups.get(subject.group);

    return helper === undefined || name === undefined ? undefined : `${helper}(${toCamelIdentifier(name)})`;
};

const elementLength = (context: CheckContext, len: string): string | undefined => {
    const args = compsizeArgs(len);

    return args === undefined ? plainLength(context.command, len) : groupLength(context, args);
};

const elementChecks = (context: CheckContext, param: GlParam): ParamChecks | undefined => {
    const len = param.len;
    const length = len === undefined ? undefined : elementLength(context, len);

    if (len === undefined || length === undefined) {
        return undefined;
    }

    const name = toCamelIdentifier(param.name);
    const bound = compsizeArgs(len) === undefined ? `\`${len}\`` : "the values the call reads";

    return {
        statements: [`requireElements(${sourceStringLiteral(name)}, ${name}, ${length});`],
        throws: [`When \`${name}\` has fewer elements than ${bound}.`],
    };
};

const isStringLengths = (plan: ParamPlan | undefined): boolean => plan?.kind === "array-in" && plan.isNullable;

const stringLengthsParam = (context: CheckContext, param: GlParam): GlParam | undefined =>
    context.command.params.find((other, index) => isStringLengths(context.params[index]) && other.len === param.len);

const stringArrayChecks = (context: CheckContext, param: GlParam): ParamChecks | undefined => {
    const elements = elementChecks(context, param);
    const lengths = stringLengthsParam(context, param);
    const count = param.len === undefined ? undefined : plainLength(context.command, param.len);

    if (elements === undefined || lengths === undefined || count === undefined) {
        return elements;
    }

    const name = toCamelIdentifier(param.name);

    return {
        statements: [
            ...elements.statements,
            `requireStringLengths(${sourceStringLiteral(name)}, ${name}, ${toCamelIdentifier(lengths.name)}, ${count});`,
        ],
        throws: [...elements.throws, `When a length in \`${toCamelIdentifier(lengths.name)}\` exceeds its string.`],
    };
};

const stringChecks = (context: CheckContext, param: GlParam): ParamChecks | undefined => {
    const args = param.len === undefined ? undefined : compsizeArgs(param.len);
    const [subject, lengthName] = args ?? [];

    if (args === undefined || args.length < 2) {
        return NO_CHECKS;
    }

    if (subject !== param.name || lengthName === undefined || paramNamed(context.command, lengthName) === undefined) {
        return undefined;
    }

    const name = toCamelIdentifier(param.name);
    const length = toCamelIdentifier(lengthName);

    return {
        statements: [`requireStringBytes(${sourceStringLiteral(name)}, ${name}, ${length});`],
        throws: [`When \`${length}\` exceeds the UTF-8 bytes of \`${name}\`.`],
    };
};

const paramChecks = (context: CheckContext, index: number): ParamChecks | undefined => {
    const param = context.command.params[index];
    const plan = context.params[index];

    if (param === undefined || plan === undefined) {
        throw new Error(`Parameter index ${String(index)} out of range on ${context.command.name}`);
    }

    switch (plan.kind) {
        case "buffer": {
            return bufferChecks(context, param);
        }
        case "array-in": {
            return plan.isNullable ? NO_CHECKS : elementChecks(context, param);
        }
        case "byte-offset-array": {
            return elementChecks(context, param);
        }
        case "string-array-in": {
            return stringArrayChecks(context, param);
        }
        case "string-in": {
            return stringChecks(context, param);
        }
        case "scalar":
        case "byte-offset":
        case "boolean":
        case "sync":
        case "ref-out":
        case "ref-array-out":
        case "ref-fixed-out":
        case "string-out": {
            return NO_CHECKS;
        }
    }
};

const trackedChecks = (tracked: GlTrackedCommand | undefined): Omit<CommandChecks, "helpers"> => {
    if (tracked === undefined) {
        return { before: [], after: [], throws: [] };
    }

    const call = `${tracked.helper}(${tracked.args})`;

    if (tracked.commits === "none") {
        return { before: [`${call};`], after: [], throws: tracked.throws };
    }

    return {
        before: [`const __commit = ${call};`],
        after: [tracked.commits === "result" ? "__commit(__returned);" : "__commit();"],
        throws: tracked.throws,
    };
};

const ownedElements = (command: GlCommand, params: ParamPlan[]): string[] =>
    params.flatMap((plan, index) => {
        const param = command.params[index];

        if (param === undefined || !ARRAY_KINDS.has(plan.kind)) {
            return [];
        }

        const name = toCamelIdentifier(param.name);
        const statement = `${name} = ownElements(${name});`;

        return plan.kind === "array-in" && plan.isNullable
            ? [`if (${name} !== null) {\n    ${statement}\n}`]
            : [statement];
    });

const helpersIn = (statements: string[]): string[] => [
    ...new Set(statements.flatMap((statement) => [...statement.matchAll(HELPER_CALL)].map(([, name = ""]) => name))),
];

const planChecks = (command: GlCommand, params: ParamPlan[], policy: GlCheckPolicy): CommandChecks | undefined => {
    const context: CheckContext = { command, params, policy };
    const planned: ParamChecks[] = [];

    for (let index = 0; index < command.params.length; index++) {
        const checks = paramChecks(context, index);

        if (checks === undefined) {
            return undefined;
        }

        planned.push(checks);
    }

    const tracked = trackedChecks(policy.trackedCommands.get(command.name));

    const before = [
        ...ownedElements(command, params),
        ...planned.flatMap((checks) => checks.statements),
        ...tracked.before,
    ];

    return {
        before,
        after: tracked.after,
        throws: [...planned.flatMap((checks) => checks.throws), ...tracked.throws],
        helpers: helpersIn([...before, ...tracked.after]),
    };
};

export {
    planChecks,
    TRANSFER_BINDINGS,
    type CommandChecks,
    type GlCheckPolicy,
    type GlPixelTransfer,
    type GlTrackedCommand,
};
