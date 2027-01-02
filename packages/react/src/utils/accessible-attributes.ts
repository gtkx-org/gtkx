import * as Gtk from "@gtkx/gi/gtk";
import { type Descriptor, t } from "@gtkx/runtime/internal";

type AccessibleAttribute = { type: "boolean" | "double" | "int" | "list" | "object" | "string" } & (
    | { kind: "property"; id: Gtk.AccessibleProperty }
    | { kind: "relation"; id: Gtk.AccessibleRelation }
    | { kind: "state"; id: Gtk.AccessibleState }
);

type AccessibleAttributeValue = Gtk.Accessible | Gtk.Accessible[] | boolean | number | string;
type AccessibleCheck<V> = (accessible: Gtk.Accessible, id: number, expected: V) => string | null;

type AccessibleChecks = {
    double: AccessibleCheck<number>;
    int: AccessibleCheck<number>;
    object: AccessibleCheck<Gtk.Accessible | null>;
    string: AccessibleCheck<string | null>;
};

type RefAddress = (address: number) => Gtk.Accessible;

const PRINTED_ADDRESS = /(?<=<)0x[\da-f]+(?=>)/g;
const LOWEST_NUMBER = -Number.MAX_VALUE;

const TOKENS: Map<string, number> = new Map([
    ["undefined", -1],
    ["false", 0],
    ["true", 1],
    ["mixed", Gtk.AccessibleTristate.MIXED],
    ["grammar", Gtk.AccessibleInvalidState.GRAMMAR],
    ["spelling", Gtk.AccessibleInvalidState.SPELLING],
    ["none", Gtk.AccessibleAutocomplete.NONE],
    ["inline", Gtk.AccessibleAutocomplete.INLINE],
    ["list", Gtk.AccessibleAutocomplete.LIST],
    ["both", Gtk.AccessibleAutocomplete.BOTH],
    ["horizontal", Gtk.Orientation.HORIZONTAL],
    ["vertical", Gtk.Orientation.VERTICAL],
    ["ascending", Gtk.AccessibleSort.ASCENDING],
    ["descending", Gtk.AccessibleSort.DESCENDING],
    ["other", Gtk.AccessibleSort.OTHER],
]);

/**
 * GTK's comparisons of an accessible's attribute with an expected value. Each returns null when the two are equal
 * and the attribute's printed value otherwise. An accessible without an accessible context has no attributes to
 * compare, so check that the attribute is set first.
 */
const accessibleChecks: Record<AccessibleAttribute["kind"], AccessibleChecks> = {
    property: buildChecks("gtk_test_accessible_check_property"),
    relation: buildChecks("gtk_test_accessible_check_relation"),
    state: buildChecks("gtk_test_accessible_check_state"),
};

const refAddress = t.fn("libgobject-2.0.so.0", "g_object_ref", {
    args: [{ type: t.uint64 }],
    returns: t.object("full"),
}) as RefAddress;

function buildCheck<V>(symbol: string, type: Descriptor): AccessibleCheck<V> {
    return t.fn("libgtk-4.so.1", symbol, {
        args: [{ type: t.object("borrowed"), isRequired: true }, { type: t.int32 }, { type }],
        returns: t.string("full"),
        fixedArgCount: 2,
    }) as AccessibleCheck<V>;
}

function buildChecks(symbol: string): AccessibleChecks {
    return {
        double: buildCheck(symbol, t.float64),
        int: buildCheck(symbol, t.int32),
        object: buildCheck(symbol, t.object("borrowed")),
        string: buildCheck(symbol, t.string("borrowed")),
    };
}

const hasAttribute = (accessible: Gtk.Accessible, { kind, id }: AccessibleAttribute): boolean => {
    switch (kind) {
        case "property":
            return Gtk.testAccessibleHasProperty(accessible, id);
        case "relation":
            return Gtk.testAccessibleHasRelation(accessible, id);
        case "state":
            return Gtk.testAccessibleHasState(accessible, id);
    }
};

const readInt = (text: string | null): number => (text === null ? 0 : (TOKENS.get(text) ?? Number(text)));

const readTargets = (text: string | null): Gtk.Accessible[] =>
    [...(text ?? "").matchAll(PRINTED_ADDRESS)].map(([address]) => refAddress(Number(address)));

/** Returns the value GTK has for an accessible's attribute, or null when the attribute is unset. */
const readAccessibleAttribute = (
    accessible: Gtk.Accessible,
    attribute: AccessibleAttribute,
): AccessibleAttributeValue | null => {
    if (!hasAttribute(accessible, attribute)) {
        return null;
    }

    const { kind, id, type } = attribute;
    const checks = accessibleChecks[kind];

    switch (type) {
        case "boolean":
            return checks.int(accessible, id, 0) !== null;
        case "double":
            return Number(checks.double(accessible, id, LOWEST_NUMBER) ?? LOWEST_NUMBER);
        case "int":
            return readInt(checks.int(accessible, id, 0));
        case "list":
            return readTargets(checks.object(accessible, id, null));
        case "object":
            return readTargets(checks.object(accessible, id, null))[0] ?? null;
        case "string":
            return checks.string(accessible, id, null);
    }
};

export { accessibleChecks, readAccessibleAttribute, type AccessibleAttribute, type AccessibleAttributeValue };
