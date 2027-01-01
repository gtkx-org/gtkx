import { sortStrings, sortStringsBy, sourceStringLiteral } from "@gtkx/utils";
import type { GlDocContext } from "./doc-context.js";
import type { GlEnum, GlType } from "./model.js";
import type { GlSymbolProvenance } from "./select.js";
import { ModuleBuilder } from "../writer/module.js";
import { asSentence, backtick, backtickList, provenanceLines } from "./notes.js";
import { GL_SCALARS } from "./plan.js";
import { GL_LIBRARY, type RenderedCommand } from "./render.js";

type EnumRow = {
    token: GlEnum;
    exportName: string;
    deprecatedName: string | undefined;
    literal: string;
    provenance: GlSymbolProvenance;
};

const LIB_CONSTANT =
    "/** The shared library the generated OpenGL bindings are loaded from. */\n" +
    `export const LIB = ${sourceStringLiteral(GL_LIBRARY)};`;

const CHECKS_MODULE = "../checks.js";
const SYNC_SUMMARY = "An opaque `GLsync` fence handle";
const TS_PRIMITIVES: Set<string> = new Set(["boolean", "string", "void", "number"]);

const attributionLine = (line: string): string => (line.length === 0 ? " *" : ` * ${line}`);

const attributionLines = (registryComment: string | undefined): string[] =>
    registryComment === undefined ? [] : [" *", ...registryComment.split("\n").map(attributionLine)];

const generatedHeader = (docs: GlDocContext): string =>
    [
        "/**",
        " * GENERATED FILE: do not edit.",
        " *",
        " * Derived from the Khronos OpenGL registry (gl.xml).",
        ...attributionLines(docs.registryComment),
        " */",
    ].join("\n");

const groupsLine = (groups: string[]): string[] => (groups.length === 0 ? [] : [` * Groups: ${backtickList(groups)}.`]);

const rangePhrase = (vendor: string | undefined): string =>
    vendor === undefined ? "Registry enumerant block" : `Allocated from the ${backtick(vendor)} enumerant range`;

const rangeLine = ({ vendor, blockComment }: GlEnum): string[] => {
    if (vendor === undefined && blockComment === undefined) {
        return [];
    }

    const phrase = rangePhrase(vendor);
    const text = blockComment === undefined ? phrase : `${phrase}: ${blockComment}`;

    return [` * ${asSentence(text)}`];
};

const tokenNoteLines = (token: GlEnum): string[] => [
    ...groupsLine(token.groups),
    ...(token.comment === undefined ? [] : [` * Token note: ${asSentence(token.comment)}`]),
    ...(token.alias === undefined ? [] : [` * Also known as ${backtick(token.alias)}.`]),
    ...(token.valueType === undefined ? [] : [` * Tagged ${backtick(token.valueType)} in the registry.`]),
    ...rangeLine(token),
];

const enumJsDoc = ({ token, provenance }: EnumRow, docs: GlDocContext): string =>
    [
        "/**",
        ` * ${backtick(token.name)}.`,
        " *",
        ...provenanceLines(provenance, docs.extensionEnums.get(token.name) ?? []),
        ...tokenNoteLines(token),
        " */",
    ].join("\n");

const renderEnumsModule = (tokens: EnumRow[], docs: GlDocContext): string => {
    const builder = new ModuleBuilder();

    for (const row of tokens) {
        builder.appendDeclaration({
            name: row.exportName,
            code: `${enumJsDoc(row, docs)}\nexport const ${row.exportName} = ${row.literal};`,
        });

        if (row.deprecatedName !== undefined) {
            builder.appendDeclaration({
                name: row.deprecatedName,
                code:
                    `/** @deprecated Since 2.15. Use ${backtick(row.exportName)}. It will be removed in 3.0. */\n` +
                    `export const ${row.deprecatedName} = ${row.literal};`,
            });
        }
    }

    return `${generatedHeader(docs)}\n\n${builder.toSource()}`;
};

const scalarSentences = (alias: string, type: GlType): string[] => [
    `The C ${backtick(alias)} scalar: ${backtick(type.declaration)}.`,
    ...(type.requires === undefined ? [] : [`Requires the ${backtick(type.requires)} header.`]),
    ...(type.comment === undefined ? [] : [`Registry note: ${asSentence(type.comment)}`]),
];

const scalarJsDoc = (alias: string, docs: GlDocContext): string => {
    const type = docs.types.get(alias);

    if (type === undefined) {
        return `/** The C ${backtick(alias)} scalar. */`;
    }

    return `/** ${scalarSentences(alias, type).join(" ")} */`;
};

const syncJsDoc = (docs: GlDocContext): string => {
    const type = docs.types.get("GLsync");

    if (type === undefined) {
        return `/** ${SYNC_SUMMARY}. */`;
    }

    return `/** ${SYNC_SUMMARY}: ${backtick(type.declaration)}. */`;
};

const groupSummary = (group: string, isBitmask: boolean): string =>
    isBitmask
        ? `Registry enum group ${backtick(group)}, declared as a bitmask: members are combined with \`|\`.`
        : `Registry enum group ${backtick(group)}.`;

const memberLines = (members: string[]): string[] =>
    members.length === 0 ? [] : [" *", ` * Members: ${backtickList(members)}.`];

const groupAliasJsDoc = (group: string, base: string, docs: GlDocContext): string =>
    [
        "/**",
        ` * ${groupSummary(group, docs.bitmaskGroups.has(group))}`,
        " *",
        ` * Open and documentation-only; any ${backtick(base)} value is accepted.`,
        ...memberLines(docs.groupMembers.get(group) ?? []),
        " */",
    ].join("\n");

const appendScalarAliases = (builder: ModuleBuilder, docs: GlDocContext): void => {
    const seen: Set<string> = new Set();

    for (const scalar of GL_SCALARS.values()) {
        if (seen.has(scalar.tsAlias)) {
            continue;
        }

        seen.add(scalar.tsAlias);
        const primitive = scalar.tsPrimitive ?? "number";

        builder.appendDeclaration({
            name: scalar.tsAlias,
            code: `${scalarJsDoc(scalar.tsAlias, docs)}\nexport type ${scalar.tsAlias} = ${primitive};`,
        });
    }
};

const appendGroupAliases = (builder: ModuleBuilder, groupAliases: Map<string, string>, docs: GlDocContext): void => {
    const sorted = sortStringsBy(groupAliases.entries(), ([key]) => key);

    for (const [group, base] of sorted) {
        builder.appendDeclaration({
            name: group,
            code: `${groupAliasJsDoc(group, base, docs)}\nexport type ${group} = ${base};`,
        });
    }
};

const renderTypesModule = (groupAliases: Map<string, string>, docs: GlDocContext): string => {
    const builder = new ModuleBuilder();
    builder.imports.addNamed("@gtkx/native", "ExternalObject", true);
    builder.imports.addNamed("@gtkx/native", "Handle", true);

    builder.appendDeclaration({
        name: "GLsync",
        code: `${syncJsDoc(docs)}\nexport type GLsync = ExternalObject<Handle>;`,
    });

    appendScalarAliases(builder, docs);
    appendGroupAliases(builder, groupAliases, docs);

    return `${generatedHeader(docs)}\n\n${builder.toSource()}`;
};

const appendTypeImports = (builder: ModuleBuilder, usedTypes: Set<string>): void => {
    for (const alias of sortStrings(usedTypes)) {
        if (TS_PRIMITIVES.has(alias)) {
            continue;
        }

        builder.imports.addNamed("./types.js", alias, true);
    }
};

const appendCommandBindings = (builder: ModuleBuilder, commands: RenderedCommand[]): void => {
    for (const binding of commands.flatMap((command) => command.bindings)) {
        builder.appendBinding(binding, binding);
    }
};

const appendCommandDeclarations = (builder: ModuleBuilder, commands: RenderedCommand[]): void => {
    for (const command of commands) {
        builder.appendDeclaration({ name: command.exportName, code: command.declaration });
    }
};

const appendHelperImports = (builder: ModuleBuilder, commands: RenderedCommand[]): void => {
    for (const helper of sortStrings(new Set(commands.flatMap((command) => command.helpers)))) {
        builder.imports.addNamed(CHECKS_MODULE, helper);
    }
};

const renderLibModule = (docs: GlDocContext): string => {
    const builder = new ModuleBuilder();
    builder.appendDeclaration({ name: "LIB", code: LIB_CONSTANT });

    return `${generatedHeader(docs)}\n\n${builder.toSource()}`;
};

const renderCommandsModule = (
    rendered: RenderedCommand[],
    singulars: RenderedCommand[],
    usedTypes: Set<string>,
    docs: GlDocContext,
): string => {
    const builder = new ModuleBuilder();
    builder.imports.addPrivate("@gtkx/runtime/internal", "t");

    if (usedTypes.has("GLsync")) {
        builder.imports.addPrivate("@gtkx/runtime/internal", "opaquePointerT");
    }

    builder.imports.addNamed("./lib.js", "LIB");
    appendTypeImports(builder, usedTypes);
    appendHelperImports(builder, rendered);
    appendCommandBindings(builder, rendered);
    appendCommandBindings(builder, singulars);
    appendCommandDeclarations(builder, rendered);
    appendCommandDeclarations(builder, singulars);

    return `${generatedHeader(docs)}\n\n${builder.toSource()}`;
};

export { renderEnumsModule, renderTypesModule, renderCommandsModule, renderLibModule, type EnumRow };
