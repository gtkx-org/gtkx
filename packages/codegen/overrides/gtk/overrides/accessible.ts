import { type AnyClass, getInstanceType, type NativeInstance, typeName } from "@gtkx/runtime";
import { TYPE_BOOLEAN, TYPE_DOUBLE, TYPE_INT, TYPE_OBJECT, TYPE_STRING, Value } from "@gtkx/gi/gobject";
import {
    type Accessible,
    type AccessibleAnnouncementPriority,
    AccessibleList,
    AccessibleProperty,
    AccessibleRelation,
    AccessibleState,
} from "../gtk.js";

type AttributeValue = boolean | number | string | NativeInstance<Accessible> | readonly NativeInstance<Accessible>[];

declare module "../gtk.js" {
    interface Accessible {
        /**
         * Updates accessible properties. A plain value is stored as the `GObject.Value` type GTK reads for its
         * property: a string, a boolean, a number for an integer, enumeration or floating-point property. A
         * `GObject.Value` passes through unchanged.
         *
         * @param properties the properties to update
         * @param values one value for each property
         * @throws A `RangeError` if `properties` and `values` differ in length.
         * @example
         * slider.updateProperty(
         *     [Gtk.AccessibleProperty.VALUE_NOW, Gtk.AccessibleProperty.VALUE_TEXT],
         *     [5, "Five of ten"],
         * );
         */
        updateProperty(
            properties: readonly AccessibleProperty[] | Uint32Array,
            values: readonly (Value | AttributeValue)[],
        ): void;
        /**
         * Updates accessible relations. A plain value is stored as the `GObject.Value` type GTK reads for its
         * relation: an accessible for `ACTIVE_DESCENDANT`, an array of accessibles for a relation such as
         * `LABELLED_BY`, a number for a count or index, and a string for an index text. A `GObject.Value` passes
         * through unchanged.
         *
         * @param relations the relations to update
         * @param values one value for each relation
         * @throws A `RangeError` if `relations` and `values` differ in length.
         * @example
         * cell.updateRelation([Gtk.AccessibleRelation.LABELLED_BY, Gtk.AccessibleRelation.ROW_INDEX], [[header], 3]);
         */
        updateRelation(
            relations: readonly AccessibleRelation[] | Uint32Array,
            values: readonly (Value | AttributeValue)[],
        ): void;
        /**
         * Updates accessible states. A plain value is stored as the `GObject.Value` type GTK reads for its state:
         * a boolean for a state such as `SELECTED` or `BUSY`, and a `Gtk.AccessibleTristate` or
         * `Gtk.AccessibleInvalidState` member for `CHECKED`, `PRESSED` and `INVALID`. A `GObject.Value` passes
         * through unchanged.
         *
         * @param states the states to update
         * @param values one value for each state
         * @throws A `RangeError` if `states` and `values` differ in length.
         * @example
         * row.updateState([Gtk.AccessibleState.SELECTED, Gtk.AccessibleState.EXPANDED], [true, false]);
         */
        updateState(
            states: readonly AccessibleState[] | Uint32Array,
            values: readonly (Value | AttributeValue)[],
        ): void;
    }
}

type AccessibleLayer = Pick<Accessible, "announce" | "getAtContext"> & {
    updateProperty: (properties: readonly AccessibleProperty[] | Uint32Array, values: Value[]) => void;
    updateRelation: (relations: readonly AccessibleRelation[] | Uint32Array, values: Value[]) => void;
    updateState: (states: readonly AccessibleState[] | Uint32Array, values: Value[]) => void;
};

type AttributeType = "string" | "boolean" | "optionalBoolean" | "int" | "double" | "object" | "list";

const TEST_CONTEXT_TYPE_NAME = "GtkTestATContext";

const usesTestContext = (accessible: AccessibleLayer): boolean =>
    typeName(getInstanceType(accessible.getAtContext())) === TEST_CONTEXT_TYPE_NAME;

const propertyType = (property: AccessibleProperty): AttributeType => {
    switch (property) {
        case AccessibleProperty.DESCRIPTION:
        case AccessibleProperty.KEY_SHORTCUTS:
        case AccessibleProperty.LABEL:
        case AccessibleProperty.PLACEHOLDER:
        case AccessibleProperty.ROLE_DESCRIPTION:
        case AccessibleProperty.VALUE_TEXT:
        case AccessibleProperty.HELP_TEXT:
            return "string";
        case AccessibleProperty.HAS_POPUP:
        case AccessibleProperty.MODAL:
        case AccessibleProperty.MULTI_LINE:
        case AccessibleProperty.MULTI_SELECTABLE:
        case AccessibleProperty.READ_ONLY:
        case AccessibleProperty.REQUIRED:
            return "boolean";
        case AccessibleProperty.AUTOCOMPLETE:
        case AccessibleProperty.LEVEL:
        case AccessibleProperty.ORIENTATION:
        case AccessibleProperty.SORT:
            return "int";
        case AccessibleProperty.VALUE_MAX:
        case AccessibleProperty.VALUE_MIN:
        case AccessibleProperty.VALUE_NOW:
            return "double";
    }
};

const stateType = (state: AccessibleState): AttributeType => {
    switch (state) {
        case AccessibleState.BUSY:
        case AccessibleState.DISABLED:
        case AccessibleState.HIDDEN:
            return "boolean";
        case AccessibleState.EXPANDED:
        case AccessibleState.SELECTED:
        case AccessibleState.VISITED:
            return "optionalBoolean";
        case AccessibleState.CHECKED:
        case AccessibleState.INVALID:
        case AccessibleState.PRESSED:
            return "int";
    }
};

const relationType = (relation: AccessibleRelation): AttributeType => {
    switch (relation) {
        case AccessibleRelation.ACTIVE_DESCENDANT:
            return "object";
        case AccessibleRelation.COL_INDEX_TEXT:
        case AccessibleRelation.ROW_INDEX_TEXT:
            return "string";
        case AccessibleRelation.COL_COUNT:
        case AccessibleRelation.COL_INDEX:
        case AccessibleRelation.COL_SPAN:
        case AccessibleRelation.POS_IN_SET:
        case AccessibleRelation.ROW_COUNT:
        case AccessibleRelation.ROW_INDEX:
        case AccessibleRelation.ROW_SPAN:
        case AccessibleRelation.SET_SIZE:
            return "int";
        case AccessibleRelation.CONTROLS:
        case AccessibleRelation.DESCRIBED_BY:
        case AccessibleRelation.DETAILS:
        case AccessibleRelation.ERROR_MESSAGE:
        case AccessibleRelation.FLOW_TO:
        case AccessibleRelation.LABELLED_BY:
        case AccessibleRelation.OWNS:
        case AccessibleRelation.LABEL_FOR:
        case AccessibleRelation.DESCRIPTION_FOR:
        case AccessibleRelation.CONTROLLED_BY:
        case AccessibleRelation.DETAILS_FOR:
        case AccessibleRelation.ERROR_MESSAGE_FOR:
        case AccessibleRelation.FLOW_FROM:
            return "list";
    }
};

const initValue = (type: Parameters<Value["init"]>[0], populate: (value: Value) => void): Value => {
    const value = new Value();
    value.init(type);
    populate(value);

    return value;
};

const ENCODERS: Record<AttributeType, (plain: AttributeValue) => Value> = {
    string: (plain) => initValue(TYPE_STRING, (value) => value.setString(plain as string)),
    boolean: (plain) => initValue(TYPE_BOOLEAN, (value) => value.setBoolean(plain as boolean)),
    optionalBoolean: (plain) => initValue(TYPE_INT, (value) => value.setInt(Number(plain))),
    int: (plain) => initValue(TYPE_INT, (value) => value.setInt(plain as number)),
    double: (plain) => initValue(TYPE_DOUBLE, (value) => value.setDouble(plain as number)),
    object: (plain) => initValue(TYPE_OBJECT, (value) => value.setObject(plain as NativeInstance<Accessible>)),
    list: (plain) => {
        const list = AccessibleList.newFromList(plain as readonly NativeInstance<Accessible>[]);

        return initValue(AccessibleList, (value) => value.setBoxed(list));
    },
};

const encodeValues = <A extends number>(
    attributeType: (attribute: A) => AttributeType,
    attributes: ArrayLike<A>,
    values: readonly (Value | AttributeValue)[],
): Value[] =>
    values.map((value, index) => {
        const attribute = attributes[index];

        if (value instanceof Value) {
            return value;
        }

        if (attribute === undefined) {
            throw new RangeError(`An accessible attribute value at index ${String(index)} has no attribute`);
        }

        return ENCODERS[attributeType(attribute)](value);
    });

/**
 * Makes `announce` do nothing under GTK's test accessibility backend, the one `GTK_A11Y=test` selects
 * and GTKX's test environment uses, and announce as usual under every other backend. Makes
 * `updateProperty`, `updateRelation` and `updateState` store each plain value as the type GTK reads
 * for its attribute.
 *
 * @internal Called by the generated `Gtk.Accessible` mixin.
 */
function extendAccessible<T extends AnyClass<AccessibleLayer>>(layer: T): T {
    const { announce, updateProperty, updateRelation, updateState } = layer.prototype;

    /* TODO: Skip announcements under the test backend until a supported GTK implements them there, since
     * announcing through a realized test context, as a focused widget's is, calls a null function.
     * https://github.com/gtkx-org/gtkx/issues/1466
     */
    Object.defineProperty(layer.prototype, "announce", {
        value: function (this: AccessibleLayer, message: string, priority: AccessibleAnnouncementPriority): void {
            if (!usesTestContext(this)) {
                announce.call(this, message, priority);
            }
        },
        writable: true,
        configurable: true,
    });
    Object.defineProperties(layer.prototype, {
        updateProperty: {
            value: function (
                this: AccessibleLayer,
                properties: readonly AccessibleProperty[] | Uint32Array,
                values: readonly (Value | AttributeValue)[],
            ): void {
                updateProperty.call(this, properties, encodeValues(propertyType, properties, values));
            },
            writable: true,
            configurable: true,
        },
        updateRelation: {
            value: function (
                this: AccessibleLayer,
                relations: readonly AccessibleRelation[] | Uint32Array,
                values: readonly (Value | AttributeValue)[],
            ): void {
                updateRelation.call(this, relations, encodeValues(relationType, relations, values));
            },
            writable: true,
            configurable: true,
        },
        updateState: {
            value: function (
                this: AccessibleLayer,
                states: readonly AccessibleState[] | Uint32Array,
                values: readonly (Value | AttributeValue)[],
            ): void {
                updateState.call(this, states, encodeValues(stateType, states, values));
            },
            writable: true,
            configurable: true,
        },
    });

    return layer;
}

export { extendAccessible };
