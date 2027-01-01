import { sanitizeTypeIdentifier, sourceStringLiteral, uniqBy } from "@gtkx/utils";
import type { ModuleContext } from "../../writer/context.js";
import { hasAnnotations } from "../../gir/annotations.js";
import { isEmittableEntity } from "../../gir/emittable.js";
import { type EnumMember, enumMemberKey, type GirEnum } from "../../gir/enum.js";
import { declaredNames } from "../../gir/namespace.js";
import { renderJsDoc } from "../../writer/doc.js";
import { indent, privateName, pure } from "../../writer/emit.js";
import { callableDoc } from "./callable-doc.js";
import { annotationSpec, getDoc } from "./doc-spec.js";
import { type EnumStaticFunction, enumStaticFunctions } from "./function.js";
import { enumGtypeDeclaration, renderSourceGtype } from "./gtype-binding.js";

type KeyedMember = EnumMember & { key: string };
type ErrorDomainEnum = GirEnum & { errorDomain: string };

type EnumCompanion = {
    statics: EnumStaticFunction[];
    gtype: string | undefined;
};

const FLAGS_NOTE = "Members combine with `|`.";

const isFlagsWithoutZero = (enumeration: GirEnum, members: KeyedMember[]): boolean =>
    enumeration.kind === "bitfield" && !members.some((member) => Number(member.value) === 0);

const isErrorDomain = (enumeration: GirEnum): enumeration is ErrorDomainEnum => enumeration.errorDomain !== undefined;
const hasUnknownValue = (members: KeyedMember[]): boolean => members.some(({ value }) => value === undefined);

const enumDoc = (context: ModuleContext, { kind, doc, annotations }: GirEnum): string =>
    renderJsDoc(doc, kind === "bitfield" ? FLAGS_NOTE : undefined, annotationSpec(context.docLinks, annotations));

const memberDeclarations = (context: ModuleContext, members: KeyedMember[]): string[] =>
    members.map((member) => {
        const value = member.value === undefined ? "" : ` = ${member.value}`;

        return `${getDoc(context.docLinks, member)}${member.key}${value},`;
    });

const registeredMembers = (gtype: string, members: KeyedMember[]): string =>
    `${gtype}, { ${members.map(({ key, cIdentifier = "" }) => `${key}: ${sourceStringLiteral(cIdentifier)}`).join(", ")} }`;

const generateEnum = (context: ModuleContext, enumeration: GirEnum): void => {
    if (!isEmittableEntity(enumeration)) {
        return;
    }

    const gtype = renderSourceGtype(context, enumeration);

    const members = uniqBy(
        enumeration.members
            .map((member) => ({ ...member, key: enumMemberKey(member.name) }))
            .filter((member) => member.key.length > 0 && (member.value !== undefined || gtype !== undefined)),
        (member) => member.key,
    );

    const companion: EnumCompanion = { statics: enumStaticFunctions(context, enumeration.name), gtype };

    if (isErrorDomain(enumeration)) {
        appendErrorDomain(context, enumeration, members, companion);

        return;
    }

    if (companion.statics.length > 0 || companion.gtype !== undefined || isFlagsWithoutZero(enumeration, members)) {
        appendEnumWithCompanion(context, enumeration, members, companion);

        return;
    }

    appendEnumDeclaration(context, enumeration, members);
};

const staticsFields = (context: ModuleContext, statics: EnumStaticFunction[], keyword = ""): string[] =>
    statics.map(({ name, exportName, fn }) => `${callableDoc(context, fn)}${keyword}${name}: typeof ${exportName};`);

const staticsType = (context: ModuleContext, base: string, statics: EnumStaticFunction[]): string => {
    if (statics.length === 0) {
        return base;
    }

    const fields = staticsFields(context, statics);

    return `${base} & {\n${indent(fields.join("\n"), 1)}\n}`;
};

const staticsValue = (context: ModuleContext, target: string, statics: EnumStaticFunction[]): string => {
    if (statics.length === 0) {
        return target;
    }

    const defineStatics = context.addRuntimeInternalImport("defineStatics");
    const entries = statics.map(({ name, exportName }) => `${name}: ${exportName}`);

    return pure(`${defineStatics}(${target}, { ${entries.join(", ")} })`);
};

const companionType = (context: ModuleContext, base: string, { statics, gtype }: EnumCompanion): string => {
    const type = staticsType(context, base, statics);

    return gtype === undefined ? type : `${type} & ${context.addRuntimeTypeImport("TypedEnum")}`;
};

const companionValue = (context: ModuleContext, target: string, { statics, gtype }: EnumCompanion): string => {
    const value = staticsValue(context, target, statics);

    if (gtype === undefined) {
        return value;
    }

    const defineEnumType = context.addRuntimeInternalImport("defineEnumType");

    return pure(`${defineEnumType}(${value}, () => ${gtype})`);
};

const errorCodes = (context: ModuleContext, members: KeyedMember[], { gtype }: EnumCompanion): string => {
    if (gtype === undefined || !hasUnknownValue(members)) {
        return `{ ${members.map(({ key, value }) => `${key}: ${value}`).join(", ")} }`;
    }

    const resolveEnumMembers = context.addRuntimeInternalImport("resolveEnumMembers");

    return `${resolveEnumMembers}(${registeredMembers(gtype, members)})`;
};

const appendErrorDomain = (
    context: ModuleContext,
    enumeration: ErrorDomainEnum,
    members: KeyedMember[],
    companion: EnumCompanion,
): void => {
    const typeFields = members.map((member) => `${getDoc(context.docLinks, member)}${member.key}: number;`);
    const createErrorDomain = context.addRuntimeImport("createErrorDomain");
    const errorDomain = context.addRuntimeTypeImport("ErrorDomain");
    const quarkExpression = renderQuarkExpression(context, enumeration.errorDomain);
    const doc = getDoc(context.docLinks, enumeration);
    const shape = typeFields.length === 0 ? "{}" : `{\n${indent(typeFields.join("\n"), 1)}\n}`;
    const name = sanitizeTypeIdentifier(enumeration.name);

    context.declare({
        name,
        code: `${doc}export type ${name} = number;`,
        owner: enumeration.name,
    });

    const created = pure(`${createErrorDomain}(${quarkExpression}, ${errorCodes(context, members, companion)})`);
    const type = companionType(context, `${errorDomain}<${shape}>`, companion);

    context.declare({
        name,
        code: `${doc}export const ${name}: ${type} = ${companionValue(context, created, companion)};`,
    });
};

const isMemberDocumented = (member: KeyedMember): boolean =>
    member.doc !== undefined || hasAnnotations(member.annotations);

const appendEnumDeclaration = (context: ModuleContext, enumeration: GirEnum, members: KeyedMember[]): void => {
    const doc = enumDoc(context, enumeration);
    const name = sanitizeTypeIdentifier(enumeration.name);

    if (members.some(isMemberDocumented)) {
        context.declare({
            name,
            code: `${doc}export enum ${name} {\n${indent(memberDeclarations(context, members).join("\n"), 1)}\n}`,
            owner: enumeration.name,
        });

        return;
    }

    const declarations = members.map((member) => `${member.key} = ${member.value}`);

    context.declare({
        name,
        code: `${doc}export enum ${name} { ${declarations.join(", ")} }`,
        owner: enumeration.name,
    });
};

const enumObject = (
    context: ModuleContext,
    localName: string,
    members: KeyedMember[],
    { gtype }: EnumCompanion,
): string => {
    if (gtype === undefined || !hasUnknownValue(members)) {
        return localName;
    }

    const resolveEnum = context.addRuntimeInternalImport("resolveEnum");

    return pure(`${resolveEnum}<typeof ${localName}>(${registeredMembers(gtype, members)})`);
};

const deprecatedTypeExport = (context: ModuleContext, name: string): string =>
    declaredNames(context.namespace).has(`_${name}`)
        ? ""
        : `\n\nexport type {\n    /** @deprecated Since 2.19. Use \`${name}\`. It will be removed in 3.0. */\n` +
          `    ${privateName(name)} as _${name},\n};`;

const companionNamespace = (context: ModuleContext, name: string, { statics, gtype }: EnumCompanion): string => {
    const members = [
        ...(gtype === undefined ? [] : [enumGtypeDeclaration(context)]),
        ...staticsFields(context, statics, "const "),
    ];

    return `export declare namespace ${name} {\n${indent(members.join("\n"), 1)}\n}`;
};

const memberTypes = (name: string, target: string, members: KeyedMember[]): string => {
    const types = members.map(({ key }) => `type ${key} = ${target}.${key};`);

    return `declare namespace ${name} {\n${indent(types.join("\n"), 1)}\n}`;
};

const appendEnumWithCompanion = (
    context: ModuleContext,
    enumeration: GirEnum,
    members: KeyedMember[],
    companion: EnumCompanion,
): void => {
    const doc = enumDoc(context, enumeration);
    const name = sanitizeTypeIdentifier(enumeration.name);
    const localName = privateName(name);
    const keyword = hasUnknownValue(members) ? "declare enum" : "enum";
    const body = indent(memberDeclarations(context, members).join("\n"), 1);
    const typeExport = `export type { ${localName} };${deprecatedTypeExport(context, name)}`;
    const isZeroAdded = isFlagsWithoutZero(enumeration, members);
    const type = isZeroAdded ? `${localName} | 0` : localName;
    const isPublic = context.library.future.v3PublicEnumNames && !isZeroAdded;

    context.module.appendDeclaration({
        name: localName,
        code: `${doc}${keyword} ${localName} {\n${body}\n}\n\n${typeExport}`,
        types: isPublic ? `${doc}export declare enum ${name} {\n${body}\n}` : undefined,
        isLocal: true,
    });

    context.declare({
        name,
        code: `${doc}export const ${name}: ${companionType(context, `typeof ${localName}`, companion)} = ${companionValue(context, enumObject(context, localName, members, companion), companion)};`,
        types: isPublic ? companionNamespace(context, name, companion) : undefined,
    });

    context.declare({
        name,
        code: `${doc}export type ${name} = ${type};\n\nexport ${memberTypes(name, localName, members)}`,
        types: isPublic
            ? `declare const ${localName}: typeof ${name};\n\ntype ${localName} = ${name};\n\n` +
              `${memberTypes(localName, name, members)}\n\n${typeExport}`
            : undefined,
        owner: enumeration.name,
    });
};

const renderQuarkExpression = (context: ModuleContext, errorDomain: string): string => {
    if (context.namespace.name === "GLib") {
        return `() => quarkFromString(${sourceStringLiteral(errorDomain)})`;
    }

    const alias = context.addCrossNamespaceImport("GLib");

    return `() => ${alias}.quarkFromString(${sourceStringLiteral(errorDomain)})`;
};

export { generateEnum };
