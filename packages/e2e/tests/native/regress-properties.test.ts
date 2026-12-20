import * as GIMarshallingTests from "@gtkx/gi/gimarshallingtests";
import * as GLib from "@gtkx/gi/glib";
import * as GObject from "@gtkx/gi/gobject";
import * as Regress from "@gtkx/gi/regress";
import { expect, test } from "vitest";
import { collectLogMessages } from "./helpers/log.js";

test("annotation no-op properties retain the values returned by native getters", () => {
    const object = new Regress.AnnotationObject({
        stringProperty: "initial",
        tabProperty: "initial",
    });
    object.stringProperty = "updated";
    object.tabProperty = "updated";
    expect(object.stringProperty).toBeNull();
    expect(object.tabProperty).toBeNull();
});

test("annotated pointer list properties copy their input and preserve aliases", () => {
    const values = ["first", "second"];
    const object = new Regress.TestObj({ listOld: values });
    values[0] = "changed";
    expect(object.listOld).toEqual(["first", "second"]);
    expect(object.list).toEqual(["first", "second"]);
    object.listOld = ["third"];
    expect(object.list).toEqual(["third"]);
    expect(GObject.getProperty(object, "listOld")).toEqual(["third"]);
    GObject.setProperty(object, "list", ["fourth"]);
    expect(object.listOld).toEqual(["fourth"]);
    object.list = ["fifth"];
    expect(object.listOld).toEqual(["fifth"]);
    GObject.setProperty(object, "list", null);
    expect(object.listOld).toBeNull();
});

// RegressTestObj's getter takes a reference to the table before g_value_set_boxed, for bindings that consume the
// one its (transfer container) annotation describes. A property read leaves the table to the GValue, so reading a set
// table would leak that reference.
test("hash table property aliases read no table until one is set, and take writes", () => {
    const object = new Regress.TestObj({});
    expect(object.hashTable).toBeNull();
    expect(object.hashTableOld).toBeNull();
    expect(GObject.getProperty(object, "hashTable")).toBeNull();
    object.hashTable = new Map([
        ["negative", -12],
        ["positive", 37],
    ]);
    object.hashTableOld = new Map([["replacement", 42]]);
});

test("the annotation-only pointer array property has no native implementation", () => {
    const object = new Regress.TestObj({});
    const warnings = collectLogMessages("", GLib.LogLevelFlags.LEVEL_WARNING, () => {
        object.pptrarray = ["first", "second"];
        expect(object.pptrarray).toBeNull();
    });
    expect(warnings).toHaveLength(2);
});

test.each([GIMarshallingTests.PropertiesObject, GIMarshallingTests.PropertiesAccessorsObject])(
    "%s constructors preserve custom boxed collections",
    (ObjectClass) => {
        const instance = new ObjectClass({ someBoxedGlist: [-2, 0, 5], someHashTable: new Map([[5, "five"]]) });
        expect(instance.someBoxedGlist).toEqual([-2, 0, 5]);
        expect(instance.someHashTable).toEqual(new Map([[5, "five"]]));
        expect(GObject.getProperty(instance, "someBoxedGlist")).toEqual([-2, 0, 5]);
        GObject.setProperty(instance, "someBoxedGlist", [9, -4]);
        expect(instance.someBoxedGlist).toEqual([9, -4]);
        expect(GObject.getProperty(instance, "someHashTable")).toEqual(new Map([[5, "five"]]));
        GObject.setProperty(instance, "someHashTable", null);
        expect(instance.someHashTable).toBeNull();
    },
);
