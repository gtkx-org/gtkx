import * as Gio from "@gtkx/gi/gio";
import * as GLib from "@gtkx/gi/glib";
import { expect, test } from "vitest";

const INVALID_TYPE_STRINGS = ["(", ")", "{", "a(", "zz", "a", "{vs}", ""];

const VALID_TYPES = { inArg: "s", outArg: "a{sv}", signalArg: "u", property: "u", childProperty: "as" };

const introspection = (types: typeof VALID_TYPES): string => `<node>
  <interface name="org.gtkx.Probe">
    <method name="Run"><arg type="${types.inArg}" direction="in"/><arg type="${types.outArg}" direction="out"/></method>
    <signal name="Ran"><arg type="${types.signalArg}"/></signal>
    <property name="Count" type="${types.property}" access="read"/>
  </interface>
  <node name="child">
    <interface name="org.gtkx.Child"><property name="Value" type="${types.childProperty}" access="readwrite"/></interface>
  </node>
</node>`;

test("variant types build from valid type strings", () => {
    expect(GLib.VariantType.new("a{sv}").dupString()).toBe("a{sv}");
    expect(new GLib.VariantType("(ms*)").dupString()).toBe("(ms*)");
});

test.each(INVALID_TYPE_STRINGS)("variant types refuse the invalid type string %j", (typeString) => {
    expect(() => GLib.VariantType.new(typeString)).toThrow(Error);
    expect(() => new GLib.VariantType(typeString)).toThrow(Error);
});

test("D-Bus introspection data parses when every argument and property type is valid", () => {
    const node = Gio.DBusNodeInfo.newForXml(introspection(VALID_TYPES));

    expect(node.lookupInterface("org.gtkx.Probe")?.lookupMethod("Run")?.outArgs?.[0]?.signature).toBe("a{sv}");
    expect(node.nodes?.[0]?.lookupInterface("org.gtkx.Child")?.lookupProperty("Value")?.signature).toBe("as");
});

test.each(Object.keys(VALID_TYPES))("D-Bus introspection data refuses an invalid type in its %s", (place) => {
    expect(() => Gio.DBusNodeInfo.newForXml(introspection({ ...VALID_TYPES, [place]: "(" }))).toThrow(Error);
});

test.each(INVALID_TYPE_STRINGS)("D-Bus introspection data refuses the invalid type %j", (type) => {
    expect(() => Gio.DBusNodeInfo.newForXml(introspection({ ...VALID_TYPES, outArg: type }))).toThrow(Error);
});
