import type { FutureOptions } from "@gtkx/config";
import { resolveTypelibPath } from "@gtkx/config/internal";
import type { PrimitiveCategory } from "./primitives.js";
import type { CArrayType, HashTableType, ListType, ParseContext, TypeId } from "./type-id.js";
import type { GirType } from "./type.js";
import { callbackFromNode } from "./callback.js";
import { normalizeCallerAllocations } from "./caller-allocated-parameters.js";
import { inferNamespaceClosures } from "./closure-convention.js";
import { markInstancelessFundamentals } from "./fundamental-instances.js";
import { getNamespace, locateGirFile } from "./libraries.js";
import {
    createNamespaceShell,
    type GirNamespace,
    type NamespaceHeader,
    parseNamespaceHeader,
    populateNamespaceBody,
} from "./namespace.js";
import { normalizeOutputNullability } from "./output-nullability.js";
import { isValaGir, parseGirFile, type RawNode } from "./parse.js";
import { checkFallbackArguments, checkFallbackFunctions } from "./return-overrides.js";
import { splitOptionalNamespace } from "./type-ref.js";
import { resolveNamespaceLibrary } from "./typelib.js";

type TypeTable = {
    types: (GirType | undefined)[];
    names: (string | undefined)[];
    index: Map<string, number>;
};

type DiscoveredNamespace = {
    header: NamespaceHeader;
    shell: GirNamespace;
};

type Requirement = {
    identifier: string;
    library: string;
};

type BindingFlags = Record<(typeof BINDING_FLAGS)[number], boolean>;

const BINDING_FLAGS = [
    "v3SignalHandlerArguments",
    "v3InterfaceMethodPrecedence",
    "v3NullArrayReturns",
    "v3NullableGetters",
    "v3UseGlitter",
    "v3WiderPropTypes",
    "v3NullableReturns",
    "v3ExactNavigationTypes",
    "v3TypedFormChoices",
    "v3ExactOutputTypes",
    "v3OptionalSchemaPath",
    "v3ExactItemIds",
    "v3ExactPropTypes",
    "v3AsyncVfuncs",
    "v3ExactHandlerTypes",
    "v3ProvidedObjectErrors",
    "v3RequiredVfuncs",
    "v3CancelledSearchErrors",
    "v3AsyncSerializers",
    "v3RequiredConstructProps",
    "v3PublicEnumNames",
] as const;

const INTERNAL_NS_ID = 0;

const describeRequirement = ({ identifier, library }: Requirement): string =>
    identifier === library ? `${library} is listed` : `${library} depends on ${identifier}`;

const resolveBindingFlags = (future: FutureOptions | undefined): BindingFlags => ({
    v3SignalHandlerArguments: future?.v3SignalHandlerArguments === true,
    v3InterfaceMethodPrecedence: future?.v3InterfaceMethodPrecedence === true,
    v3NullArrayReturns: future?.v3NullArrayReturns === true,
    v3NullableGetters: future?.v3NullableGetters === true,
    v3UseGlitter: future?.v3UseGlitter === true,
    v3WiderPropTypes: future?.v3WiderPropTypes === true,
    v3NullableReturns: future?.v3NullableReturns === true,
    v3ExactNavigationTypes: future?.v3ExactNavigationTypes === true,
    v3TypedFormChoices: future?.v3TypedFormChoices === true,
    v3ExactOutputTypes: future?.v3ExactOutputTypes === true,
    v3OptionalSchemaPath: future?.v3OptionalSchemaPath === true,
    v3ExactItemIds: future?.v3ExactItemIds === true,
    v3ExactPropTypes: future?.v3ExactPropTypes === true,
    v3AsyncVfuncs: future?.v3AsyncVfuncs === true,
    v3ExactHandlerTypes: future?.v3ExactHandlerTypes === true,
    v3ProvidedObjectErrors: future?.v3ProvidedObjectErrors === true,
    v3RequiredVfuncs: future?.v3RequiredVfuncs === true,
    v3CancelledSearchErrors: future?.v3CancelledSearchErrors === true,
    v3AsyncSerializers: future?.v3AsyncSerializers === true,
    v3RequiredConstructProps: future?.v3RequiredConstructProps === true,
    v3PublicEnumNames: future?.v3PublicEnumNames === true,
});

const readRepository = (path: string): { node: RawNode; isVala: boolean } => {
    const root = parseGirFile(path);
    const repository = root.repository;

    if (typeof repository !== "object" || repository === null) {
        throw new Error(`GIR file at ${path} has no <repository> root`);
    }

    return { node: repository as RawNode, isVala: isValaGir(root) };
};

class Library {
    private static drive(library: Library, libraries: string[], girPath: string[]): void {
        const { discovered, girFiles } = library.discoverNamespaces(libraries, girPath);

        for (const { header, shell } of discovered) {
            populateNamespaceBody(shell, header.namespaceNode, library.parseContext(shell.id, header.isVala));
        }

        for (const { shell } of discovered) {
            library.addDeclarations(shell);
        }

        for (const { shell } of discovered) {
            inferNamespaceClosures(library, shell);
            normalizeCallerAllocations(library, shell);
            normalizeOutputNullability(library, shell);
            markInstancelessFundamentals(library, shell);
            checkFallbackFunctions(shell);
            checkFallbackArguments(shell);
        }

        library.girFilesValue = girFiles;
    }

    static load(libraries: string[], girPath: string[], future?: FutureOptions): Library {
        const library = new Library();
        library.futureValue = resolveBindingFlags(future);
        this.drive(library, libraries, girPath);

        return library;
    }

    private futureValue: BindingFlags = resolveBindingFlags(undefined);
    private namespacesByName: Map<string, GirNamespace> = new Map();
    private namespaceById: (GirNamespace | undefined)[] = [];
    private nsNameById: string[] = [];
    private nsIdByName: Map<string, number> = new Map();
    private typeTables: TypeTable[] = [];
    private girFilesValue: string[] = [];
    private typelibFilesValue: string[] = [];
    private typelibPath: string[] | undefined;

    constructor() {
        this.typeTables[INTERNAL_NS_ID] = { types: [], names: [], index: new Map() };
        this.namespaceById[INTERNAL_NS_ID] = undefined;
        this.nsNameById[INTERNAL_NS_ID] = "$internal";
    }

    private ensureNsId(name: string): number {
        const existing = this.nsIdByName.get(name);

        if (existing !== undefined) {
            return existing;
        }

        const nsId = this.typeTables.length;
        this.typeTables[nsId] = { types: [], names: [], index: new Map() };
        this.namespaceById[nsId] = undefined;
        this.nsNameById[nsId] = name;
        this.nsIdByName.set(name, nsId);

        return nsId;
    }

    private registerNamespace(header: NamespaceHeader, identifier: string): GirNamespace {
        const nsId = this.ensureNsId(header.name);

        const { typelibFile, ...library } = resolveNamespaceLibrary(
            identifier,
            header.girFile,
            header.sharedLibrary,
            () => (this.typelibPath ??= resolveTypelibPath(this.futureValue.v3UseGlitter)),
        );

        if (typelibFile !== undefined) {
            this.typelibFilesValue.push(typelibFile);
        }

        const shell = createNamespaceShell(header, nsId, library);
        this.namespaceById[nsId] = shell;
        this.namespacesByName.set(header.name, shell);

        return shell;
    }

    private namespaceFor(nsId: number): GirNamespace {
        const namespace = this.namespaceById[nsId];

        if (namespace === undefined) {
            throw new Error(`No namespace registered for type table id ${String(nsId)}`);
        }

        return namespace;
    }

    private typeTableFor(nsId: number): TypeTable {
        const typeTable = this.typeTables[nsId];

        if (typeTable === undefined) {
            throw new Error(`No type table for namespace id ${String(nsId)}`);
        }

        return typeTable;
    }

    private insertIntoTypeTable(
        typeTable: TypeTable,
        slot: { type: GirType | undefined; indexKey?: string; displayName?: string },
    ): number {
        const id = typeTable.types.length;
        typeTable.types.push(slot.type);
        typeTable.names.push(slot.displayName);

        if (slot.indexKey !== undefined) {
            typeTable.index.set(slot.indexKey, id);
        }

        return id;
    }

    private resolveTypeId(nsId: number, name: string, type: GirType | undefined): number {
        const typeTable = this.typeTableFor(nsId);
        const existing = typeTable.index.get(name);

        if (existing !== undefined) {
            return existing;
        }

        return this.insertIntoTypeTable(typeTable, { type, indexKey: name, displayName: name });
    }

    private addType(nsId: number, name: string, type: GirType): void {
        this.typeTableFor(nsId).types[this.resolveTypeId(nsId, name, type)] = type;
    }

    private findType(nsId: number, name: string): TypeId {
        return { nsId, id: this.resolveTypeId(nsId, name, undefined) };
    }

    private addAnonymousType(nsId: number, type: GirType): TypeId {
        const typeTable = this.typeTableFor(nsId);
        const id = this.insertIntoTypeTable(typeTable, { type });

        return { nsId, id };
    }

    private findTypeByName(currentNsId: number, name: string): TypeId {
        const [namespaceName, localName] = splitOptionalNamespace(name);
        const targetNsId = namespaceName === undefined ? currentNsId : this.ensureNsId(namespaceName);

        return this.findType(targetNsId, localName);
    }

    private parseContext(nsId: number, isVala: boolean): ParseContext {
        const context: ParseContext = {
            nsId,
            hasNullableReturns: this.futureValue.v3NullableReturns,
            hasExactOutputs: this.futureValue.v3ExactOutputTypes,
            hasExactHandlers: this.futureValue.v3ExactHandlerTypes,
            isVala,
            findType: (name) => this.findTypeByName(nsId, name),
            addPrimitive: (category) => this.addPrimitive(category),
            addVarargs: () => this.addVarargs(),
            addContainer: (type: CArrayType | ListType | HashTableType) => this.addAnonymousType(nsId, type),
            addAnonymousCallback: (node, owner) =>
                this.addAnonymousType(nsId, {
                    kind: "callback",
                    namespace: this.namespaceFor(nsId),
                    value: callbackFromNode(node, context, owner),
                }),
            typeFor: (ref) => this.typeFor(ref),
        };

        return context;
    }

    private addPrimitive(category: PrimitiveCategory): TypeId {
        return this.findOrAddContainer(`primitive:${category}`, { kind: "primitive", category });
    }

    private addVarargs(): TypeId {
        return this.findOrAddContainer("varargs", { kind: "varargs" });
    }

    private findOrAddContainer(key: string, type: GirType): TypeId {
        const typeTable = this.typeTableFor(INTERNAL_NS_ID);
        const existing = typeTable.index.get(key);

        if (existing !== undefined) {
            return { nsId: INTERNAL_NS_ID, id: existing };
        }

        const id = this.insertIntoTypeTable(typeTable, { type, indexKey: key });

        return { nsId: INTERNAL_NS_ID, id };
    }

    private addDeclarations(shell: GirNamespace): void {
        this.addClassDeclarations(shell);
        this.addValueDeclarations(shell);
    }

    private addClassDeclarations(shell: GirNamespace): void {
        const nsId = shell.id;

        for (const value of shell.classes) {
            this.addType(nsId, value.name, { kind: "class", namespace: shell, value });
        }

        for (const value of shell.interfaces) {
            this.addType(nsId, value.name, { kind: "interface", namespace: shell, value });
        }

        for (const value of shell.records) {
            this.addType(nsId, value.name, { kind: "record", namespace: shell, value });
        }
    }

    private addValueDeclarations(shell: GirNamespace): void {
        const nsId = shell.id;

        for (const value of shell.enums) {
            this.addType(nsId, value.name, { kind: "enum", namespace: shell, value });
        }

        for (const value of shell.callbacks) {
            this.addType(nsId, value.name, { kind: "callback", namespace: shell, value });
        }

        for (const alias of shell.aliases) {
            this.addType(nsId, alias.name, { kind: "alias", namespace: shell, value: alias });
        }
    }

    private processIdentifier(input: {
        requirement: Requirement;
        girPath: string[];
        seen: Map<string, Requirement>;
        queue: Requirement[];
        girFiles: string[];
        discovered: DiscoveredNamespace[];
    }): void {
        const { requirement, girPath, seen, queue, girFiles, discovered } = input;
        const { identifier, library } = requirement;
        const namespaceName = getNamespace(identifier);
        const reached = seen.get(namespaceName);

        if (reached !== undefined) {
            if (reached.identifier !== identifier) {
                throw new Error(
                    `${describeRequirement(requirement)}, but ${describeRequirement(reached)}: ` +
                        `the bindings can hold only one version of ${namespaceName}`,
                );
            }

            return;
        }

        seen.set(namespaceName, requirement);
        const path = locateGirFile(identifier, girPath);
        girFiles.push(path);
        const header = parseNamespaceHeader(readRepository(path), path);
        const shell = this.registerNamespace(header, identifier);
        discovered.push({ header, shell });

        for (const include of header.includes) {
            queue.push({ identifier: `${include.name}-${include.version}`, library });
        }
    }

    private discoverNamespaces(
        libraries: string[],
        girPath: string[],
    ): { discovered: DiscoveredNamespace[]; girFiles: string[] } {
        const queue: Requirement[] = libraries.map((library) => ({ identifier: library, library }));
        const seen: Map<string, Requirement> = new Map();
        const discovered: DiscoveredNamespace[] = [];
        const girFiles: string[] = [];

        while (queue.length > 0) {
            const requirement = queue.shift();

            if (requirement !== undefined) {
                this.processIdentifier({ requirement, girPath, seen, queue, girFiles, discovered });
            }
        }

        return { discovered, girFiles };
    }

    public get namespaces(): Map<string, GirNamespace> {
        return this.namespacesByName;
    }

    public get girFiles(): string[] {
        return this.girFilesValue;
    }

    public get future(): BindingFlags {
        return this.futureValue;
    }

    public get typelibFiles(): string[] {
        return this.typelibFilesValue;
    }

    typeFor(tid: TypeId): GirType | undefined {
        return this.typeTables[tid.nsId]?.types[tid.id];
    }

    nameFor(tid: TypeId):
        | {
              namespaceName: string;
              typeName: string;
          }
        | undefined {
        const typeName = this.typeTables[tid.nsId]?.names[tid.id];
        const namespaceName = this.nsNameById[tid.nsId];

        if (typeName === undefined || namespaceName === undefined) {
            return undefined;
        }

        return { namespaceName, typeName };
    }

    resolveType(currentNamespaceName: string, name: string): GirType | undefined {
        const currentNsId = this.nsIdByName.get(currentNamespaceName);

        if (currentNsId === undefined) {
            return undefined;
        }

        const [namespaceName, localName] = splitOptionalNamespace(name);
        const targetNsId = namespaceName === undefined ? currentNsId : this.nsIdByName.get(namespaceName);

        if (targetNsId === undefined) {
            return undefined;
        }

        const id = this.typeTableFor(targetNsId).index.get(localName);

        if (id === undefined) {
            return undefined;
        }

        return this.typeTableFor(targetNsId).types[id];
    }
}

export { BINDING_FLAGS, type BindingFlags, Library, resolveBindingFlags };
