import type { ParseContext } from "./type-id.js";
import { documentedFromNode, type GirAnnotations } from "./annotations.js";
import { collectFields, type GirField } from "./field.js";
import {
    applyCallableOverrides,
    applyStringLengthOverrides,
    functionFromNode,
    type GirFunction,
    methodFromNode,
} from "./function.js";
import { type GirCallable, parseCallable } from "./parameter.js";
import { attr, getChildren, GIR_CONSTRUCTOR_TAG, isAttrTrue, type RawNode } from "./parse.js";
import { type GirProperty, propertyFromNode } from "./property.js";

type GirVirtualMethod = GirCallable & {
    invoker: string | undefined;
};

type GirSignal = GirCallable & {
    isDetailed: boolean;
};

type GirClass = {
    name: string;
    doc: string | undefined;
    annotations: GirAnnotations;
    cType: string | undefined;
    parent: string | undefined;
    glibTypeName: string | undefined;
    glibGetType: string | undefined;
    glibTypeStruct: string | undefined;
    glibRefFunc: string | undefined;
    glibUnrefFunc: string | undefined;
    fundamental: boolean;
    isAbstract: boolean;
    isInstanceless: boolean;
    isInterface: boolean;
    introspectable: boolean;
    implements: string[];
    prerequisites: string[];
    fields: GirField[];
    methods: GirFunction[];
    constructors: GirFunction[];
    functions: GirFunction[];
    properties: GirProperty[];
    signals: GirSignal[];
    vfuncs: GirVirtualMethod[];
};

/** The C type of a class's or interface's type struct, such as `GtkWidgetClass`, which names its virtual methods. */
const typeStructCType = (node: RawNode): string => {
    const name = attr(node, "name") ?? "";
    const cType = attr(node, "c:type") ?? "";

    return `${cType.slice(0, cType.length - name.length)}${attr(node, "glib:type-struct") ?? ""}`;
};

const virtualMethodsFromNode = (node: RawNode, context: ParseContext): GirVirtualMethod[] =>
    getChildren(node, "virtual-method").map((vfunc) => {
        const callable = parseCallable(vfunc, context);
        applyCallableOverrides(`${typeStructCType(node)}.${callable.name}`, callable, vfunc, context);

        return { ...callable, invoker: attr(vfunc, "invoker") };
    });

const signalsFromNode = (node: RawNode, context: ParseContext): GirSignal[] =>
    getChildren(node, "glib:signal").map((signal) => {
        const callable = parseCallable(signal, context);
        applyStringLengthOverrides(`${attr(node, "c:type") ?? ""}::${callable.name}`, callable.parameters);

        return { ...callable, isDetailed: isAttrTrue(signal, "detailed") };
    });

/** The fields of a class's instance struct, read-only as GJS reads the fields of an instance. */
const instanceFieldsFromNode = (node: RawNode, context: ParseContext): GirField[] =>
    collectFields(node, context, attr(node, "c:type")).map((field) => ({ ...field, writable: false }));

const classFromNode = (node: RawNode, isInterface: boolean, context: ParseContext): GirClass => {
    const methods = getChildren(node, "method").map((method) =>
        methodFromNode(method, attr(node, "name") ?? "", context),
    );

    return {
        ...documentedFromNode(node),
        cType: attr(node, "c:type"),
        parent: attr(node, "parent"),
        glibTypeName: attr(node, "glib:type-name"),
        glibGetType: attr(node, "glib:get-type"),
        glibTypeStruct: attr(node, "glib:type-struct"),
        glibRefFunc: attr(node, "glib:ref-func"),
        glibUnrefFunc: attr(node, "glib:unref-func"),
        fundamental: isAttrTrue(node, "glib:fundamental"),
        isAbstract: isAttrTrue(node, "abstract"),
        isInstanceless: false,
        isInterface,
        introspectable: isAttrTrue(node, "introspectable", true),
        implements: getChildren(node, "implements")
            .map((implement) => attr(implement, "name"))
            .filter((name): name is string => name !== undefined),
        prerequisites: getChildren(node, "prerequisite")
            .map((prerequisite) => attr(prerequisite, "name"))
            .filter((name): name is string => name !== undefined),
        fields: instanceFieldsFromNode(node, context),
        methods,
        constructors: getChildren(node, GIR_CONSTRUCTOR_TAG).map((ctor) => functionFromNode(ctor, context)),
        functions: getChildren(node, "function").map((fn) => functionFromNode(fn, context)),
        properties: getChildren(node, "property").map((property) => propertyFromNode(property, context, methods)),
        signals: signalsFromNode(node, context),
        vfuncs: virtualMethodsFromNode(node, context),
    };
};

export { classFromNode, type GirClass, type GirSignal, type GirVirtualMethod };
