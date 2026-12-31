import type { ExtractedKey, ExtractedKeysMap, Logger, Plugin, TranslationResult } from "i18next-cli";
import { declaredTranslationDomain } from "@gtkx/config/internal";
import { installedDirectory, isGtkxPackage, isPathWithin, toPosixPath } from "@gtkx/utils";
import { type GetTextTranslationRecord, po } from "gettext-parser";
import { findKeys, getTranslations } from "i18next-cli";
import { existsSync, mkdirSync, mkdtempDisposableSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { type NodePath, parseSync as parseBabelSync, traverse, types } from "../internal/babel.js";
import { type ImportScan, scanProjectImports } from "../internal/import-scan.js";
import { isLinkedSource } from "../internal/linked-packages.js";
import { createStagingDirectory } from "../internal/output-directory.js";
import { readFileOrNull } from "../internal/read-file.js";
import { discoverSourceFilesIn, isSourceFileIn, sourceLanguage } from "../internal/source-imports.js";
import { projectSchemaFiles } from "../settings/schema.js";
import { prepareStorybookFiles } from "../storybook/config.js";
import { replaceCatalogTemplate } from "./catalog-template.js";
import { type CatalogProject, resolveLibraryProjects } from "./catalogs.js";
import { restorePositions, runGettextTool, templatePositions } from "./gettext-tool.js";
import { metadataTemplateFiles } from "./metadata-templates.js";
import { emitI18nTypes, i18nToolkitConfig } from "./types.js";

type SourceLocation = {
    file: string;
    line?: number | undefined;
    column?: number | undefined;
    comments?: string[] | undefined;
};

type ExtractedLocation = NonNullable<ExtractedKey["locations"]>[number];

type SourceMessage = {
    context: string | null;
    locations: SourceLocation[];
    namespace: string;
    plural: string | null;
    singular: string;
    sourceKey: string;
};

type CatalogSource = {
    comments: string[];
    message: SourceMessage;
    path: string;
    line: number;
};

type CatalogTemplateExtraction = {
    messages: SourceMessage[];
    output?: string | undefined;
    project: CatalogProject;
    schemaFiles: string[];
    shouldPreserveMetadataMessages: boolean;
};

type SourceCatalog = {
    messages: SourceMessage[];
    schemaFiles: string[];
};

type PluralVariant = {
    category: string;
    defaultValue: string;
    locations: SourceLocation[];
};

type PluralGroup = {
    baseKey: string;
    namespace: string;
    variants: PluralVariant[];
};

type TranslationReferences = {
    comments: Map<string, string[]>;
    computedKeyLocations: Set<string>;
    entryLocations: Map<string, SourcePoint[]>;
    locations: Map<string, SourcePoint>;
    masks: SourceMask[];
    readsDeclarations: boolean;
    writtenPluralLocations: Set<string>;
};

type SourceFile = {
    error: SourceExtractionError | null;
    isRead: boolean;
    keys: ExtractedKey[];
    references: TranslationReferences;
    source: string;
};

type ProjectMessageScan = {
    files: Map<string, SourceFile>;
    imports: ImportScan;
    isCurrent: boolean;
    project: CatalogProject;
};

type SourceMessageScan = ProjectMessageScan & {
    libraries: ProjectMessageScan[];
};

type LocationTest = (location: SourceLocation) => boolean;
type SourceSpan = { end: number; start: number };
type SourceMask = SourceSpan;
type SourceComment = SourceSpan & { value: string };
type TranslationKeyword = { key: string; start: number };
type SourcePoint = { column: number; line: number };
type SourceErrors = { collected: SourceExtractionError[]; path: string; root: string };
type TranslationScan = { emptyContainers: SourceSpan[]; expressions: TranslationExpression[] };
type TranslationCallKind = "alias" | "canonical";

type ImportedBinding = {
    imported: string;
    local: string;
    source: string;
    style: "default" | "named" | "namespace";
};

type TranslationHookBinding = { call: types.CallExpression; isCanonical: boolean };
type TranslationMemberExpression = types.MemberExpression | types.OptionalMemberExpression;
type TranslationExpression = types.CallExpression | types.JSXOpeningElement;
type Scope = NodePath["scope"];
type ResolvedBinding = NonNullable<ReturnType<Scope["getBinding"]>>;
type LocatableNode = { loc?: { start: SourcePoint } | null | undefined };

type StaticKeyWrapper =
    | types.ParenthesizedExpression
    | types.TSAsExpression
    | types.TSSatisfiesExpression
    | types.TSTypeAssertion
    | types.TSNonNullExpression;

type NestedReferenceParts = { base: string; options: string };
type SourceOwner = { comments: string[]; path: string; line: number | undefined };

const CONTEXT_SEPARATOR = "\u{4}";
const DEFAULT_NAMESPACE = "translation";
const POTFILES_FILENAME = "POTFILES.in";
const SYNTHETIC_FILENAME = "messages.js";
const TRANSLATOR_COMMENT_TAG = "Translators:";
const LINE_TERMINATOR = /[\n\r\u2028\u2029]/u;
const SOURCE_EXTENSION = /\.(?:[jt]sx?|m[jt]s)$/u;
const GLOB_SYNTAX = /[\\*?[\](){}]/gu;
const DEFAULT_TEXT_OPTION_NAMES = ["defaultValue", "defaultValue_one", "defaultValue_other"];
const UNSUPPORTED_PLURAL_OPTION = /^defaultValue_(few|many|two|zero)$/u;

const STATIC_SOURCE_OPTION_NAMES: ReadonlySet<string> = new Set([
    "context",
    "defaultValue",
    "defaultValue_one",
    "defaultValue_other",
    "keyPrefix",
]);

const NESTED_CONTEXT = /["']?context["']?\s*:\s*(?:"([^"]*)"|'([^']*)')/u;
const NESTED_COUNT = /["']?count["']?\s*:/u;
const NESTED_STRUCTURE_TOKEN = /"[^"]*"|'[^']*'|[()]/gu;
const TRANSLATION_MODULES = new Set(["@gtkx/i18n", "i18next"]);
const TRANS_ELEMENTS: ReadonlySet<string> = new Set(["Trans", "TransWithoutContext"]);

const STATIC_KEY_WRAPPER_TYPES: ReadonlySet<string> = new Set([
    "ParenthesizedExpression",
    "TSAsExpression",
    "TSSatisfiesExpression",
    "TSTypeAssertion",
    "TSNonNullExpression",
]);

const sourceErrorMessage = (error: unknown): string => {
    if (!(error instanceof Error)) {
        return String(error);
    }

    if ("code" in error && error.code === "BABEL_PARSE_ERROR") {
        const separator = error.message.indexOf(": ");

        if (separator !== -1) {
            return error.message.slice(separator + 2);
        }
    }

    return error.message;
};

const projectSourcePath = (root: string, path: string): string => {
    const absolute = isAbsolute(path) ? resolve(path) : resolve(root, path);
    const projectRelative = relative(root, absolute);

    return toPosixPath(isAbsolute(projectRelative) ? path : projectRelative);
};

const sourceExtractionError = (
    root: string,
    path: string,
    point: SourcePoint | null,
    error: unknown,
): SourceExtractionError => {
    if (error instanceof SourceExtractionError) {
        return error;
    }

    const file = projectSourcePath(root, path);
    const location = point === null ? file : `${file}:${String(point.line)}:${String(point.column + 1)}`;

    return new SourceExtractionError(`${location}: ${sourceErrorMessage(error)}`, { cause: error });
};

const locatablePoint = (node: LocatableNode): SourcePoint | null => {
    const location = node.loc?.start;

    return location === undefined ? null : { column: location.column, line: location.line };
};

const isSourcePoint = (value: unknown): value is SourcePoint =>
    typeof value === "object" &&
    value !== null &&
    "column" in value &&
    typeof value.column === "number" &&
    "line" in value &&
    typeof value.line === "number";

const errorSourcePoint = (error: unknown): SourcePoint | null => {
    if (typeof error !== "object" || error === null) {
        return null;
    }

    if ("loc" in error && isSourcePoint(error.loc)) {
        return error.loc;
    }

    return "location" in error && isSourcePoint(error.location) ? error.location : null;
};

const collectAtSourceNode = (
    { root, path, collected }: SourceErrors,
    node: LocatableNode,
    operation: () => void,
): void => {
    try {
        operation();
    } catch (error) {
        collected.push(sourceExtractionError(root, path, locatablePoint(node), error));
    }
};

const throwCollectedErrors = (errors: SourceExtractionError[]): void => {
    const [first, ...rest] = errors;

    if (first === undefined) {
        return;
    }

    if (rest.length === 0) {
        throw first;
    }

    throw new SourceExtractionError(errors.map((error) => error.message).join("\n"), { cause: first });
};

const atExtractedLocation = <T>(root: string, locations: SourceLocation[], operation: () => T): T => {
    const location = locations.find((candidate) => candidate.line !== undefined && candidate.column !== undefined);

    if (location?.line === undefined || location.column === undefined) {
        return operation();
    }

    try {
        return operation();
    } catch (error) {
        throw sourceExtractionError(root, location.file, { column: location.column, line: location.line }, error);
    }
};

const quietLogger = (): { logger: Logger; reports: string[] } => {
    const reports: string[] = [];

    return {
        reports,
        logger: {
            info() {
                return;
            },
            warn(message, more) {
                const detail = more === undefined ? "" : ` ${String(more)}`;
                reports.push(`${message}${detail}`);
            },
            error(message) {
                reports.push(String(message));
            },
        },
    };
};

const splitContext = (key: string): { context: string | null; msgid: string } => {
    const index = key.lastIndexOf(CONTEXT_SEPARATOR);

    if (index === -1) {
        return { context: null, msgid: key };
    }

    return { context: key.slice(index + CONTEXT_SEPARATOR.length), msgid: key.slice(0, index) };
};

const namespaceFor = (entry: ExtractedKey): string => (typeof entry.ns === "string" ? entry.ns : DEFAULT_NAMESPACE);

const validateIdentity = (context: string | null, msgid: string): void => {
    if (context === "" || msgid.length === 0) {
        throw new Error("Translation keys and contexts cannot be empty");
    }
};

const compareLocations = (left: SourceLocation, right: SourceLocation): number =>
    left.file.localeCompare(right.file) ||
    (left.line ?? 0) - (right.line ?? 0) ||
    (left.column ?? 0) - (right.column ?? 0);

const normalizedLocations = (locations: SourceLocation[]): SourceLocation[] => {
    const unique: Map<string, SourceLocation> = new Map();

    for (const location of locations) {
        const key = `${location.file}\0${String(location.line)}\0${String(location.column)}`;
        unique.set(key, location);
    }

    return unique.values().toArray().toSorted(compareLocations);
};

const pointSource = (entry: ExtractedKey, msgid: string): string => {
    if (typeof entry.defaultValue !== "string") {
        return msgid;
    }

    if (entry.explicitDefault === true) {
        return entry.defaultValue;
    }

    return entry.defaultValue === msgid || msgid.endsWith(`.${entry.defaultValue}`) ? msgid : entry.defaultValue;
};

const pointMessage = (entry: ExtractedKey): SourceMessage => {
    const { context, msgid } = splitContext(entry.key);
    validateIdentity(context, msgid);
    const singular = pointSource(entry, msgid);

    if (singular.length === 0) {
        throw new Error("Translation source strings cannot be empty");
    }

    return {
        context,
        locations: normalizedLocations(entry.locations ?? []),
        namespace: namespaceFor(entry),
        plural: null,
        singular,
        sourceKey: msgid,
    };
};

const expandedPlural = (entry: ExtractedKey): { baseKey: string; variant: PluralVariant } => {
    if (entry.isOrdinal === true) {
        throw new Error("GNU gettext catalogs do not support i18next ordinal plurals");
    }

    const suffix = /_(few|many|one|other|two|zero)$/u.exec(entry.key);
    const defaultValue = entry.defaultValue;
    const category = suffix?.[1];

    if (suffix === null || category === undefined || typeof defaultValue !== "string") {
        throw new Error("Unable to recover an i18next plural source pair");
    }

    return {
        baseKey: entry.key.slice(0, -suffix[0].length),
        variant: {
            category,
            defaultValue,
            locations: entry.locations ?? [],
        },
    };
};

const groupedPlurals = (root: string, entries: ExtractedKey[]): PluralGroup[] => {
    const groups: Map<string, PluralGroup> = new Map();

    for (const entry of entries) {
        const { baseKey, variant } = atExtractedLocation(root, entry.locations ?? [], () => expandedPlural(entry));
        const namespace = namespaceFor(entry);
        const key = `${namespace}\0${baseKey}`;
        const group = groups.get(key) ?? { baseKey, namespace, variants: [] };
        group.variants.push(variant);
        groups.set(key, group);
    }

    return groups.values().toArray();
};

const pairedVariants = (variants: PluralVariant[]): { one: PluralVariant; other: PluralVariant } => {
    const categories = new Map(variants.map((variant) => [variant.category, variant]));

    if (categories.size !== 2 || !categories.has("one") || !categories.has("other")) {
        throw new Error("GNU gettext requires one singular and one plural source string");
    }

    const one = categories.get("one");
    const other = categories.get("other");

    if (one === undefined || other === undefined) {
        throw new Error("Unable to recover an i18next plural source pair");
    }

    return { one, other };
};

const pluralMessage = (
    { baseKey, namespace, variants }: PluralGroup,
    isWrittenOutPlural: LocationTest,
): SourceMessage => {
    const { one, other } = pairedVariants(variants);
    const { context, msgid } = splitContext(baseKey);
    validateIdentity(context, msgid);
    const singular = one.defaultValue;
    const plural = other.defaultValue;

    if (singular.length === 0 || plural.length === 0) {
        throw new Error("GNU gettext plural source strings cannot be empty");
    }

    if (singular === plural && !variants.some((variant) => variant.locations.some(isWrittenOutPlural))) {
        throw new Error(
            `Both plural forms of "${msgid}" are "${singular}". Pass defaultValue_one and defaultValue_other options ` +
                "(through tOptions on Trans), even when they read the same; GTKX 2 removed the " +
                "t(singular, plural, options) overload.",
        );
    }

    return {
        context,
        locations: normalizedLocations(variants.flatMap((variant) => variant.locations)),
        namespace,
        plural,
        singular,
        sourceKey: msgid,
    };
};

const collectAtExtractedLocation = <T>(
    errors: SourceExtractionError[],
    root: string,
    locations: SourceLocation[],
    operation: () => T,
): T | undefined => {
    try {
        return atExtractedLocation(root, locations, operation);
    } catch (error) {
        errors.push(
            error instanceof SourceExtractionError
                ? error
                : new SourceExtractionError(sourceErrorMessage(error), { cause: error }),
        );

        return undefined;
    }
};

const pluralMessages = (
    errors: SourceExtractionError[],
    root: string,
    entries: ExtractedKey[],
    isWrittenOutPlural: LocationTest,
): SourceMessage[] =>
    groupedPlurals(root, entries).flatMap(
        (group) =>
            collectAtExtractedLocation(
                errors,
                root,
                group.variants.flatMap((variant) => variant.locations),
                () => pluralMessage(group, isWrittenOutPlural),
            ) ?? [],
    );

const entryKind = (entry: ExtractedKey): "plural" | "point" => {
    if (entry.isOrdinal === true) {
        throw new Error("GNU gettext catalogs do not support i18next ordinal plurals");
    }

    if (entry.isExpandedPlural === true) {
        return "plural";
    }

    if (entry.hasCount === true) {
        throw new Error("Count-based translations require an explicit plural source string");
    }

    return "point";
};

const sourceMessages = (root: string, entries: ExtractedKey[], isWrittenOutPlural: LocationTest): SourceMessage[] => {
    const errors: SourceExtractionError[] = [];
    const points: ExtractedKey[] = [];
    const plurals: ExtractedKey[] = [];

    for (const entry of entries) {
        const kind = collectAtExtractedLocation(errors, root, entry.locations ?? [], () => entryKind(entry));

        if (kind === "plural") {
            plurals.push(entry);
        } else if (kind === "point") {
            points.push(entry);
        }
    }

    const messages = [
        ...points.flatMap(
            (entry) => collectAtExtractedLocation(errors, root, entry.locations ?? [], () => pointMessage(entry)) ?? [],
        ),
        ...pluralMessages(errors, root, plurals, isWrittenOutPlural),
    ];

    throwCollectedErrors(errors);

    return messages;
};

const compareMessages = (left: SourceMessage, right: SourceMessage): number =>
    left.namespace.localeCompare(right.namespace) ||
    (left.context ?? "").localeCompare(right.context ?? "") ||
    left.singular.localeCompare(right.singular) ||
    (left.plural ?? "").localeCompare(right.plural ?? "");

const isCatalogSourcePath = (project: CatalogProject, path: string): boolean =>
    [project.root, ...project.packages].some((root) => isPathWithin(root, path));

const isStaticKeyWrapper = (key: types.Node): key is StaticKeyWrapper => STATIC_KEY_WRAPPER_TYPES.has(key.type);

const unwrapStaticWrapper = (node: types.Node): types.Node =>
    isStaticKeyWrapper(node) ? unwrapStaticWrapper(node.expression) : node;

const isStaticTranslationKey = (key: types.Node | null | undefined): boolean => {
    if (key === undefined || key === null) {
        return false;
    }

    if (types.isStringLiteral(key)) {
        return true;
    }

    if (key.type === "TemplateLiteral") {
        return key.expressions.length === 0;
    }

    if (key.type === "ParenthesizedExpression") {
        return false;
    }

    if (isStaticKeyWrapper(key)) {
        return isStaticTranslationKey(key.expression);
    }

    return false;
};

const assertStaticTranslationKey = (key: types.Node | null | undefined): void => {
    if (!isStaticTranslationKey(key)) {
        throw new Error("Translation keys must be string literals");
    }
};

const propertyName = (property: types.ObjectProperty | types.ObjectMethod): string | null => {
    const key = property.key;

    if (!property.computed && types.isIdentifier(key)) {
        return key.name;
    }

    return types.isStringLiteral(key) ? key.value : null;
};

const assertSupportedOptionProperty = (property: types.ObjectExpression["properties"][number]): void => {
    if (property.type === "SpreadElement") {
        throw new Error("Translation extraction requires explicit option properties");
    }

    const name = propertyName(property);

    if (name === null) {
        throw new Error("Translation extraction requires static option property names");
    }

    if (UNSUPPORTED_PLURAL_OPTION.test(name)) {
        throw new Error("GNU gettext accepts one singular and one plural source string");
    }

    if (STATIC_SOURCE_OPTION_NAMES.has(name)) {
        assertStaticTranslationKey(types.isObjectProperty(property) ? property.value : undefined);
    }
};

const assertSupportedOptionObject = (options: types.Node | null | undefined): void => {
    if (options === null || options === undefined) {
        return;
    }

    if (isStaticKeyWrapper(options) && unwrapStaticWrapper(options).type === "ObjectExpression") {
        throw new Error("Translation option objects cannot be wrapped in another expression");
    }

    if (options.type !== "ObjectExpression") {
        throw new Error("Translation option objects must be inline object literals");
    }

    for (const property of options.properties) {
        assertSupportedOptionProperty(property);
    }
};

const namedImportedBinding = (path: NodePath, source: string): ImportedBinding | null => {
    if (!path.isImportSpecifier() || path.node.importKind === "type") {
        return null;
    }

    const imported = path.node.imported;

    return {
        imported: types.isIdentifier(imported) ? imported.name : imported.value,
        local: path.node.local.name,
        source,
        style: "named",
    };
};

const defaultImportedBinding = (path: NodePath, source: string): ImportedBinding | null =>
    path.isImportDefaultSpecifier()
        ? { imported: "default", local: path.node.local.name, source, style: "default" }
        : null;

const namespaceImportedBinding = (path: NodePath, source: string): ImportedBinding | null =>
    path.isImportNamespaceSpecifier()
        ? { imported: "*", local: path.node.local.name, source, style: "namespace" }
        : null;

const importedBinding = (binding: ResolvedBinding | undefined): ImportedBinding | null => {
    if (binding === undefined) {
        return null;
    }

    const path = binding.path;
    const declaration = path.parentPath;

    if (!declaration?.isImportDeclaration() || declaration.node.importKind === "type") {
        return null;
    }

    const source = declaration.node.source.value;

    return (
        namedImportedBinding(path, source) ??
        defaultImportedBinding(path, source) ??
        namespaceImportedBinding(path, source)
    );
};

const isBoundIdentifier = (node: types.Node | null, name: string): boolean => {
    if (types.isIdentifier(node)) {
        return node.name === name;
    }

    if (types.isAssignmentPattern(node)) {
        return types.isIdentifier(node.left) && node.left.name === name;
    }

    return false;
};

const isHookPatternBinding = (pattern: types.VariableDeclarator["id"], name: string): boolean => {
    if (types.isObjectPattern(pattern)) {
        return pattern.properties.some(
            (property) =>
                types.isObjectProperty(property) &&
                propertyName(property) === "t" &&
                isBoundIdentifier(property.value, name),
        );
    }

    if (types.isArrayPattern(pattern)) {
        return isBoundIdentifier(pattern.elements[0] ?? null, name);
    }

    return false;
};

const importedTranslationHook = (scope: Scope, call: types.CallExpression): ImportedBinding | null => {
    if (!types.isIdentifier(call.callee)) {
        return null;
    }

    const imported = importedBinding(scope.getBinding(call.callee.name));

    return imported?.imported === "useTranslation" && TRANSLATION_MODULES.has(imported.source) ? imported : null;
};

const translationHookBinding = (binding: ResolvedBinding): TranslationHookBinding | null => {
    const path = binding.path;

    if (!path.isVariableDeclarator()) {
        return null;
    }

    const pattern = path.node.id;
    const initializer = path.node.init;

    if (!isHookPatternBinding(pattern, binding.identifier.name) || !types.isCallExpression(initializer)) {
        return null;
    }

    const imported = importedTranslationHook(path.scope, initializer);

    if (imported === null) {
        return null;
    }

    return { call: initializer, isCanonical: imported.local === "useTranslation" };
};

const importedTranslationFunctionKind = (imported: ImportedBinding | null): TranslationCallKind | null => {
    if (imported?.imported !== "t" || !TRANSLATION_MODULES.has(imported.source)) {
        return null;
    }

    return imported.local === "t" ? "canonical" : "alias";
};

const hookTranslationFunctionKind = (binding: ResolvedBinding | undefined): TranslationCallKind | null => {
    if (binding === undefined) {
        return null;
    }

    const hook = translationHookBinding(binding);

    if (hook === null) {
        return null;
    }

    return binding.identifier.name === "t" && hook.isCanonical ? "canonical" : "alias";
};

const directTranslationFunctionKind = (scope: Scope, name: string): TranslationCallKind | null => {
    const binding = scope.getBinding(name);

    return importedTranslationFunctionKind(importedBinding(binding)) ?? hookTranslationFunctionKind(binding);
};

const babelMemberName = (member: TranslationMemberExpression): string | null => {
    const property = member.property;

    if (member.computed) {
        return types.isStringLiteral(property) ? property.value : null;
    }

    return types.isIdentifier(property) ? property.name : null;
};

const isImportedTranslationObject = (scope: Scope, object: types.Node): boolean => {
    if (!types.isIdentifier(object)) {
        return false;
    }

    const imported = importedBinding(scope.getBinding(object.name));

    return (
        imported !== null &&
        TRANSLATION_MODULES.has(imported.source) &&
        (imported.style === "namespace" || (imported.source === "i18next" && imported.imported === "default"))
    );
};

const constantVariableDeclarator = (binding: ResolvedBinding): NodePath<types.VariableDeclarator> | null => {
    const path = binding.path;
    const declaration = path.parentPath;

    if (!path.isVariableDeclarator() || !declaration?.isVariableDeclaration() || declaration.node.kind !== "const") {
        return null;
    }

    return path;
};

const isTranslationHookResultBinding = (binding: ResolvedBinding | undefined): boolean => {
    if (binding === undefined) {
        return false;
    }

    const path = constantVariableDeclarator(binding);
    const initializer = path?.node.init;

    return (
        path !== null &&
        types.isIdentifier(path.node.id) &&
        types.isCallExpression(initializer) &&
        importedTranslationHook(path.scope, initializer) !== null
    );
};

const isHookTranslationMember = (scope: Scope, member: TranslationMemberExpression): boolean => {
    if (babelMemberName(member) !== "t") {
        return false;
    }

    const object = member.object;

    if (types.isCallExpression(object)) {
        return importedTranslationHook(scope, object) !== null;
    }

    return types.isIdentifier(object) && isTranslationHookResultBinding(scope.getBinding(object.name));
};

const isHookInstanceBinding = (binding: ResolvedBinding | undefined): boolean => {
    if (binding === undefined) {
        return false;
    }

    const path = constantVariableDeclarator(binding);

    if (path === null) {
        return false;
    }

    const pattern = path.node.id;
    const initializer = path.node.init;

    return (
        types.isObjectPattern(pattern) &&
        types.isCallExpression(initializer) &&
        importedTranslationHook(path.scope, initializer) !== null &&
        pattern.properties.some(
            (property) =>
                types.isObjectProperty(property) &&
                propertyName(property) === "i18n" &&
                isBoundIdentifier(property.value, binding.identifier.name),
        )
    );
};

const isHookInstance = (scope: Scope, object: types.Node): boolean => {
    if (types.isIdentifier(object)) {
        return isHookInstanceBinding(scope.getBinding(object.name));
    }

    if (!types.isMemberExpression(object) || babelMemberName(object) !== "i18n") {
        return false;
    }

    const hook = object.object;

    if (types.isCallExpression(hook)) {
        return importedTranslationHook(scope, hook) !== null;
    }

    return types.isIdentifier(hook) && isTranslationHookResultBinding(scope.getBinding(hook.name));
};

const isTranslationMember = (scope: Scope, member: TranslationMemberExpression): boolean =>
    babelMemberName(member) === "t" &&
    (isImportedTranslationObject(scope, member.object) ||
        isHookTranslationMember(scope, member) ||
        isHookInstance(scope, member.object));

const isDirectTranslationFunction = (scope: Scope, node: types.Node): boolean =>
    types.isIdentifier(node) && directTranslationFunctionKind(scope, node.name) !== null;

const isTranslationFunctionValue = (scope: Scope, node: types.Node): boolean => {
    if (isDirectTranslationFunction(scope, node)) {
        return true;
    }

    return (
        (types.isMemberExpression(node) || types.isOptionalMemberExpression(node)) && isTranslationMember(scope, node)
    );
};

const isTranslationBindCall = (scope: Scope, node: types.Node): boolean => {
    if (!types.isCallExpression(node) || !types.isMemberExpression(node.callee)) {
        return false;
    }

    return babelMemberName(node.callee) === "bind" && isTranslationFunctionValue(scope, node.callee.object);
};

const isTranslationObjectPatternAlias = (
    path: NodePath<types.VariableDeclarator>,
    binding: ResolvedBinding,
): boolean => {
    const pattern = path.node.id;
    const initializer = path.node.init;

    if (
        !types.isObjectPattern(pattern) ||
        !isHookPatternBinding(pattern, binding.identifier.name) ||
        !types.isIdentifier(initializer)
    ) {
        return false;
    }

    return (
        isImportedTranslationObject(path.scope, initializer) ||
        isTranslationHookResultBinding(path.scope.getBinding(initializer.name))
    );
};

const isTranslationAliasBinding = (binding: ResolvedBinding | undefined): boolean => {
    if (binding === undefined) {
        return false;
    }

    const path = constantVariableDeclarator(binding);

    if (path === null) {
        return false;
    }

    if (isTranslationObjectPatternAlias(path, binding)) {
        return true;
    }

    const initializer = path.node.init;

    return (
        types.isIdentifier(path.node.id) &&
        initializer !== null &&
        initializer !== undefined &&
        (isTranslationFunctionValue(path.scope, initializer) || isTranslationBindCall(path.scope, initializer))
    );
};

const translationFunctionKind = (scope: Scope, name: string): TranslationCallKind | null => {
    const direct = directTranslationFunctionKind(scope, name);

    if (direct !== null) {
        return direct;
    }

    return isTranslationAliasBinding(scope.getBinding(name)) ? "alias" : null;
};

const translationElementKind = (path: NodePath, name: string): TranslationCallKind | null => {
    const imported = importedBinding(path.scope.getBinding(name));

    if (imported?.source !== "@gtkx/i18n" || !TRANS_ELEMENTS.has(imported.imported)) {
        return null;
    }

    return imported.local === imported.imported ? "canonical" : "alias";
};

const registerSourceMask = (node: types.Node, references: TranslationReferences): void => {
    const { start, end } = node;

    if (start === null || start === undefined || end === null || end === undefined) {
        throw new Error("Translation extraction could not locate a source expression");
    }

    references.masks.push({ start, end });
};

const sourceLocationKey = (line: number, column: number): string => `${String(line)}:${String(column)}`;

const registerSourceLocation = (node: types.Node, references: TranslationReferences): SourcePoint | null => {
    const point = locatablePoint(node);

    if (point !== null) {
        references.locations.set(sourceLocationKey(point.line, point.column), point);
    }

    return point;
};

const babelStaticKey = (node: types.Node | null | undefined): string | null => {
    if (node === null || node === undefined) {
        return null;
    }

    if (types.isStringLiteral(node)) {
        return node.value;
    }

    if (types.isTemplateLiteral(node) && node.expressions.length === 0) {
        return node.quasis[0]?.value.cooked ?? null;
    }

    if (isStaticKeyWrapper(node)) {
        return babelStaticKey(node.expression);
    }

    return null;
};

const babelObjectExpression = (node: types.Node | null | undefined): types.ObjectExpression | null => {
    if (node === null || node === undefined) {
        return null;
    }

    if (types.isObjectExpression(node)) {
        return node;
    }

    if (isStaticKeyWrapper(node)) {
        return babelObjectExpression(node.expression);
    }

    return null;
};

const babelNamedProperty = (object: types.ObjectExpression | null, name: string): types.ObjectProperty | null => {
    if (object === null) {
        return null;
    }

    for (const property of object.properties) {
        if (types.isObjectProperty(property) && propertyName(property) === name) {
            return property;
        }
    }

    return null;
};

const babelStringProperty = (object: types.ObjectExpression | null, name: string): string | null => {
    const property = babelNamedProperty(object, name);

    if (property === null) {
        return null;
    }

    const value = babelStaticKey(property.value);

    if (value === null) {
        throw new Error(`Translation ${name} values must be string literals`);
    }

    return value;
};

const callOptions = (call: types.CallExpression): types.ObjectExpression | null =>
    babelObjectExpression(call.arguments[1]) ?? babelObjectExpression(call.arguments[2]);

const hookKeyPrefix = (callee: NodePath<types.Identifier>): string => {
    const binding = callee.scope.getBinding(callee.node.name);
    const hook = binding === undefined ? null : translationHookBinding(binding);

    return babelStringProperty(hook === null ? null : babelObjectExpression(hook.call.arguments[1]), "keyPrefix") ?? "";
};

const prefixedTranslationKey = (prefix: string, key: string): string => {
    if (prefix.length === 0) {
        return key;
    }

    return prefix.endsWith(".") ? `${prefix}${key}` : `${prefix}.${key}`;
};

const extractedEntryKey = (call: types.CallExpression, keyPrefix: string): string | null => {
    const key = babelStaticKey(call.arguments[0]);

    if (key === null) {
        return null;
    }

    const options = callOptions(call);
    const callPrefix = babelStringProperty(options, "keyPrefix");

    if (callPrefix === "" && keyPrefix.length > 0) {
        throw new Error("An empty call keyPrefix cannot override a hook keyPrefix during extraction");
    }

    const selectedPrefix = callPrefix ?? keyPrefix;
    const prefixed = prefixedTranslationKey(selectedPrefix, key);
    const context = babelStringProperty(options, "context");

    return context === null ? prefixed : `${prefixed}${CONTEXT_SEPARATOR}${context}`;
};

const registerEntryLocation = (
    key: string | null,
    point: SourcePoint | null,
    references: TranslationReferences,
): void => {
    if (key === null || point === null) {
        return;
    }

    references.entryLocations.set(key, [...(references.entryLocations.get(key) ?? []), point]);
};

const writesOutPluralForms = (options: types.ObjectExpression | null): boolean =>
    babelNamedProperty(options, "defaultValue_one") !== null &&
    babelNamedProperty(options, "defaultValue_other") !== null;

const registerWrittenOutPlural = (
    point: SourcePoint | null,
    options: types.ObjectExpression | null,
    references: TranslationReferences,
): void => {
    if (point !== null && writesOutPluralForms(options)) {
        references.writtenPluralLocations.add(sourceLocationKey(point.line, point.column));
    }
};

const registerCallReference = (
    callPath: NodePath<types.CallExpression>,
    references: TranslationReferences,
    keyPrefix: string,
): void => {
    const firstArgument = callPath.node.arguments[0];
    const point = registerSourceLocation(firstArgument ?? callPath.node, references);
    registerEntryLocation(extractedEntryKey(callPath.node, keyPrefix), point, references);
    registerWrittenOutPlural(point, babelObjectExpression(callPath.node.arguments[1]), references);
};

const parserPlugins = (lang: ReturnType<typeof sourceLanguage>): ("decorators" | "jsx" | "typescript")[] => [
    "decorators",
    ...(lang === "ts" || lang === "tsx" ? ["typescript" as const] : []),
    ...(lang === "jsx" || lang === "tsx" ? ["jsx" as const] : []),
];

const parseTranslationReferences = (
    root: string,
    path: string,
    source: string,
    lang: ReturnType<typeof sourceLanguage>,
) => {
    try {
        return parseBabelSync(source, {
            ast: true,
            babelrc: false,
            configFile: false,
            filename: projectSourcePath(root, path),
            parserOpts: { createParenthesizedExpressions: true, plugins: parserPlugins(lang), tokens: true },
            sourceType: "module",
        });
    } catch (error) {
        throw sourceExtractionError(root, path, errorSourcePoint(error), error);
    }
};

const registerIdentifierTranslationCall = (
    callPath: NodePath<types.CallExpression>,
    callee: NodePath,
    references: TranslationReferences,
): boolean => {
    if (!callee.isIdentifier()) {
        return false;
    }

    const kind = translationFunctionKind(callee.scope, callee.node.name);

    if (kind === "alias") {
        throw new Error("Translation calls must use the imported name t");
    }

    if (kind === "canonical") {
        registerCallReference(callPath, references, hookKeyPrefix(callee));

        return true;
    } else if (callee.node.name === "t") {
        registerSourceMask(callee.node, references);
    }

    return false;
};

const registerTranslationCall = (
    callPath: NodePath<types.CallExpression>,
    references: TranslationReferences,
): boolean => {
    assertSupportedWrappedCallee(callPath);
    const callee = callPath.get("callee");

    if (callee.isIdentifier()) {
        return registerIdentifierTranslationCall(callPath, callee, references);
    }

    if (callee.isMemberExpression() && isTranslationMember(callee.scope, callee.node)) {
        throw new Error("Translation calls must use the named t export");
    }

    return false;
};

const isTranslationCallee = (scope: Scope, node: types.Node): boolean => {
    if (types.isIdentifier(node)) {
        return translationFunctionKind(scope, node.name) !== null;
    }

    return (
        (types.isMemberExpression(node) || types.isOptionalMemberExpression(node)) && isTranslationMember(scope, node)
    );
};

const assertSupportedWrappedCallee = (callPath: NodePath<types.CallExpression>): void => {
    const callee = callPath.node.callee;
    const unwrapped = unwrapStaticWrapper(callee);

    if (unwrapped !== callee && isTranslationCallee(callPath.scope, unwrapped)) {
        throw new Error("Translation call expressions cannot wrap their callee");
    }
};

const assertSupportedOptionalCall = (callPath: NodePath<types.OptionalCallExpression>): void => {
    const callee = unwrapStaticWrapper(callPath.node.callee);

    if (isTranslationCallee(callPath.scope, callee)) {
        throw new Error("Translation calls cannot use optional chaining");
    }
};

const assertUnsupportedTranslationTag = (tagPath: NodePath<types.TaggedTemplateExpression>): void => {
    const tag = unwrapStaticWrapper(tagPath.node.tag);

    if (isTranslationCallee(tagPath.scope, tag)) {
        throw new Error("Translation calls cannot use tagged-template syntax");
    }
};

const registerUnrecognizedElementMasks = (
    elementPath: NodePath<types.JSXOpeningElement>,
    name: NodePath<types.JSXIdentifier>,
    references: TranslationReferences,
): void => {
    registerSourceMask(name.node, references);
    const parent = elementPath.parentPath.node;
    const closingName = types.isJSXElement(parent) ? parent.closingElement?.name : null;

    if (types.isJSXIdentifier(closingName)) {
        registerSourceMask(closingName, references);
    }
};

const registerTranslationElement = (
    elementPath: NodePath<types.JSXOpeningElement>,
    references: TranslationReferences,
): boolean => {
    const name = elementPath.get("name");

    if (!name.isJSXIdentifier()) {
        return false;
    }

    const kind = translationElementKind(name, name.node.name);

    if (kind === "alias") {
        throw new Error("Translation components must use their imported names");
    }

    if (kind === "canonical") {
        const point = registerSourceLocation(elementPath.node, references);
        registerWrittenOutPlural(point, transOptions(elementPath.node), references);

        return true;
    } else if (TRANS_ELEMENTS.has(name.node.name)) {
        registerUnrecognizedElementMasks(elementPath, name, references);
    }

    return false;
};

const maskUnrecognizedTranslations = (source: string, references: TranslationReferences): string => {
    let masked = source;
    const masks = references.masks.toSorted((left, right) => right.start - left.start);

    for (const { start, end } of masks) {
        masked = `${masked.slice(0, start)}${"_".repeat(end - start)}${masked.slice(end)}`;
    }

    return masked;
};

const sourceSpan = (value: unknown): SourceSpan | null =>
    typeof value === "object" &&
    value !== null &&
    "start" in value &&
    typeof value.start === "number" &&
    "end" in value &&
    typeof value.end === "number"
        ? { start: value.start, end: value.end }
        : null;

const sourceComments = (file: types.File): SourceComment[] =>
    (file.comments ?? []).flatMap(({ start, end, value }) =>
        start === undefined || end === undefined ? [] : [{ start, end, value }],
    );

const isWithinSpan = (span: SourceSpan, outer: SourceSpan): boolean =>
    span.start >= outer.start && span.end <= outer.end;

const codeTokens = (
    file: types.File,
    source: string,
    comments: SourceComment[],
    emptyContainers: SourceSpan[],
): SourceSpan[] => {
    const tokens: unknown[] = file.tokens ?? [];
    const commentStarts = new Set(comments.map((comment) => comment.start));

    return tokens
        .map(sourceSpan)
        .filter(
            (span): span is SourceSpan =>
                span !== null &&
                !commentStarts.has(span.start) &&
                source.slice(span.start, span.end).trim().length > 0 &&
                !emptyContainers.some((container) => isWithinSpan(span, container)),
        )
        .toSorted((left, right) => left.start - right.start);
};

const translationKeyword = (expression: TranslationExpression): TranslationKeyword | null => {
    const keyword = types.isCallExpression(expression) ? expression.callee : expression;

    const point = locatablePoint(
        types.isCallExpression(expression) ? (expression.arguments[0] ?? expression) : expression,
    );

    const span = sourceSpan(keyword);

    return point === null || span === null
        ? null
        : { key: sourceLocationKey(point.line, point.column), start: span.start };
};

const commentRunStart = (source: string, tokens: SourceSpan[], keyword: TranslationKeyword): number =>
    tokens.findLast(
        (token) => token.end <= keyword.start && LINE_TERMINATOR.test(source.slice(token.end, keyword.start)),
    )?.end ?? 0;

const translatorComments = (
    file: types.File,
    source: string,
    { emptyContainers, expressions }: TranslationScan,
): Map<string, string[]> => {
    const translatorRuns: Map<string, string[]> = new Map();
    const comments = sourceComments(file);
    const tokens = codeTokens(file, source, comments, emptyContainers);

    const keywords = expressions
        .map(translationKeyword)
        .filter((keyword) => keyword !== null)
        .toSorted((left, right) => left.start - right.start);

    let consumed = 0;

    for (const keyword of keywords) {
        const start = Math.max(consumed, commentRunStart(source, tokens, keyword));
        const run = comments.filter((comment) => comment.start >= start && comment.end <= keyword.start);
        consumed = keyword.start;

        if (run.some((comment) => comment.value.includes(TRANSLATOR_COMMENT_TAG))) {
            translatorRuns.set(
                keyword.key,
                run.map((comment) => source.slice(comment.start, comment.end)),
            );
        }
    }

    return translatorRuns;
};

const emptyReferences = (): TranslationReferences => ({
    comments: new Map(),
    computedKeyLocations: new Set(),
    entryLocations: new Map(),
    locations: new Map(),
    masks: [],
    readsDeclarations: false,
    writtenPluralLocations: new Set(),
});

const scanTranslations = (
    parsed: types.File,
    errors: SourceErrors,
    references: TranslationReferences,
): TranslationScan => {
    const scan: TranslationScan = { emptyContainers: [], expressions: [] };

    traverse(parsed, {
        CallExpression(callPath) {
            collectAtSourceNode(errors, callPath.node, () => {
                if (registerTranslationCall(callPath, references)) {
                    scan.expressions.push(callPath.node);
                }
            });

            references.readsDeclarations ||= hasDeclaredHookNamespace(callPath);
        },
        JSXExpressionContainer(containerPath) {
            const span = sourceSpan(containerPath.node);

            if (span !== null && types.isJSXEmptyExpression(containerPath.node.expression)) {
                scan.emptyContainers.push(span);
            }
        },
        JSXOpeningElement(elementPath) {
            collectAtSourceNode(errors, elementPath.node, () => {
                if (registerTranslationElement(elementPath, references)) {
                    scan.expressions.push(elementPath.node);
                }
            });
        },
        OptionalCallExpression(callPath) {
            collectAtSourceNode(errors, callPath.node, () => {
                assertSupportedOptionalCall(callPath);
            });
        },
        TaggedTemplateExpression(tagPath) {
            collectAtSourceNode(errors, tagPath.node, () => {
                assertUnsupportedTranslationTag(tagPath);
            });
        },
    });

    return scan;
};

const registerDeclarationUses = (
    expressions: TranslationExpression[],
    errors: SourceErrors,
    references: TranslationReferences,
): void => {
    for (const expression of expressions) {
        const location = types.isCallExpression(expression) ? (expression.arguments[0] ?? expression) : expression;

        collectAtSourceNode(errors, location, () => {
            if (types.isCallExpression(expression)) {
                assertSupportedTranslationCall(expression);
            } else {
                assertSupportedTransElement(expression);
            }

            registerDeclarationUse(expression, locatablePoint(location), references);
        });
    }
};

const translationReferences = (root: string, path: string, source: string): TranslationReferences => {
    const references = emptyReferences();
    const lang = sourceLanguage(path);

    if (lang === undefined) {
        return references;
    }

    const parsed = parseTranslationReferences(root, path, source, lang);

    if (parsed === null) {
        throw new Error(`Translation extraction could not parse ${path}`);
    }

    const errors: SourceErrors = { collected: [], path, root };
    const scan = scanTranslations(parsed, errors, references);
    registerDeclarationUses(scan.expressions, errors, references);
    throwCollectedErrors(errors.collected);
    references.comments = translatorComments(parsed, source, scan);

    return references;
};

const hasDefaultText = (options: types.ObjectExpression | null): boolean =>
    DEFAULT_TEXT_OPTION_NAMES.some((name) => babelNamedProperty(options, name) !== null);

const isComputedKey = (key: types.Node | null | undefined): boolean =>
    key !== undefined && !isStaticTranslationKey(key);

const assertSupportedKey = (key: types.Node | null | undefined, hasSeparateText: boolean): void => {
    if (isComputedKey(key) && (hasSeparateText || !types.isExpression(key))) {
        throw new Error("Translation keys with a default text must be string literals");
    }
};

const assertSupportedTranslationCall = (node: types.CallExpression): void => {
    const [key, second, third] = node.arguments;
    assertSupportedKey(key, isStaticTranslationKey(second) || hasDefaultText(callOptions(node)));
    assertSupportedTranslationOptions(second, third);
};

const assertSupportedTranslationOptions = (
    second: types.Node | null | undefined,
    third: types.Node | null | undefined,
): void => {
    if (third !== undefined && third !== null) {
        assertStaticTranslationKey(second);
        assertSupportedOptionObject(third);

        return;
    }

    if (second === undefined || second === null || isStaticTranslationKey(second)) {
        return;
    }

    assertSupportedOptionObject(second);
};

const isNamedJsxAttribute = (attribute: types.JSXAttribute, name: string): boolean =>
    attribute.name.type === "JSXIdentifier" && attribute.name.name === name;

const jsxAttributeValue = (node: types.JSXOpeningElement, name: string): types.Node | null | undefined => {
    const attribute = node.attributes.find(
        (candidate): candidate is types.JSXAttribute =>
            types.isJSXAttribute(candidate) && isNamedJsxAttribute(candidate, name),
    );

    return types.isJSXExpressionContainer(attribute?.value) ? attribute.value.expression : attribute?.value;
};

const transOptions = (node: types.JSXOpeningElement): types.ObjectExpression | null =>
    babelObjectExpression(jsxAttributeValue(node, "tOptions"));

const assertSupportedTransStringAttribute = (attribute: types.JSXAttribute, name: string): void => {
    if (!isNamedJsxAttribute(attribute, name)) {
        return;
    }

    const value = attribute.value?.type === "JSXExpressionContainer" ? attribute.value.expression : attribute.value;
    assertStaticTranslationKey(value);
};

const assertSupportedTransOptions = (attribute: types.JSXAttribute): void => {
    if (isNamedJsxAttribute(attribute, "tOptions") && attribute.value?.type === "JSXExpressionContainer") {
        assertSupportedOptionObject(attribute.value.expression);
    }
};

const assertSupportedTransAttribute = (attribute: types.JSXOpeningElement["attributes"][number]): void => {
    if (attribute.type === "JSXSpreadAttribute") {
        throw new Error("Translation extraction requires explicit component properties");
    }

    assertSupportedTransStringAttribute(attribute, "context");
    assertSupportedTransStringAttribute(attribute, "defaults");
    assertSupportedTransOptions(attribute);
};

const assertSupportedTransElement = (node: types.JSXOpeningElement): void => {
    for (const attribute of node.attributes) {
        assertSupportedTransAttribute(attribute);
    }

    assertSupportedKey(
        jsxAttributeValue(node, "i18nKey"),
        !node.selfClosing || jsxAttributeValue(node, "defaults") !== undefined || hasDefaultText(transOptions(node)),
    );
};

const isDeclaredNamespace = (namespace: types.Node | null | undefined): boolean =>
    namespace !== undefined &&
    babelStaticKey(namespace) === null &&
    !types.isIdentifier(namespace, { name: "undefined" });

const hasDeclaredHookNamespace = ({ node, scope }: NodePath<types.CallExpression>): boolean =>
    importedTranslationHook(scope, node) !== null && isDeclaredNamespace(node.arguments[0]);

const registerDeclarationUse = (
    expression: TranslationExpression,
    point: SourcePoint | null,
    references: TranslationReferences,
): void => {
    const [key, namespace] = types.isCallExpression(expression)
        ? [expression.arguments[0], babelNamedProperty(callOptions(expression), "ns")?.value]
        : [jsxAttributeValue(expression, "i18nKey"), jsxAttributeValue(expression, "ns")];

    if (point !== null && isComputedKey(key)) {
        references.computedKeyLocations.add(sourceLocationKey(point.line, point.column));
    }

    references.readsDeclarations ||= isComputedKey(key) || isDeclaredNamespace(namespace);
};

const extractedLocationFile = (root: string, file: string): string => resolve(root, file);

const isRecordedLocation = (
    root: string,
    references: Map<string, TranslationReferences>,
    location: SourceLocation,
    record: "locations" | "writtenPluralLocations",
): boolean => {
    if (location.line === undefined || location.column === undefined) {
        return false;
    }

    const sourceReferences = references.get(extractedLocationFile(root, location.file));

    return sourceReferences?.[record].has(sourceLocationKey(location.line, location.column)) === true;
};

const recognizedKeyLocations = (
    references: Map<string, TranslationReferences>,
    extractedKey: string,
): ExtractedLocation[] => {
    const locations: ExtractedLocation[] = [];

    for (const [file, sourceReferences] of references) {
        const points = sourceReferences.entryLocations.get(extractedKey) ?? [];

        for (const point of points) {
            locations.push({ file, column: point.column, line: point.line });
        }
    }

    return locations;
};

const recognizedEntry = (
    root: string,
    references: Map<string, TranslationReferences>,
    entry: ExtractedKey,
): ExtractedKey | null => {
    const extractedLocations = entry.locations ?? [];

    const locations =
        extractedLocations.length === 0
            ? recognizedKeyLocations(references, entry.key)
            : extractedLocations.filter((location) => isRecordedLocation(root, references, location, "locations"));

    return locations.length === 0 ? null : { ...entry, locations };
};

const quotedNestedReferenceParts = (content: string, quote: string): NestedReferenceParts | null => {
    const end = content.indexOf(quote, 1);

    return end === -1 ? null : { base: content.slice(1, end), options: content.slice(end + 1) };
};

const nestedReferenceParts = (value: string): NestedReferenceParts | null => {
    const content = value.trim();
    const quote = content[0];

    if (quote === '"' || quote === "'") {
        return quotedNestedReferenceParts(content, quote);
    }

    const separator = content.indexOf(",");
    const base = (separator === -1 ? content : content.slice(0, separator)).trim();

    return base.length === 0 ? null : { base, options: separator === -1 ? "" : content.slice(separator + 1) };
};

const nestedReferenceContext = (options: string): string | null => {
    const match = NESTED_CONTEXT.exec(options);
    const context = match?.[1] ?? match?.[2] ?? null;

    return context === null || context.length === 0 ? null : context;
};

const adjustedParenthesisDepth = (character: string | undefined, depth: number): number => {
    if (character === "(") {
        return depth + 1;
    }

    return character === ")" ? depth - 1 : depth;
};

const nestedReferenceEnd = (text: string, start: number): number => {
    let depth = 0;
    const tokens = text.slice(start).matchAll(NESTED_STRUCTURE_TOKEN);

    for (const token of tokens) {
        const character = token[0];

        if (character === ")" && depth === 0) {
            return start + token.index;
        }

        depth = adjustedParenthesisDepth(character, depth);
    }

    return -1;
};

const nestedReferenceContents = (text: string): string[] => {
    const contents: string[] = [];
    let offset = 0;

    while (offset < text.length) {
        const prefix = text.indexOf("$t(", offset);

        if (prefix === -1) {
            break;
        }

        const start = prefix + 3;
        const end = nestedReferenceEnd(text, start);

        if (end === -1) {
            break;
        }

        contents.push(text.slice(start, end));
        offset = end + 1;
    }

    return contents;
};

const nestedPluralKeys = (base: string, context: string | null): string[] => {
    const pluralBase = context === null ? base : `${base}${CONTEXT_SEPARATOR}${context}`;

    return [`${pluralBase}_one`, `${pluralBase}_other`];
};

const nestedReferenceKeys = (content: string): string[] => {
    const parts = nestedReferenceParts(content);

    if (parts === null) {
        return [];
    }

    const context = nestedReferenceContext(parts.options);

    const contextual =
        context === null ? [] : [`${parts.base}_${context}`, `${parts.base}${CONTEXT_SEPARATOR}${context}`];

    return NESTED_COUNT.test(parts.options)
        ? [parts.base, ...contextual, ...nestedPluralKeys(parts.base, context)]
        : [parts.base, ...contextual];
};

const nestedEntryKeys = (text: string): Set<string> => {
    const keys: Set<string> = new Set();

    for (const content of nestedReferenceContents(text)) {
        for (const key of nestedReferenceKeys(content)) {
            keys.add(key);
        }
    }

    return keys;
};

const registerNestedKeyLocations = (
    root: string,
    references: Map<string, TranslationReferences>,
    key: string,
    locations: ExtractedLocation[],
): void => {
    for (const location of locations) {
        if (location.line === undefined || location.column === undefined) {
            continue;
        }

        const sourceReferences = references.get(resolve(root, location.file));

        if (sourceReferences !== undefined) {
            registerEntryLocation(key, { column: location.column, line: location.line }, sourceReferences);
        }
    }
};

const registerNestedTextLocations = (
    root: string,
    references: Map<string, TranslationReferences>,
    text: string,
    locations: ExtractedLocation[],
): void => {
    for (const key of nestedEntryKeys(text)) {
        registerNestedKeyLocations(root, references, key, locations);
    }
};

const registerNestedEntryLocations = (
    root: string,
    references: Map<string, TranslationReferences>,
    entry: ExtractedKey,
    locations: ExtractedLocation[],
): void => {
    registerNestedTextLocations(root, references, entry.key, locations);

    if (typeof entry.defaultValue === "string") {
        registerNestedTextLocations(root, references, entry.defaultValue, locations);
    }
};

const didRegisterNestedLocationPass = (
    root: string,
    references: Map<string, TranslationReferences>,
    entries: ExtractedKeysMap,
    processed: Set<string>,
): boolean => {
    let didRegister = false;

    for (const [mapKey, entry] of entries) {
        if (processed.has(mapKey)) {
            continue;
        }

        const recognized = recognizedEntry(root, references, entry);

        if (recognized !== null) {
            processed.add(mapKey);
            registerNestedEntryLocations(root, references, entry, recognized.locations ?? []);
            didRegister = true;
        }
    }

    return didRegister;
};

const registerNestedLocations = (
    root: string,
    references: Map<string, TranslationReferences>,
    entries: ExtractedKeysMap,
): void => {
    const processed: Set<string> = new Set();
    let hasRegisteredLocations = true;

    while (hasRegisteredLocations) {
        hasRegisteredLocations = didRegisterNestedLocationPass(root, references, entries, processed);
    }
};

const retainRecognizedEntries = (
    root: string,
    references: Map<string, TranslationReferences>,
    entries: ExtractedKeysMap,
): void => {
    for (const [mapKey, entry] of entries) {
        const recognized = recognizedEntry(root, references, entry);

        if (recognized === null) {
            entries.delete(mapKey);
        } else {
            entries.set(mapKey, recognized);
        }
    }
};

const fileSourcePointKey = (file: string, line: number, column: number): string =>
    `${file}\0${sourceLocationKey(line, column)}`;

const registerExtractedSourcePoint = (root: string, points: Set<string>, location: ExtractedLocation): void => {
    if (location.line !== undefined && location.column !== undefined) {
        points.add(fileSourcePointKey(resolve(root, location.file), location.line, location.column));
    }
};

const extractedSourcePoints = (root: string, entries: ExtractedKeysMap): Set<string> => {
    const points: Set<string> = new Set();

    for (const entry of entries.values()) {
        const locations = entry.locations ?? [];

        for (const location of locations) {
            registerExtractedSourcePoint(root, points, location);
        }
    }

    return points;
};

const missingSourcePoint = (
    file: string,
    references: TranslationReferences,
    extracted: Set<string>,
): SourcePoint | null => {
    for (const [location, point] of references.locations) {
        if (!extracted.has(`${file}\0${location}`)) {
            return point;
        }
    }

    return null;
};

const assertAllReferencesExtracted = (
    root: string,
    references: Map<string, TranslationReferences>,
    entries: ExtractedKeysMap,
): void => {
    const extracted = extractedSourcePoints(root, entries);

    for (const [file, sourceReferences] of references) {
        const point = missingSourcePoint(file, sourceReferences, extracted);

        if (point !== null) {
            throw sourceExtractionError(
                root,
                file,
                point,
                new Error(
                    sourceReferences.computedKeyLocations.has(sourceLocationKey(point.line, point.column))
                        ? "Translation keys must be string literals or typed as a union of string literals"
                        : "A translation expression could not be extracted safely",
                ),
            );
        }
    }
};

const commentedLocation = (
    root: string,
    references: Map<string, TranslationReferences>,
    location: SourceLocation,
): SourceLocation => {
    if (location.line === undefined || location.column === undefined) {
        return location;
    }

    const comments = references
        .get(extractedLocationFile(root, location.file))
        ?.comments.get(sourceLocationKey(location.line, location.column));

    return comments === undefined ? location : { ...location, comments };
};

const commentedMessage = (
    root: string,
    references: Map<string, TranslationReferences>,
    message: SourceMessage,
): SourceMessage => ({
    ...message,
    locations: message.locations.map((location) => commentedLocation(root, references, location)),
});

const parseSourceFile = (root: string, path: string, source: string): SourceFile => {
    try {
        const references = translationReferences(root, path, source);

        return { error: null, isRead: references.locations.size === 0, keys: [], references, source };
    } catch (error) {
        if (!(error instanceof SourceExtractionError)) {
            throw error;
        }

        return { error, isRead: true, keys: [], references: emptyReferences(), source };
    }
};

const scanProjectMessages = (project: CatalogProject): ProjectMessageScan => {
    const files: Map<string, SourceFile> = new Map();

    for (const path of discoverSourceFilesIn(project.sourceDirs)) {
        const source = readFileOrNull(path);

        if (source !== null) {
            files.set(path, parseSourceFile(project.root, path, source));
        }
    }

    return { files, imports: scanProjectImports(project.root), isCurrent: false, project };
};

const scanSourceMessages = (project: CatalogProject): SourceMessageScan => ({
    ...scanProjectMessages(project),
    libraries: resolveLibraryProjects(project).map(scanProjectMessages),
});

const modulePath = (path: string): string => path.replace(SOURCE_EXTENSION, "");

const isProjectModule = (root: string, source: string): boolean => {
    const name = source
        .split("/")
        .slice(0, source.startsWith("@") ? 2 : 1)
        .join("/");

    if (source.includes(":") || isGtkxPackage(name)) {
        return false;
    }

    const directory = installedDirectory(root, name);

    return directory === null || isLinkedSource(directory);
};

const importTest = ({ imports, project }: ProjectMessageScan, path: string): ((importer: string) => boolean) => {
    const importsByModule = Map.groupBy(imports.getImports(), ({ importer }) => modulePath(importer));
    const projectModules = new Map<string, boolean>();

    const isUnfollowed = (source: string): boolean =>
        projectModules.getOrInsertComputed(source, () => isProjectModule(project.root, source));

    return (importer) => {
        const reached = new Set([modulePath(importer)]);

        for (const module of reached) {
            for (const { source } of importsByModule.get(module) ?? []) {
                if (source.startsWith(".")) {
                    const imported = modulePath(resolve(dirname(module), source));
                    reached.add(imported).add(join(imported, "index"));
                } else if (isUnfollowed(source)) {
                    return true;
                }
            }
        }

        return reached.has(modulePath(path));
    };
};

const hasNoMessages = (file: SourceFile | undefined): boolean =>
    file?.error === null && file.references.locations.size === 0;

const didUpdateProjectMessages = (scan: ProjectMessageScan, path: string): boolean => {
    const { files, imports, project } = scan;

    if (!project.sourceDirs.some((dir) => isSourceFileIn(dir, path))) {
        return false;
    }

    const previous = files.get(path);
    const source = readFileOrNull(path);

    if (source === (previous?.source ?? null)) {
        return false;
    }

    if (source === null) {
        files.delete(path);
    } else {
        files.set(path, parseSourceFile(project.root, path, source));
    }

    const didChangeImports = imports.update(path);
    const mayImport = importTest(scan, path);

    for (const [importer, file] of files) {
        file.isRead &&= !file.references.readsDeclarations || !mayImport(importer);
    }

    scan.isCurrent &&= !didChangeImports && hasNoMessages(previous) && hasNoMessages(files.get(path));

    return true;
};

const didUpdateSourceMessages = (scan: SourceMessageScan, path: string): boolean =>
    [scan, ...scan.libraries].filter((project) => didUpdateProjectMessages(project, path)).length > 0;

const stageSource = (dir: string, path: string, source: string): string => {
    const staged = join(dir, path);
    mkdirSync(dirname(staged), { recursive: true });
    writeFileSync(staged, source);

    return staged.replaceAll(GLOB_SYNTAX, String.raw`\$&`);
};

const extractKeys = async (
    root: string,
    files: ReadonlyMap<string, SourceFile>,
    inputs: ReadonlyMap<string, SourceFile>,
): Promise<Map<SourceFile, ExtractedKey[]>> => {
    const extracted: Map<SourceFile, ExtractedKey[]> = new Map();

    if (files.size === 0) {
        return extracted;
    }

    using staging = mkdtempDisposableSync(join(tmpdir(), "gtkx-messages-"));
    const stagedPaths = [...inputs].map(([input, { source }]) => stageSource(staging.path, input, source));
    const { logger, reports } = quietLogger();
    let path = "";
    let keys: ExtractedKey[] = [];

    const capture: Plugin = {
        name: "gtkx-gettext",
        onLoad(code, stagedPath) {
            path = stagedPath.slice(staging.path.length);
            const file = files.get(path);

            if (file === undefined) {
                return "";
            }

            keys = [];
            extracted.set(file, keys);

            return maskUnrecognizedTranslations(code, file.references);
        },
        onKeySubmitted({ locations = [], ...key }) {
            keys.push({ ...key, locations: locations.map((location) => ({ ...location, file: path })) });
        },
    };

    const { extract, ...config } = i18nToolkitConfig(root, staging.path, stagedPaths, [capture]);
    await findKeys({ ...config, extract: { ...extract, warnOnConflicts: false } }, logger);

    if (reports.length > 0) {
        throw new Error(reports.join("\n").replaceAll(staging.path, ""));
    }

    return extracted;
};

const readKeys = async (scan: ProjectMessageScan): Promise<void> => {
    const { files, project } = scan;
    throwCollectedErrors([...files.values()].flatMap(({ error }) => error ?? []));

    const unreadFiles = (doesReadDeclarations: boolean): Map<string, SourceFile> =>
        new Map(
            files
                .entries()
                .filter(([, file]) => !file.isRead && file.references.readsDeclarations === doesReadDeclarations),
        );

    const independent = unreadFiles(false);

    const extracted = [
        ...(await extractKeys(project.root, independent, independent)),
        ...(await extractKeys(project.root, unreadFiles(true), files)),
    ];

    for (const [file, keys] of extracted) {
        scan.isCurrent &&= isDeepStrictEqual(file.keys, keys);
        file.isRead = true;
        file.keys = keys;
    }
};

const writeResources = (results: TranslationResult[]): void => {
    for (const { newTranslations, path, updated } of results) {
        if (updated) {
            mkdirSync(dirname(path), { recursive: true });
            writeFileSync(path, JSON.stringify(newTranslations));
        }
    }
};

const mergeKeys = async (
    { files, project: { root } }: ProjectMessageScan,
    resourceDir: string,
): Promise<SourceMessage[]> => {
    if (files.size === 0) {
        return [];
    }

    const sorted = [...files].toSorted(([left], [right]) => left.localeCompare(right));

    const references = new Map(
        sorted.map(([path, file]): [string, TranslationReferences] => [
            path,
            { ...file.references, entryLocations: new Map(file.references.entryLocations) },
        ]),
    );

    const { logger, reports } = quietLogger();

    const merge: Plugin = {
        name: "gtkx-gettext",
        setup({ addKey }) {
            for (const key of sorted.flatMap(([, { keys }]) => keys)) {
                addKey(key);
            }
        },
        onEnd(keys) {
            registerNestedLocations(root, references, keys);
            retainRecognizedEntries(root, references, keys);
            assertAllReferencesExtracted(root, references, keys);
        },
    };

    const config = i18nToolkitConfig(root, resourceDir, [], [merge]);
    const { allKeys, objectKeys } = await findKeys(config, logger);

    writeResources(
        await getTranslations(allKeys, objectKeys, config, {
            logger,
            syncPrimaryWithDefaults: true,
            trustDerivedDefaults: true,
        }),
    );

    if (reports.length > 0) {
        throw new Error(reports.join("\n"));
    }

    return sourceMessages(root, allKeys.values().toArray(), (location) =>
        isRecordedLocation(root, references, location, "writtenPluralLocations"),
    )
        .map((message) => commentedMessage(root, references, message))
        .toSorted(compareMessages);
};

const mergeSourceMessages = async (
    scan: ProjectMessageScan,
    stagingRoot: string = scan.project.root,
): Promise<SourceMessage[]> => {
    using resources = createStagingDirectory(stagingRoot, "i18n-types-");
    const messages = await mergeKeys(scan, resources.path);
    await emitI18nTypes(scan.project.root, resources.path);

    return messages;
};

const emitLibraryTypes = async ({ libraries, project }: SourceMessageScan): Promise<void> => {
    for (const library of libraries) {
        await readKeys(library);

        if (!library.isCurrent) {
            await mergeSourceMessages(library, project.root);
            library.isCurrent = true;
        }
    }
};

const projectPath = (project: CatalogProject, path: string): string | null => {
    const absolute = isAbsolute(path) ? resolve(path) : resolve(project.root, path);

    if (absolute === project.root || !isCatalogSourcePath(project, absolute)) {
        return null;
    }

    return toPosixPath(relative(project.root, absolute));
};

const writePotfiles = (project: CatalogProject, sourceFiles: string[]): string => {
    const paths = sourceFiles.map((path) => projectPath(project, path)).filter((path): path is string => path !== null);
    const sorted = [...new Set(paths)].toSorted((left, right) => left.localeCompare(right));
    const target = resolve(project.poDir, POTFILES_FILENAME);
    writeFileSync(target, sorted.length === 0 ? "" : `${sorted.join("\n")}\n`);

    return target;
};

const renderCatalogCall = (message: SourceMessage): string => {
    const msgid = JSON.stringify(message.singular);

    if (message.plural !== null) {
        const plural = JSON.stringify(message.plural);

        return message.context === null
            ? `ngettext(${msgid}, ${plural}, 0);`
            : `npgettext(${JSON.stringify(message.context)}, ${msgid}, ${plural}, 0);`;
    }

    return message.context === null ? `gettext(${msgid});` : `pgettext(${JSON.stringify(message.context)}, ${msgid});`;
};

const renderCatalogSource = ({ comments, message }: CatalogSource): string =>
    [...comments, renderCatalogCall(message)].join("\n");

const sourceOwners = (project: CatalogProject, message: SourceMessage): SourceOwner[] => {
    const owners = new Map<string, SourceOwner>();

    for (const location of message.locations) {
        const path = projectPath(project, location.file);

        if (path !== null) {
            const key = `${path}\0${String(location.line)}`;
            const comments = owners.get(key)?.comments ?? [];
            owners.set(key, { comments: [...comments, ...(location.comments ?? [])], path, line: location.line });
        }
    }

    return owners.size > 0 ? owners.values().toArray() : [{ comments: [], path: SYNTHETIC_FILENAME, line: undefined }];
};

const catalogSources = (project: CatalogProject, messages: SourceMessage[]): CatalogSource[] => {
    const sources = messages
        .flatMap((message) => sourceOwners(project, message).map((owner) => ({ ...owner, message })))
        .toSorted(
            (left, right) =>
                left.path.localeCompare(right.path) ||
                (left.line ?? Number.MAX_SAFE_INTEGER) - (right.line ?? Number.MAX_SAFE_INTEGER),
        );

    let path = "";
    let line = 0;

    return sources.map((source) => {
        if (source.path !== path) {
            path = source.path;
            line = 0;
        }

        line = Math.max(1, source.line ?? line + 1);

        return { ...source, line };
    });
};

const catalogPositions = (sources: CatalogSource[], quote: (path: string) => string): string[] =>
    sources.flatMap((source) =>
        renderCatalogSource(source)
            .split("\n")
            .map(() => `${quote(source.path)}:${String(source.line)}`),
    );

const quoteReference = (path: string): string => (/[ \t]/u.test(path) ? `\u2068${path}\u2069` : path);

const extractMessages = async (
    project: CatalogProject,
    sources: CatalogSource[],
    files: { calls: string; metadata: string | null; output: string; schemas: string[] },
): Promise<void> => {
    const { metadata, output, schemas } = files;
    const calls = relative(project.root, files.calls);
    const joined = metadata === null ? [] : [relative(project.root, metadata)];
    writeFileSync(files.calls, sources.map(renderCatalogSource).join("\n"));

    await runGettextTool(
        {
            tool: "xgettext",
            args: [
                "--from-code=UTF-8",
                `--package-name=${project.domain}`,
                "--force-po",
                `--add-comments=${TRANSLATOR_COMMENT_TAG}`,
                "--keyword=gettext:1",
                "--keyword=ngettext:1,2",
                "--keyword=pgettext:1c,2",
                "--keyword=npgettext:1c,2,3",
                `--output=${output}`,
                calls,
                ...schemas,
                ...joined,
            ],
            target: output,
            options: { cwd: project.root },
        },
        [
            { path: calls, positions: catalogPositions(sources, (path) => path) },
            ...joined.map((path) => ({ path, positions: templatePositions(resolve(project.root, path)) })),
        ],
    );

    const template = readFileSync(output, "utf8").replace("charset=CHARSET", "charset=UTF-8");

    writeFileSync(
        output,
        restorePositions(template, { path: calls, positions: catalogPositions(sources, quoteReference) }),
    );
};

const retainMetadataReferences = (translations: GetTextTranslationRecord, metadataPaths: ReadonlySet<string>): void => {
    const messages = Object.values(translations).flatMap((context) => Object.values(context));

    for (const message of messages) {
        const reference = message.comments?.reference;

        if (reference === undefined) {
            continue;
        }

        message.comments = {
            ...message.comments,
            reference: reference
                .split(/\s+/u)
                .filter((location) => metadataPaths.has(location.replace(/:\d+$/u, "")))
                .join("\n"),
        };
    }
};

const extractMetadataFragment = async (project: CatalogProject, input: string, output: string): Promise<void> => {
    const metadataPaths = new Set(metadataTemplateFiles(project).map((file) => file.relativePath));

    await runGettextTool({
        tool: "msggrep",
        args: [
            "--force-po",
            `--output-file=${output}`,
            ...metadataPaths.values().map((path) => `--location=${path}`),
            input,
        ],
        target: input,
    });

    const fragment = po.parse(readFileSync(output));
    retainMetadataReferences(fragment.translations, metadataPaths);

    writeFileSync(
        output,
        po.compile(
            {
                ...fragment,
                charset: "utf-8",
                headers: { ...fragment.headers, "Content-Type": "text/plain; charset=UTF-8" },
            },
            { foldLength: 0 },
        ),
    );
};

const formatCatalogTemplate = async (input: string, output: string): Promise<void> => {
    await runGettextTool({
        tool: "msgcat",
        args: ["--force-po", "--to-code=UTF-8", `--output-file=${output}`, input],
        target: input,
    });
};

const extractCatalogTemplate = async ({
    project,
    messages,
    schemaFiles,
    shouldPreserveMetadataMessages,
    output = project.template,
}: CatalogTemplateExtraction): Promise<void> => {
    using workDir = createStagingDirectory(project.root, "i18n-");
    const source = join(workDir.path, "source.pot");
    const metadata = shouldPreserveMetadataMessages && existsSync(output) ? join(workDir.path, "metadata.pot") : null;

    if (metadata !== null) {
        await extractMetadataFragment(project, output, metadata);
    }

    await extractMessages(project, catalogSources(project, messages), {
        calls: join(workDir.path, SYNTHETIC_FILENAME),
        metadata,
        output: source,
        schemas: schemaFiles,
    });

    const template = join(workDir.path, "template.pot");
    await formatCatalogTemplate(source, template);
    replaceCatalogTemplate(template, output);
};

const projectStoryFiles = async (project: CatalogProject): Promise<ReadonlySet<string>> => {
    const files = await Promise.all([project.root, ...project.packages].map((root) => prepareStorybookFiles(root)));

    return new Set(files.flatMap(({ stories, skippedMdx }) => [...stories.map((story) => story.id), ...skippedMdx]));
};

const withoutStoryLocations = (
    root: string,
    messages: SourceMessage[],
    storyFiles: ReadonlySet<string>,
): SourceMessage[] =>
    messages.flatMap((message) => {
        const locations = message.locations.filter(
            (location) => !storyFiles.has(extractedLocationFile(root, location.file)),
        );

        return locations.length === 0 && message.locations.length > 0 ? [] : [{ ...message, locations }];
    });

const findOwner = ({ packages, root }: CatalogProject, path: string): string | undefined =>
    [root, ...packages]
        .filter((directory) => isPathWithin(directory, path))
        .toSorted((left, right) => right.length - left.length)[0];

const isTranslatedByLibrary = (project: CatalogProject, path: string): boolean => {
    const owner = findOwner(project, path);
    const domain = owner === undefined ? null : declaredTranslationDomain(owner);

    return project.libraries.some((library) => library.namespace === domain);
};

const catalogSchemaFiles = ({ imports, project }: SourceMessageScan): string[] =>
    projectSchemaFiles(project.root, imports.getImports())
        .filter((path) => !isTranslatedByLibrary(project, path))
        .map((path) => projectPath(project, path))
        .filter((path): path is string => path !== null);

const prepareSourceCatalog = async (scan: SourceMessageScan): Promise<SourceCatalog> => {
    const { files, project } = scan;
    const storyFiles = await projectStoryFiles(project);
    const messages = await mergeSourceMessages(scan);
    const schemaFiles = catalogSchemaFiles(scan);
    writePotfiles(project, [...[...files.keys()].filter((path) => !storyFiles.has(path)), ...schemaFiles]);

    return {
        messages: withoutStoryLocations(project.root, messages, storyFiles).filter((message) =>
            project.libraries.every((library) => library.namespace !== message.namespace),
        ),
        schemaFiles,
    };
};

const extractSourceCatalog = async (
    scan: SourceMessageScan,
    options: { output?: string; shouldPreserveMetadataMessages?: boolean } = {},
): Promise<void> => {
    const { shouldPreserveMetadataMessages = true, output } = options;
    await readKeys(scan);
    await emitLibraryTypes(scan);

    if (scan.isCurrent) {
        return;
    }

    const catalog = await prepareSourceCatalog(scan);
    await extractCatalogTemplate({ project: scan.project, ...catalog, output, shouldPreserveMetadataMessages });
    scan.isCurrent = true;
};

const emitSourceTypes = async (scan: SourceMessageScan): Promise<void> => {
    await readKeys(scan);
    await mergeSourceMessages(scan);
    await emitLibraryTypes(scan);
};

class SourceExtractionError extends Error {}

export {
    didUpdateSourceMessages,
    emitSourceTypes,
    extractSourceCatalog,
    scanSourceMessages,
    SourceExtractionError,
    type SourceMessageScan,
};
