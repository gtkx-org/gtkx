import type { Descriptor } from "@gtkx/runtime/internal";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import type { ListDescriptorName, Ownership } from "../../../codegen/src/analysis/descriptor.js";
import * as builders from "../../../codegen/src/analysis/descriptor.js";
import { privateName } from "../../../codegen/src/writer/emit.js";
import { boxedKinds, fundamentalKinds, kindFor, transferFor } from "../../../native/tools/asan-shapes.js";
import { opaquePointerT } from "../../../runtime/src/descriptors.js";
import { toAbi } from "../../../runtime/src/scalar-plan.js";
import { t } from "../../../runtime/src/t.js";

type Direction = "to C" | "to JavaScript";

const shapePositions: Record<string, Direction[]> = {
    "call.in": ["to C"],
    "call.inout": ["to C", "to JavaScript"],
    "call.out": ["to JavaScript"],
    "call.out-caller-allocated": ["to JavaScript"],
    "call.return": ["to JavaScript"],
    ...Object.fromEntries(
        ["callback", "vfunc", "signal"].flatMap((family) => [
            [`${family}.${family === "signal" ? "arg" : "in"}`, ["to JavaScript"]],
            [`${family}.inout`, ["to C", "to JavaScript"]],
            [`${family}.out`, ["to C"]],
            [`${family}.out-caller-allocated`, ["to C"]],
            [`${family}.return`, ["to C"]],
        ]),
    ),
    "field.read": ["to JavaScript"],
    "field.write": ["to C"],
    "gvalue.set": ["to C"],
};

const shapeExclusions: { reason: string; cells: string[] }[] = [
    {
        reason: "A match info points into its subject string, which JavaScript owns, so the native layer refuses to give C one in full in any position (validate_flow in packages/native/src/ffi/codec/admission.rs). Binding such a function throws.",
        cells: ["call.in matchinfo full"],
    },
];

const releaseExclusions: { reason: string; cells: string[] }[] = [
    {
        reason: "Only calls that fail have this output, and the output of such a call is not read.",
        cells: ["call.out variant none"],
    },
];

const listNames: { [Name in ListDescriptorName]: Name } = {
    list: "list",
    slist: "slist",
    ptrArray: "ptrArray",
    gArray: "gArray",
};

const layout = { isBytes: false };

const needsReleaseCheck = (cell: string): boolean =>
    cell
        .split(/[ <>,]/)
        .slice(1, -1)
        .some((kind) => kind === "object" || kind === "fundamental" || Object.values(fundamentalKinds).includes(kind));

const getOwnerships = (): Ownership[] => {
    const file = join(import.meta.dirname, "../../../native/index.d.ts");
    const declarations = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest);

    const ownerships = declarations.statements.flatMap((statement) =>
        ts.isTypeAliasDeclaration(statement) &&
        statement.name.text === "Ownership" &&
        ts.isUnionTypeNode(statement.type)
            ? statement.type.types.flatMap((member) =>
                  ts.isLiteralTypeNode(member) && ts.isStringLiteral(member.literal) ? [member.literal.text] : [],
              )
            : [],
    );

    if (ownerships.length === 0) {
        throw new Error(`${file} declares no Ownership union`);
    }

    return ownerships as Ownership[];
};

const withoutElements = (shape: string): string =>
    shape
        .split(" ")
        .map((part) => part.split("<", 1).join(""))
        .join(" ");

const isDescriptor = (value: unknown): value is Descriptor => typeof value === "object" && value !== null;

const getShapeVocabulary = (): Set<string> => {
    const ownerships = getOwnerships();

    const elements = (container: (element: string) => string) =>
        ownerships.map((ownership) => container(builders.tString(ownership)));

    const samples: Record<Exclude<keyof typeof builders, "tBind" | "tFn">, (ownership: Ownership) => string[]> = {
        tVoid: () => [builders.tVoid],
        tBoolean: () => [builders.tBoolean],
        tUint8: () => [builders.tUint8],
        tUint64: () => [builders.tUint64],
        tSizeOrAll: () => [builders.tSizeOrAll],
        tHeadRoom: () => [builders.tHeadRoom],
        tGtype: () => [builders.tGtype],
        tBuffer: () => [builders.tBuffer],
        tTransferredBuffer: () => [builders.tTransferredBuffer],
        tOpaquePointer: (ownership) => [builders.tOpaquePointer("Sample", ownership)],
        tScalar: () => [builders.tScalar("int32")],
        tString: (ownership) => [builders.tString(ownership)],
        tObject: (ownership) => [builders.tObject(ownership)],
        tMatchInfo: (ownership) => [builders.tMatchInfo(ownership)],
        tBoxed: (ownership) =>
            [...Object.keys(boxedKinds), "SampleRecord"].flatMap((name) =>
                [false, true].map((isRefCounted) =>
                    builders.tBoxed(name, {
                        ownership,
                        getTypeFnName: "g_type",
                        isCallerAllocated: false,
                        isRefCounted,
                    }),
                ),
            ),
        tStruct: (ownership) => [builders.tStruct(ownership, {})],
        tFundamental: (ownership) =>
            [...Object.keys(fundamentalKinds), "sample_unref"].map((unref) =>
                builders.tFundamental("lib", "ref", unref, { ownership }),
            ),
        tRef: (ownership) => [false, true].map((isInout) => builders.tRef(builders.tString(ownership), isInout)),
        tPointerValue: () => [builders.tPointerValue(builders.tUint64)],
        tHashTable: (ownership) =>
            elements((element) => builders.tHashTable(builders.tString(ownership), element, ownership)),
        tEnum: () => [builders.tEnum("lib", "g_type", true)],
        tFlags: () => [builders.tFlags("lib", "g_type", false)],
        tByteArray: (ownership) => [builders.tByteArray(ownership)],
        tList: (ownership) =>
            Object.values(listNames).flatMap((name) =>
                elements((element) => builders.tList(name, element, ownership, layout)),
            ),
        tArray: (ownership) => elements((element) => builders.tArray(element, ownership, layout)),
        tSizedArray: (ownership) => elements((element) => builders.tSizedArray(element, 1, ownership, layout)),
        tFixedArray: (ownership) => elements((element) => builders.tFixedArray(element, 2, ownership, layout)),
        tCallback: () => [builders.tCallback({ argTypes: [], returns: builders.tVoid, options: [] })],
    };

    const unsampled = Object.keys(builders).filter((name) => !(name in samples) && name !== "tBind" && name !== "tFn");

    if (unsampled.length > 0) {
        throw new Error(`Sample the new descriptor builders: ${unsampled.join(", ")}`);
    }

    return new Set(
        Object.values(samples)
            .flatMap((sample) => ownerships.flatMap(sample))
            .flatMap((source) => {
                const descriptor: unknown = runInNewContext(source, {
                    [privateName("t")]: t,
                    [privateName("opaquePointerT")]: opaquePointerT,
                });

                if (!isDescriptor(descriptor)) {
                    throw new Error(`${source} is not a descriptor`);
                }

                const abi = toAbi(descriptor);

                return abi.kind === "void" ? [] : [withoutElements(`${kindFor(abi)} ${transferFor(abi)}`)];
            }),
    );
};

export { getShapeVocabulary, needsReleaseCheck, releaseExclusions, shapeExclusions, shapePositions, withoutElements };
