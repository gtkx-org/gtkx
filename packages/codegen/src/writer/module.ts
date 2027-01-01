import { privateName, pure } from "./emit.js";
import { ImportsBuilder } from "./imports.js";

type Declaration = {
    name: string;
    code: string;
    types?: string | undefined;
    owner?: string | undefined;
    isLocal?: boolean | undefined;
};

type DeclaredName = {
    name: string;
    head: string;
    spaces: string[];
};

const EXPORTED_DECLARATION = /^export (?:abstract )?(class|const|enum|function|interface|type) ([A-Za-z_$][\w$]*)/mu;
const LOCAL_DECLARATION = /^(?:declare )?(?:abstract )?(class|const|enum|interface) ([A-Za-z_$][\w$]*)/mu;

const SPACES_BY_KEYWORD: Map<string, string[]> = new Map([
    ["class", ["value", "type"]],
    ["const", ["value"]],
    ["enum", ["value", "type"]],
    ["function", ["value"]],
    ["interface", []],
    ["type", ["type"]],
]);

const getDeclaredName = (code: string, pattern: RegExp): DeclaredName | undefined => {
    const match = pattern.exec(code);
    const spaces = SPACES_BY_KEYWORD.get(match?.[1] ?? "");
    const name = match?.[2];

    return match === null || spaces === undefined || name === undefined ? undefined : { name, head: match[0], spaces };
};

const declaredNameText = (declared: DeclaredName | undefined): string =>
    declared === undefined ? "no name at all" : `'${declared.name}'`;

class ModuleBuilder {
    private bindings: string[] = [];
    private bindingNames: Set<string> = new Set();
    private hoistedDescriptors: Map<string, string> = new Map();
    private claimedSpaces: Map<string, string> = new Map();
    private declarations: Declaration[] = [];
    private declaredNames: Set<string> = new Set();
    private declaredTypes: Map<string, string> = new Map();
    public imports: ImportsBuilder = new ImportsBuilder();

    private claimSpace(declared: DeclaredName, space: string): void {
        const key = `${space} ${declared.name}`;
        const previous = this.claimedSpaces.get(key);

        if (previous !== undefined) {
            throw new Error(
                `The generated module declares '${declared.name}' twice in its ${space} space: ` +
                    `\`${previous}\` and \`${declared.head}\`. A module may declare each name once per declaration space.`,
            );
        }

        this.claimedSpaces.set(key, declared.head);
    }

    private claimDeclaredName(declaration: Declaration): void {
        const isLocal = declaration.isLocal === true;
        const declared = getDeclaredName(declaration.code, isLocal ? LOCAL_DECLARATION : EXPORTED_DECLARATION);
        const verb = isLocal ? "declares" : "exports";

        if (declared?.name !== declaration.name) {
            throw new Error(
                `The declaration recorded as '${declaration.name}' ${verb} ${declaredNameText(declared)}. ` +
                    `A declaration may only be recorded under the name its own code ${verb}.`,
            );
        }

        for (const space of declared.spaces) {
            this.claimSpace(declared, space);
        }
    }

    private claimTypeName(declaration: Declaration): void {
        const { name, owner } = declaration;

        if (owner === undefined) {
            return;
        }

        const previous = this.declaredTypes.get(name);

        if (previous !== undefined && previous !== owner) {
            throw new Error(
                `The generated type '${name}' is declared for both ${previous} and ${owner}. ` +
                    "Rename one of them, or drop the namespace from the configuration.",
            );
        }

        this.declaredTypes.set(name, owner);
    }

    appendBinding(code: string, name?: string): void {
        if (name !== undefined) {
            if (this.bindingNames.has(name)) {
                return;
            }

            this.bindingNames.add(name);
        }

        this.bindings.push(code);
    }

    hoistDescriptor(expression: string): string {
        const existing = this.hoistedDescriptors.get(expression);

        if (existing !== undefined) {
            return existing;
        }

        const name = privateName(`desc${String(this.hoistedDescriptors.size)}`);
        this.hoistedDescriptors.set(expression, name);
        this.appendBinding(`const ${name} = ${pure(expression)};`, name);

        return name;
    }

    appendDeclaration(declaration: Declaration): void {
        this.claimDeclaredName(declaration);
        this.claimTypeName(declaration);

        if (declaration.isLocal !== true) {
            this.declaredNames.add(declaration.name);
        }

        this.declarations.push(declaration);
    }

    private render(declarations: string[]): string {
        const sections: string[] = [];
        const importsBlock = this.imports.toSource();

        if (importsBlock.length > 0) {
            sections.push(importsBlock.trimEnd());
        }

        if (declarations.length > 0) {
            sections.push(declarations.join("\n\n"));
        }

        if (this.bindings.length > 0) {
            sections.push(this.bindings.join("\n\n"));
        }

        if (this.declaredNames.size === 0) {
            sections.push("export {};");
        }

        return `${sections.join("\n\n")}\n`;
    }

    toSource(): string {
        return this.render(this.declarations.map(({ code }) => code));
    }

    toDeclarationSource(): string {
        return this.render(this.declarations.map(({ code, types }) => types ?? code));
    }
}

export { type Declaration, ModuleBuilder };
