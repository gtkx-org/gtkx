import type { WrapperClass } from "@gtkx/runtime";
import { VariantType } from "@gtkx/gi/glib";
import {
    type $DBusNodeInfo,
    type DBusArgInfo,
    type DBusInterfaceInfo,
    DBusNodeInfo as GeneratedDBusNodeInfo,
} from "../gio.js";

type DBusNodeInfo = GeneratedDBusNodeInfo;

const { newForXml } = GeneratedDBusNodeInfo;

const argSignatures = (args: DBusArgInfo[] | null): (string | null)[] => (args ?? []).map((arg) => arg.signature);

const interfaceSignatures = (info: DBusInterfaceInfo): (string | null)[] => [
    ...(info.methods ?? []).flatMap((method) => [...argSignatures(method.inArgs), ...argSignatures(method.outArgs)]),
    ...(info.signals ?? []).flatMap((signal) => argSignatures(signal.args)),
    ...(info.properties ?? []).map((property) => property.signature),
];

const nodeSignatures = (node: DBusNodeInfo): (string | null)[] => [
    ...(node.interfaces ?? []).flatMap(interfaceSignatures),
    ...(node.nodes ?? []).flatMap(nodeSignatures),
];

const parseNodeInfo = (xmlData: string): DBusNodeInfo => {
    const node = newForXml(xmlData);

    const invalid = nodeSignatures(node).find(
        (signature) => signature === null || !VariantType.stringIsValid(signature),
    );

    if (invalid !== undefined) {
        throw new Error(`Invalid GVariant type string "${String(invalid)}" in D-Bus introspection XML`);
    }

    return node;
};

/** D-Bus introspection data, parsed only from XML whose argument and property types are valid. */
const DBusNodeInfo: WrapperClass<
    Omit<typeof $DBusNodeInfo, "newForXml">,
    DBusNodeInfo,
    abstract new () => DBusNodeInfo
> & {
    /**
     * Parses `xmlData` and returns a `GDBusNodeInfo` representing the data.
     *
     * The introspection XML must contain exactly one top-level `<node>` element.
     *
     * @param xmlData Valid D-Bus introspection XML.
     * @returns the introspection data `xmlData` describes
     * @throws A `GLib.Error` when GLib cannot parse `xmlData`, and an `Error` when `GLib.VariantType.stringIsValid`
     * rejects the type of an argument or property it declares.
     * @since 2.26
     */
    newForXml: (xmlData: string) => DBusNodeInfo;
} = Object.assign(GeneratedDBusNodeInfo, { newForXml: parseNodeInfo });

export { DBusNodeInfo };
