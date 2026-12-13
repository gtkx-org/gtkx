import { sourceStringLiteral } from "@gtkx/utils";
import type { ModuleContext } from "../../writer/context.js";
import { type GirNamespace, getSharedLibrary } from "../../gir/namespace.js";
import { PRIMITIVE_TS_TYPE } from "../../gir/primitives.js";
import { renderJsDoc } from "../../writer/doc.js";

type TypeSource = {
    glibGetType: string | undefined;
    glibTypeName: string | undefined;
};

type GtypeSource = { typeName: string } | { library: string; typeFnName: string };

const GTYPE_MEMBER_NOTE = "GType the instance's class is registered under, carried on the prototype.";

const gtypeTsType = (context: ModuleContext): string =>
    context.namespace.name === "GObject" ? context.qualify("GObject", "Type") : PRIMITIVE_TS_TYPE.gtype;

/** The type of a GType parameter: a GType, a typed enumeration, or a class whose instances are `instanceType`. */
const gtypeParamTsType = (
    context: ModuleContext,
    instanceType = context.addRuntimeTypeImport("TypedClass"),
): string => {
    context.addRuntimeTypeImport("AnyClass");
    const typedEnum = context.addRuntimeTypeImport("TypedEnum");

    return `${gtypeTsType(context)} | AnyClass<${instanceType}> | ${typedEnum}`;
};

const gtypeMemberDeclaration = (context: ModuleContext): string =>
    `${renderJsDoc(undefined, GTYPE_MEMBER_NOTE, { links: context.docLinks })}declare __type__: ${gtypeTsType(context)};`;

const renderInternGtype = (context: ModuleContext, typeName: string): string => {
    if (context.namespace.name !== "GObject") {
        context.addRuntimeImport("typeFromName");

        return `typeFromName(${sourceStringLiteral(typeName)})`;
    }

    context.module.imports.addNamed("@gtkx/runtime", "typeFromName", false, "runtimeTypeFromName");

    return `runtimeTypeFromName(${sourceStringLiteral(typeName)})`;
};

const gtypeSource = (namespace: GirNamespace, source: TypeSource): GtypeSource | undefined => {
    const { glibGetType, glibTypeName } = source;

    if (namespace.name === "GLib" && glibGetType === "g_match_info_get_type") {
        return { typeName: "GtkxMatchInfo" };
    }

    if (glibGetType === undefined) {
        return undefined;
    }

    if (glibGetType === "intern") {
        return glibTypeName === undefined ? undefined : { typeName: glibTypeName };
    }

    const library = getSharedLibrary(namespace);

    return library === undefined ? undefined : { library, typeFnName: glibGetType };
};

/** Whether the module of a type's namespace registers the type's GType, as `renderSourceGtype` renders it. */
const hasSourceGtype = (namespace: GirNamespace, source: TypeSource): boolean =>
    gtypeSource(namespace, source) !== undefined;

const renderSourceGtype = (context: ModuleContext, source: TypeSource): string | undefined => {
    const gtype = gtypeSource(context.namespace, source);

    if (gtype === undefined) {
        return undefined;
    }

    if ("typeName" in gtype) {
        return renderInternGtype(context, gtype.typeName);
    }

    context.addRuntimeInternalImport("resolveType");

    return `resolveType(${sourceStringLiteral(gtype.library)}, ${sourceStringLiteral(gtype.typeFnName)})`;
};

export { gtypeTsType, gtypeParamTsType, gtypeMemberDeclaration, hasSourceGtype, renderSourceGtype };
