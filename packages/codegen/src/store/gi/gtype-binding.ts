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

const GTYPE_MEMBER_NOTE = "GType the instance's class is registered under, stored on the prototype.";

const ENUM_GTYPE_NOTE =
    "GType the enumeration or flags type is registered under. Reading it registers the type, so " +
    "`GObject.typeFromName` finds the type afterwards.";

const gtypeTsType = (context: ModuleContext): string =>
    context.namespace.name === "GObject" ? context.qualify("GObject", "Type") : PRIMITIVE_TS_TYPE.gtype;

const gtypeParamTsType = (
    context: ModuleContext,
    instanceType = context.addRuntimeTypeImport("TypedClass"),
): string => {
    const anyClass = context.addRuntimeTypeImport("AnyClass");
    const typedEnum = context.addRuntimeTypeImport("TypedEnum");

    return `${gtypeTsType(context)} | ${anyClass}<${instanceType}> | ${typedEnum}`;
};

const gtypeMemberDeclaration = (context: ModuleContext): string =>
    `${renderJsDoc(undefined, GTYPE_MEMBER_NOTE, { links: context.docLinks })}declare __type__: ${gtypeTsType(context)};`;

const enumGtypeDeclaration = (context: ModuleContext): string =>
    `${renderJsDoc(undefined, ENUM_GTYPE_NOTE, { links: context.docLinks })}const __type__: ${gtypeTsType(context)};`;

const renderInternGtype = (context: ModuleContext, typeName: string): string =>
    `${context.addRuntimeImport("typeFromName")}(${sourceStringLiteral(typeName)})`;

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

    const resolveType = context.addRuntimeInternalImport("resolveType");

    return `${resolveType}(${sourceStringLiteral(gtype.library)}, ${sourceStringLiteral(gtype.typeFnName)})`;
};

export {
    enumGtypeDeclaration,
    gtypeTsType,
    gtypeParamTsType,
    gtypeMemberDeclaration,
    hasSourceGtype,
    renderSourceGtype,
};
