import { sourceStringLiteral } from "@gtkx/utils";
import type { ModuleContext } from "../../writer/context.js";
import { indent, joinArgs, privateName, renderBraced } from "../../writer/emit.js";

type FoldedClassOptions = {
    context: ModuleContext;
    className: string;
    doc: string;
    owner: string;
    localDeclaration: string;
    registrations: string[];
    implRef?: string | undefined;
    constructorDoc?: string | undefined;
    constructorParameters?: string | undefined;
};

const renderNameStatement = (className: string): string =>
    `globalThis.Object.defineProperty(${privateName(className)}, "name", ` +
    `{ value: ${sourceStringLiteral(className)}, configurable: true });`;

const renderConstructSignature = (
    className: string,
    constructorDoc: string,
    parameters = `...args: ConstructorParameters<typeof ${privateName(className)}>`,
): string => renderBraced(`${constructorDoc}new (${parameters}): ${className};`);

const declareFoldedClass = (options: FoldedClassOptions): void => {
    const {
        context,
        className,
        doc,
        owner,
        localDeclaration,
        registrations,
        implRef,
        constructorDoc,
        constructorParameters,
    } = options;

    const localName = privateName(className);

    context.module.appendDeclaration({
        name: localName,
        code: `${localDeclaration}\n\nexport type { ${localName} };`,
        isLocal: true,
    });

    const body = [renderNameStatement(className), ...registrations, `return ${localName};`]
        .map((statement) => indent(statement, 1))
        .join("\n");

    if (implRef === undefined) {
        context.declare({
            name: className,
            code: `export interface ${className} extends ${localName} {}`,
        });
    }

    const wrapperType = context.addRuntimeTypeImport(implRef === undefined ? "WrapperClass" : "InterfaceClass");

    const signature =
        constructorDoc === undefined
            ? undefined
            : renderConstructSignature(className, constructorDoc, constructorParameters);

    const constType = `${wrapperType}<${joinArgs([`typeof ${localName}`, className, implRef ?? signature])}>`;

    context.declare({
        name: className,
        code:
            `${doc}export const ${className}: ${constType} = ` +
            `/* @__PURE__ */ (() => {\n${body}\n})() as ${constType};`,
        owner,
    });
};

export { declareFoldedClass };
