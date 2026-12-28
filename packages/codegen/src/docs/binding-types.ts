import { sanitizeTypeIdentifier } from "@gtkx/utils";
import ts from "typescript";
import type { GirClass } from "../gir/class.js";
import type { GirRecord } from "../gir/record.js";
import { renderConstructorPropsInterface } from "../store/gi/constructor-props.js";
import { renderInterfaceImplDeclaration } from "../store/gi/interface.js";
import { renderInterfacePropertyDeclarations, renderPropertyDeclarations } from "../store/gi/properties.js";
import { renderRecordConstructorPropsInterface } from "../store/gi/record-constructor.js";
import { renderSignalDeclarations } from "../store/gi/signal.js";
import { isConstructibleRecord } from "../store/gi/value-marshalable.js";
import type { ModuleContext } from "../writer/context.js";
import type { Declaration } from "../writer/module.js";
import { type DocComment, nodeDocComment } from "./doc-comment.js";

type BindingTypeOwner = { kind: "class" | "interface"; klass: GirClass } | { kind: "record"; record: GirRecord };

type BindingType = DocComment & { name: string; declaration: string };

const PRINTER = ts.createPrinter({ removeComments: true });

const parseTypes = ({ code }: Declaration): BindingType[] => {
    const source = ts.createSourceFile("types.ts", code, ts.ScriptTarget.ESNext, true);

    return source.statements
        .filter((statement) => ts.isInterfaceDeclaration(statement) || ts.isTypeAliasDeclaration(statement))
        .map((statement) => ({
            name: statement.name.text,
            ...nodeDocComment([statement]),
            declaration: PRINTER.printNode(ts.EmitHint.Unspecified, statement, source).replace(/^export /, ""),
        }));
};

const classTypes = (context: ModuleContext, klass: GirClass, className: string): Declaration[] => [
    { name: `${className}ConstructorProps`, code: renderConstructorPropsInterface(context, klass, className) },
    ...renderPropertyDeclarations(context, klass, className),
    ...renderSignalDeclarations(context, klass, className, false),
];

const interfaceTypes = (context: ModuleContext, iface: GirClass, className: string): Declaration[] => {
    const impl = renderInterfaceImplDeclaration(context, iface, className);

    return [
        ...(impl === undefined ? [] : [impl]),
        ...renderInterfacePropertyDeclarations(context, iface, className),
        ...renderSignalDeclarations(context, iface, className, true),
    ];
};

const recordTypes = (context: ModuleContext, record: GirRecord, className: string): Declaration[] =>
    isConstructibleRecord(context, context.namespace.name, record)
        ? [
              {
                  name: `${className}ConstructorProps`,
                  code: renderRecordConstructorPropsInterface(context, record, className),
              },
          ]
        : [];

const ownerTypes = (context: ModuleContext, owner: BindingTypeOwner, className: string): Declaration[] => {
    switch (owner.kind) {
        case "class": {
            return classTypes(context, owner.klass, className);
        }
        case "interface": {
            return interfaceTypes(context, owner.klass, className);
        }
        case "record": {
            return recordTypes(context, owner.record, className);
        }
    }
};

const bindingTypesFor = (context: ModuleContext, owner: BindingTypeOwner): BindingType[] => {
    const className = sanitizeTypeIdentifier(owner.kind === "record" ? owner.record.name : owner.klass.name);

    return ownerTypes(context, owner, className)
        .filter((declaration) => declaration.name !== className)
        .flatMap(parseTypes);
};

export { bindingTypesFor };
