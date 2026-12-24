import * as GObject from "@gtkx/gi/gobject";
import { registerClass } from "@gtkx/runtime";
import { expect, test } from "vitest";

const titles: WeakMap<object, string> = new WeakMap();

const Note = registerClass(
    class RegisteredPropertiesNote extends GObject.Object {
        declare count: number;
        declare readonly key: string;

        get title(): string {
            return titles.get(this) ?? "";
        }

        set title(value: string) {
            titles.set(this, value);
        }

        get broken(): string {
            throw new RangeError("the broken property cannot be read");
        }
    },
    {
        typeName: "GtkxRuntimeRegisteredPropertiesNote",
        properties: {
            title: GObject.paramSpecString("title", null, null, "", GObject.ParamFlags.READWRITE),
            count: GObject.paramSpecInt("count", null, null, 0, 100, 0, GObject.ParamFlags.READWRITE),
            key: GObject.paramSpecString(
                "key",
                null,
                null,
                "",
                GObject.ParamFlags.READWRITE | GObject.ParamFlags.CONSTRUCT_ONLY,
            ),
            broken: GObject.paramSpecString("broken", null, null, "", GObject.ParamFlags.READABLE),
        },
    },
);

test("native reads and writes of registered properties reach the class's accessors and storage", () => {
    const note = new Note();

    GObject.setProperty(note, "title", "groceries");
    GObject.setProperty(note, "count", 3);

    expect(note.title).toBe("groceries");
    expect(note.count).toBe(3);
    expect(GObject.getProperty(note, "title")).toBe("groceries");
    expect(GObject.getProperty(note, "count")).toBe(3);
});

test("a native write of a registered property notifies once", () => {
    const note = new Note();
    const counts: number[] = [];
    note.on("notify::count", () => {
        counts.push(note.count);
    });

    GObject.setProperty(note, "count", 7);

    expect(counts).toEqual([7]);
});

test("construct-time values of registered properties reach the class", () => {
    const note = new Note({ key: "first", title: "chores" });

    expect(note.key).toBe("first");
    expect(note.title).toBe("chores");
    expect(GObject.getProperty(note, "key")).toBe("first");
});

test("a getter that throws fails the native read of its property", () => {
    const note = new Note();

    expect(() => GObject.getProperty(note, "broken")).toThrow();
});

test("declaring a ParamSpec that another class installed throws a TypeError", () => {
    const label = GObject.paramSpecString("label", null, null, "", GObject.ParamFlags.READWRITE);
    registerClass(class extends GObject.Object {}, { typeName: "GtkxRuntimeLabelOwner", properties: { label } });

    expect(() =>
        registerClass(class extends GObject.Object {}, { typeName: "GtkxRuntimeLabelBorrower", properties: { label } }),
    ).toThrow(TypeError);
});

test("declaring one property under two keys throws a TypeError", () => {
    const newSpec = () => GObject.paramSpecString("full-name", null, null, "", GObject.ParamFlags.READWRITE);

    expect(() =>
        registerClass(class extends GObject.Object {}, {
            typeName: "GtkxRuntimeRepeatedProperty",
            properties: { fullName: newSpec(), "full-name": newSpec() },
        }),
    ).toThrow(TypeError);
});
