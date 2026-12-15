import runtimeManifest from "@gtkx/runtime/package.json" with { type: "json" };
import { resolveExecutable } from "@gtkx/utils";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, expect, test } from "vitest";
import { resolveGirPath, runCodegen } from "../../../codegen/src/index.js";

const directory = mkdtempSync(join(tmpdir(), "gtkx-checked-types-"));
const library = join(directory, "libgtkx-checked-types.so");
const compileFlags = execFileSync(resolveExecutable("pkg-config"), ["--cflags", "--libs", "gobject-2.0"], {
    encoding: "utf8",
})
    .trim()
    .split(/\s+/);
execFileSync(resolveExecutable("gcc"), [
    "-shared",
    "-fPIC",
    "-fsanitize=address",
    "-Wall",
    "-Wextra",
    "-Werror",
    join(import.meta.dirname, "fixtures/checked-types.c"),
    "-o",
    library,
    ...compileFlags,
]);
const intField = (name: string) => `<field name="${name}" writable="1"><type name="gint" c:type="gint"/></field>`;
const intReturn = '<return-value transfer-ownership="none"><type name="gint" c:type="gint"/></return-value>';
const voidReturn = '<return-value transfer-ownership="none"><type name="none" c:type="void"/></return-value>';
const recordFunction = (name: string, record: string) =>
    `<function name="${name}" c:identifier="gtkx_checked_${name}">
       ${intReturn}
       <parameters>
         <parameter name="record" transfer-ownership="none"><type name="${record}" c:type="const GtkxChecked${record}*"/></parameter>
       </parameters>
     </function>`;
const callbackRunner = (name: string, callback: string, returns: string) =>
    `<function name="${name}" c:identifier="gtkx_checked_${name}">
       ${returns}
       <parameters>
         <parameter name="callback" transfer-ownership="none" scope="call" closure="1"><type name="${callback}" c:type="gpointer"/></parameter>
         <parameter name="user_data" transfer-ownership="none" nullable="1" allow-none="1"><type name="gpointer" c:type="gpointer"/></parameter>
       </parameters>
     </function>`;
const tableFunction = (name: string, transfer: string, key: string, value: string) =>
    `<function name="${name}" c:identifier="gtkx_checked_${name}">
       ${intReturn}
       <parameters>
         <parameter name="table" transfer-ownership="${transfer}">
           <type name="GLib.HashTable" c:type="GHashTable*"><type name="${key}"/><type name="${value}"/></type>
         </parameter>
       </parameters>
     </function>`;
const userData =
    '<parameter name="user_data" transfer-ownership="none" closure="0"><type name="gpointer" c:type="gpointer"/></parameter>';
writeFileSync(
    join(directory, "GtkxChecked-1.0.gir"),
    `<?xml version="1.0"?>
     <repository version="1.2" xmlns="http://www.gtk.org/introspection/core/1.0"
       xmlns:c="http://www.gtk.org/introspection/c/1.0" xmlns:glib="http://www.gtk.org/introspection/glib/1.0">
       <include name="GObject" version="2.0"/>
       <namespace name="GtkxChecked" version="1.0" shared-library="${library}" c:identifier-prefixes="GtkxChecked"
         c:symbol-prefixes="gtkx_checked">
         <record name="Pair" c:type="GtkxCheckedPair">${intField("first")}${intField("second")}</record>
         <record name="Quad" c:type="GtkxCheckedQuad">${intField("a")}${intField("b")}${intField("c")}${intField("d")}</record>
         <record name="Span" c:type="GtkxCheckedSpan" glib:type-name="GtkxCheckedSpan"
           glib:get-type="gtkx_checked_span_get_type">${intField("start")}${intField("end")}</record>
         <record name="Frame" c:type="GtkxCheckedFrame" glib:type-name="GtkxCheckedFrame"
           glib:get-type="gtkx_checked_frame_get_type">${intField("a")}${intField("b")}${intField("c")}${intField("d")}</record>
         <record name="Holder" c:type="GtkxCheckedHolder">
           <field name="span" writable="1"><type name="Span" c:type="GtkxCheckedSpan"/></field>
           <field name="pair" writable="1"><type name="Pair" c:type="GtkxCheckedPair"/></field>
         </record>
         <class name="Item" c:type="GtkxCheckedItem" parent="GObject.Object" glib:type-name="GtkxCheckedItem"
           glib:get-type="gtkx_checked_item_get_type" glib:type-struct="ItemClass">
           <constructor name="new" c:identifier="gtkx_checked_item_new">
             <return-value transfer-ownership="full"><type name="Item" c:type="GtkxCheckedItem*"/></return-value>
           </constructor>
           <method name="is_item" c:identifier="gtkx_checked_item_is_item">
             <return-value transfer-ownership="none"><type name="gboolean" c:type="gboolean"/></return-value>
             <parameters>
               <instance-parameter name="self" transfer-ownership="none"><type name="Item" c:type="GtkxCheckedItem*"/></instance-parameter>
             </parameters>
           </method>
         </class>
         <record name="ItemClass" c:type="GtkxCheckedItemClass" glib:is-gtype-struct-for="Item">
           <field name="parent_class"><type name="GObject.ObjectClass" c:type="GObjectClass"/></field>
         </record>
         <callback name="ItemFactory" c:type="GtkxCheckedItemFactory">
           <return-value transfer-ownership="full" nullable="1"><type name="Item" c:type="GtkxCheckedItem*"/></return-value>
           <parameters>${userData}</parameters>
         </callback>
         <callback name="QuadFactory" c:type="GtkxCheckedQuadFactory">
           <return-value transfer-ownership="none" nullable="1"><type name="Quad" c:type="const GtkxCheckedQuad*"/></return-value>
           <parameters>${userData}</parameters>
         </callback>
         <callback name="ItemFiller" c:type="GtkxCheckedItemFiller">
           ${voidReturn}
           <parameters>
             <parameter name="item" direction="out" caller-allocates="0" transfer-ownership="full" nullable="1">
               <type name="Item" c:type="GtkxCheckedItem**"/>
             </parameter>
             ${userData.replace('closure="0"', 'closure="1"')}
           </parameters>
         </callback>
         <callback name="ItemListFactory" c:type="GtkxCheckedItemListFactory">
           <return-value transfer-ownership="full" nullable="1">
             <type name="GLib.List" c:type="GList*"><type name="Item"/></type>
           </return-value>
           <parameters>${userData}</parameters>
         </callback>
         ${recordFunction("pair_sum", "Pair")}
         ${recordFunction("quad_sum", "Quad")}
         ${recordFunction("span_length", "Span")}
         ${recordFunction("frame_sum", "Frame")}
         ${callbackRunner("run_item_factory", "ItemFactory", voidReturn)}
         ${callbackRunner("run_quad_factory", "QuadFactory", intReturn)}
         ${callbackRunner("run_item_filler", "ItemFiller", voidReturn)}
         ${callbackRunner("run_item_list_factory", "ItemListFactory", intReturn)}
         <function name="received_null" c:identifier="gtkx_checked_received_null">
           <return-value transfer-ownership="none"><type name="gboolean" c:type="gboolean"/></return-value>
         </function>
         ${tableFunction("take_pair_values", "full", "utf8", "Pair")}
       </namespace>
     </repository>`,
);
const linkDir = join(directory, "link");
await runCodegen({
    libraries: ["GtkxChecked-1.0"],
    girPath: resolveGirPath([directory], directory),
    gi: { storeDir: join(directory, "store"), linkDir, version: runtimeManifest.version },
});
type Fields = Record<string, number>;
type RecordClass<T> = new (fields?: Fields) => T;
type Pair = { first: number; second: number };
type Quad = { a: number; b: number; c: number; d: number };
type Span = { start: number; end: number };
type Holder = { span: unknown; pair: unknown };
const GtkxChecked = (await import(join(linkDir, "gtkxchecked", "index.js"))) as {
    Pair: RecordClass<Pair>;
    Quad: RecordClass<Quad>;
    Span: RecordClass<Span>;
    Frame: RecordClass<Quad>;
    Holder: new () => Holder;
    Item: { new: () => { isItem: () => boolean } };
    pairSum: (record: unknown) => number;
    quadSum: (record: unknown) => number;
    spanLength: (record: unknown) => number;
    frameSum: (record: unknown) => number;
    runItemFactory: (factory: () => unknown) => void;
    runQuadFactory: (factory: () => unknown) => number;
    runItemFiller: (filler: () => unknown) => void;
    runItemListFactory: (factory: () => unknown) => number;
    receivedNull: () => boolean;
    takePairValues: (table: Map<unknown, unknown>) => number;
};
const GObject = (await import(join(linkDir, "gobject", "index.js"))) as { Object: new () => object };
afterAll(() => rmSync(directory, { recursive: true, force: true }));

test("a record argument of another record type throws a TypeError", () => {
    const pair = new GtkxChecked.Pair({ first: 1, second: 2 });
    const span = new GtkxChecked.Span({ start: 1, end: 4 });

    expect(() => GtkxChecked.quadSum(pair)).toThrow(TypeError);
    expect(() => GtkxChecked.quadSum(span)).toThrow(TypeError);
    expect(() => GtkxChecked.frameSum(span)).toThrow(TypeError);
    expect(() => GtkxChecked.frameSum(pair)).toThrow(TypeError);
    expect(() => GtkxChecked.spanLength(pair)).toThrow(TypeError);
    expect(() => GtkxChecked.pairSum(span)).toThrow(TypeError);
});

test("a record read from a field of another record passes only where its own type is expected", () => {
    const holder = new GtkxChecked.Holder();
    holder.span = new GtkxChecked.Span({ start: 2, end: 7 });
    holder.pair = new GtkxChecked.Pair({ first: 3, second: 4 });

    expect(GtkxChecked.spanLength(holder.span)).toBe(5);
    expect(GtkxChecked.pairSum(holder.pair)).toBe(7);
    expect(() => GtkxChecked.quadSum(holder.pair)).toThrow(TypeError);
    expect(() => GtkxChecked.frameSum(holder.span)).toThrow(TypeError);
    expect(() => GtkxChecked.Item.new().isItem.call(holder.pair)).toThrow(TypeError);
});

test("a record field set to a record of another type throws a TypeError and keeps its value", () => {
    const holder = new GtkxChecked.Holder();
    holder.span = new GtkxChecked.Span({ start: 2, end: 7 });
    holder.pair = new GtkxChecked.Pair({ first: 3, second: 4 });

    expect(() => {
        holder.pair = new GtkxChecked.Span({ start: 10, end: 20 });
    }).toThrow(TypeError);
    expect(() => {
        holder.span = new GtkxChecked.Pair({ first: 10, second: 20 });
    }).toThrow(TypeError);
    expect(GtkxChecked.pairSum(holder.pair)).toBe(7);
    expect(GtkxChecked.spanLength(holder.span)).toBe(5);
});

test("records of the expected type pass as arguments", () => {
    expect(GtkxChecked.pairSum(new GtkxChecked.Pair({ first: 1, second: 2 }))).toBe(3);
    expect(GtkxChecked.quadSum(new GtkxChecked.Quad({ a: 1, b: 2, c: 3, d: 4 }))).toBe(10);
    expect(GtkxChecked.spanLength(new GtkxChecked.Span({ start: 1, end: 4 }))).toBe(3);
    expect(GtkxChecked.frameSum(new GtkxChecked.Frame({ a: 1, b: 2, c: 3, d: 4 }))).toBe(10);
});

test("a callback that returns an object of another class throws a TypeError and its caller receives null", () => {
    expect(() => {
        GtkxChecked.runItemFactory(() => new GObject.Object());
    }).toThrow(TypeError);
    expect(GtkxChecked.receivedNull()).toBe(true);

    GtkxChecked.runItemFactory(() => GtkxChecked.Item.new());
    expect(GtkxChecked.receivedNull()).toBe(false);
});

test("a callback that returns a record of another type throws a TypeError and its caller receives null", () => {
    const pair = new GtkxChecked.Pair({ first: 1, second: 2 });
    const quad = new GtkxChecked.Quad({ a: 1, b: 2, c: 3, d: 4 });

    expect(() => GtkxChecked.runQuadFactory(() => pair)).toThrow(TypeError);
    expect(GtkxChecked.receivedNull()).toBe(true);
    expect(() => GtkxChecked.runQuadFactory(() => GtkxChecked.Item.new())).toThrow(TypeError);
    expect(GtkxChecked.receivedNull()).toBe(true);

    expect(GtkxChecked.runQuadFactory(() => quad)).toBe(10);
});

test("a callback that fills an output argument with an object of another class throws a TypeError", () => {
    expect(() => {
        GtkxChecked.runItemFiller(() => new GObject.Object());
    }).toThrow(TypeError);
    expect(GtkxChecked.receivedNull()).toBe(true);

    GtkxChecked.runItemFiller(() => GtkxChecked.Item.new());
    expect(GtkxChecked.receivedNull()).toBe(false);
});

test("a callback that returns a list holding an object of another class throws a TypeError and its caller receives null", () => {
    expect(() => GtkxChecked.runItemListFactory(() => [GtkxChecked.Item.new(), new GObject.Object()])).toThrow(
        TypeError,
    );
    expect(GtkxChecked.receivedNull()).toBe(true);

    expect(GtkxChecked.runItemListFactory(() => [GtkxChecked.Item.new(), GtkxChecked.Item.new()])).toBe(2);
});

test("a hash table that takes plain records frees the copies it holds with the table", () => {
    const pair = new GtkxChecked.Pair({ first: 1, second: 2 });

    expect(
        GtkxChecked.takePairValues(
            new Map([
                ["ab", pair],
                ["cd", new GtkxChecked.Pair({ first: 3, second: 4 })],
            ]),
        ),
    ).toBe(10);
    expect(() =>
        GtkxChecked.takePairValues(
            new Map<string, unknown>([
                ["ab", pair],
                ["cd", new GtkxChecked.Span({ start: 1, end: 4 })],
            ]),
        ),
    ).toThrow(TypeError);
    expect(GtkxChecked.pairSum(pair)).toBe(3);
});
