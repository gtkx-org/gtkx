import { ValueMarshalError } from "@gtkx/runtime";
import runtimeManifest from "@gtkx/runtime/package.json" with { type: "json" };
import { resolveExecutable } from "@gtkx/utils";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, expect, test } from "vitest";
import { resolveGirPath, runCodegen } from "../../../codegen/src/index.js";
import { didSettle, drainGC, expectReleased } from "./helpers/memory.js";

type Fields = Record<string, number>;
type RecordClass<T> = new (fields?: Fields) => T;
type Pair = { first: number; second: number };
type Quad = { a: number; b: number; c: number; d: number };
type Span = { start: number; end: number };
type Holder = { span: unknown; pair: unknown };

const directory = mkdtempSync(join(tmpdir(), "gtkx-checked-types-"));
const library = join(directory, "libgtkx-checked-types.so");

const compileFlags = execFileSync(resolveExecutable("pkg-config"), ["--cflags", "--libs", "gio-2.0"], {
    encoding: "utf8",
})
    .trim()
    .split(/\s+/);

const intReturn = '<return-value transfer-ownership="none"><type name="gint" c:type="gint"/></return-value>';
const voidReturn = '<return-value transfer-ownership="none"><type name="none" c:type="void"/></return-value>';

const itemArrayTable =
    '<type name="GLib.HashTable" c:type="GHashTable*"><type name="utf8"/><type name="GLib.PtrArray"><type name="Item"/></type></type>';

const valueParameter =
    '<parameter name="value" transfer-ownership="none"><type name="GObject.Value" c:type="const GValue*"/></parameter>';

const userData =
    '<parameter name="user_data" transfer-ownership="none" closure="0"><type name="gpointer" c:type="gpointer"/></parameter>';

const intField = (name: string) => `<field name="${name}" writable="1"><type name="gint" c:type="gint"/></field>`;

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

const arrayFunction = (name: string, transfer: string, element: string) =>
    `<function name="${name}" c:identifier="gtkx_checked_${name}">
       ${intReturn}
       <parameters>
         <parameter name="array" transfer-ownership="${transfer}">
           <array name="GLib.PtrArray" c:type="GPtrArray*"><type name="${element}"/></array>
         </parameter>
       </parameters>
     </function>`;

const countedFunction = (name: string, array: string, transfer: string) =>
    `<function name="${name}" c:identifier="gtkx_checked_${name}">
       ${intReturn}
       <parameters>
         <parameter name="values" transfer-ownership="${transfer}">${array}</parameter>
         <parameter name="n_values" transfer-ownership="none"><type name="gint" c:type="gint"/></parameter>
       </parameters>
     </function>`;

const keptFunction = (name: string) =>
    `<function name="${name}" c:identifier="gtkx_checked_${name}">${intReturn}</function>`;

const fixedInts = (cType: string) =>
    `<array zero-terminated="0" fixed-size="4" c:type="${cType}"><type name="gint" c:type="gint"/></array>`;

const itemsByName = (first: object, second: object) =>
    new Map<unknown, unknown>([
        ["ab", first],
        ["cde", second],
    ]);

const countsByItem = (first: object, second: object) =>
    new Map<unknown, unknown>([
        [first, 2],
        [second, 3],
    ]);

const spans = () => [new GtkxChecked.Span({ start: 1, end: 4 }), new GtkxChecked.Span({ start: 2, end: 7 })];
const pairs = () => [new GtkxChecked.Pair({ first: 1, second: 2 }), new GtkxChecked.Pair({ first: 3, second: 4 })];
const items = () => [GtkxChecked.Item.new(), GtkxChecked.Item.new()];

const spanTable = () =>
    new Map([
        ["a", new GtkxChecked.Span({ start: 1, end: 4 })],
        ["b", new GtkxChecked.Span({ start: 2, end: 7 })],
    ]);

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

writeFileSync(
    join(directory, "GtkxChecked-1.0.gir"),
    `<?xml version="1.0"?>
     <repository version="1.2" xmlns="http://www.gtk.org/introspection/core/1.0"
       xmlns:c="http://www.gtk.org/introspection/c/1.0" xmlns:glib="http://www.gtk.org/introspection/glib/1.0">
       <include name="GObject" version="2.0"/>
       <include name="Gio" version="2.0"/>
       <namespace name="GtkxChecked" version="1.0" shared-library="${library}" c:identifier-prefixes="GtkxChecked"
         c:symbol-prefixes="gtkx_checked">
         <record name="Pair" c:type="GtkxCheckedPair">${intField("first")}${intField("second")}</record>
         <record name="Quad" c:type="GtkxCheckedQuad">${intField("a")}${intField("b")}${intField("c")}${intField("d")}</record>
         <record name="Span" c:type="GtkxCheckedSpan" glib:type-name="GtkxCheckedSpan"
           glib:get-type="gtkx_checked_span_get_type">${intField("start")}${intField("end")}</record>
         <record name="Frame" c:type="GtkxCheckedFrame" glib:type-name="GtkxCheckedFrame"
           glib:get-type="gtkx_checked_frame_get_type">${intField("a")}${intField("b")}${intField("c")}${intField("d")}</record>
         <record name="Tag" c:type="GtkxCheckedTag"/>
         <record name="Holder" c:type="GtkxCheckedHolder">
           <field name="span" writable="1"><type name="Span" c:type="GtkxCheckedSpan"/></field>
           <field name="pair" writable="1"><type name="Pair" c:type="GtkxCheckedPair"/></field>
         </record>
         <class name="Item" c:type="GtkxCheckedItem" parent="GObject.Object" glib:type-name="GtkxCheckedItem"
           glib:get-type="gtkx_checked_item_get_type" glib:type-struct="ItemClass">
           <constructor name="new" c:identifier="gtkx_checked_item_new">
             <return-value transfer-ownership="full"><type name="Item" c:type="GtkxCheckedItem*"/></return-value>
           </constructor>
           <constructor name="new_for_value" c:identifier="gtkx_checked_item_new_for_value">
             <return-value transfer-ownership="full"><type name="Item" c:type="GtkxCheckedItem*"/></return-value>
             <parameters>${valueParameter}</parameters>
           </constructor>
           <function name="value_int" c:identifier="gtkx_checked_item_value_int">
             ${intReturn}
             <parameters>${valueParameter}</parameters>
           </function>
           <method name="span_sum" c:identifier="gtkx_checked_item_span_sum">
             ${intReturn}
             <parameters>
               <instance-parameter name="self" transfer-ownership="none"><type name="Item" c:type="GtkxCheckedItem*"/></instance-parameter>
             </parameters>
           </method>
           <property name="spans" writable="1" transfer-ownership="none">
             <type name="GLib.HashTable" c:type="GHashTable*"><type name="utf8"/><type name="Span"/></type>
           </property>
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
         <callback name="ItemArrayFactory" c:type="GtkxCheckedItemArrayFactory">
           <return-value transfer-ownership="full">
             <array name="GLib.PtrArray" c:type="GPtrArray*"><type name="Item"/></array>
           </return-value>
           <parameters>${userData}</parameters>
         </callback>
         <callback name="FixedFactory" c:type="GtkxCheckedFixedFactory">
           <return-value transfer-ownership="none" nullable="1">${fixedInts("const gint*")}</return-value>
           <parameters>${userData}</parameters>
         </callback>
         <callback name="FixedFiller" c:type="GtkxCheckedFixedFiller">
           ${voidReturn}
           <parameters>
             <parameter name="values" direction="out" caller-allocates="0" transfer-ownership="full" nullable="1">
               ${fixedInts("gint**")}
             </parameter>
             ${userData.replace('closure="0"', 'closure="1"')}
           </parameters>
         </callback>
         <callback name="BytesFactory" c:type="GtkxCheckedBytesFactory">
           <return-value transfer-ownership="none" nullable="1">
             <array name="GLib.ByteArray" c:type="GByteArray*"><type name="guint8" c:type="guint8"/></array>
           </return-value>
           <parameters>${userData}</parameters>
         </callback>
         <callback name="IntListFactory" c:type="GtkxCheckedIntListFactory">
           <return-value transfer-ownership="none" nullable="1">
             <type name="GLib.List" c:type="GList*"><type name="gint"/></type>
           </return-value>
           <parameters>${userData}</parameters>
         </callback>
         <callback name="ItemArrayTableFactory" c:type="GtkxCheckedItemArrayTableFactory">
           <return-value transfer-ownership="none" nullable="1">${itemArrayTable}</return-value>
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
         ${callbackRunner("run_item_array_factory", "ItemArrayFactory", intReturn)}
         ${callbackRunner("run_fixed_factory", "FixedFactory", intReturn)}
         ${callbackRunner("run_fixed_filler", "FixedFiller", intReturn)}
         ${callbackRunner("run_bytes_factory", "BytesFactory", intReturn)}
         ${callbackRunner("run_int_list_factory", "IntListFactory", intReturn)}
         ${callbackRunner("run_item_array_table_factory", "ItemArrayTableFactory", intReturn)}
         <function name="value_int_async" c:identifier="gtkx_checked_value_int_async" glib:finish-func="value_int_finish">
           ${voidReturn}
           <parameters>
             ${valueParameter}
             <parameter name="cancellable" transfer-ownership="none" nullable="1" allow-none="1">
               <type name="Gio.Cancellable" c:type="GCancellable*"/>
             </parameter>
             <parameter name="callback" transfer-ownership="none" nullable="1" allow-none="1" scope="async" closure="3">
               <type name="Gio.AsyncReadyCallback" c:type="GAsyncReadyCallback"/>
             </parameter>
             <parameter name="user_data" transfer-ownership="none" nullable="1" allow-none="1">
               <type name="gpointer" c:type="gpointer"/>
             </parameter>
           </parameters>
         </function>
         <function name="value_int_finish" c:identifier="gtkx_checked_value_int_finish" throws="1">
           ${intReturn}
           <parameters>
             <parameter name="result" transfer-ownership="none"><type name="Gio.AsyncResult" c:type="GAsyncResult*"/></parameter>
           </parameters>
         </function>
         <function name="received_null" c:identifier="gtkx_checked_received_null">
           <return-value transfer-ownership="none"><type name="gboolean" c:type="gboolean"/></return-value>
         </function>
         ${tableFunction("take_pair_values", "full", "utf8", "Pair")}
         ${tableFunction("sum_item_values", "none", "utf8", "Item")}
         ${tableFunction("sum_item_keys", "none", "Item", "gint")}
         ${tableFunction("sum_span_values", "none", "utf8", "Span")}
         ${tableFunction("sum_span_keys", "none", "Span", "gint")}
         ${tableFunction("sum_pair_keys", "none", "Pair", "gint")}
         ${tableFunction("take_item_values", "full", "utf8", "Item")}
         ${tableFunction("take_item_keys", "full", "Item", "gint")}
         ${tableFunction("take_item_keys_container", "container", "Item", "gint")}
         ${tableFunction("take_span_values", "full", "utf8", "Span")}
         ${tableFunction("take_span_keys", "full", "Span", "gint")}
         ${tableFunction("take_pair_keys", "full", "Pair", "gint")}
         <function name="count_item_arrays" c:identifier="gtkx_checked_count_item_arrays">
           ${intReturn}
           <parameters>
             <parameter name="table" transfer-ownership="none">${itemArrayTable}</parameter>
           </parameters>
         </function>
         <function name="table_calls" c:identifier="gtkx_checked_table_calls">
           ${intReturn}
         </function>
         ${arrayFunction("keep_spans", "full", "Span")}
         ${arrayFunction("keep_spans_container", "container", "Span")}
         ${arrayFunction("keep_pairs", "full", "Pair")}
         ${arrayFunction("keep_pairs_container", "container", "Pair")}
         ${arrayFunction("keep_items", "full", "Item")}
         ${arrayFunction("keep_items_container", "container", "Item")}
         ${arrayFunction("keep_strings", "full", "utf8")}
         ${arrayFunction("take_spans_container", "container", "Span")}
         ${keptFunction("kept_span_sum")}
         ${keptFunction("kept_pair_sum")}
         ${keptFunction("kept_item_count")}
         ${keptFunction("kept_string_length")}
         ${keptFunction("finalized_items")}
         <function name="release_kept" c:identifier="gtkx_checked_release_kept">${voidReturn}</function>
         ${arrayFunction("keep_spans_lent", "none", "Span")}
         ${tableFunction("keep_span_table", "none", "utf8", "Span")}
         ${keptFunction("kept_table_span_sum")}
         <function name="release_kept_table" c:identifier="gtkx_checked_release_kept_table">${voidReturn}</function>
         <function name="keep_span_groups" c:identifier="gtkx_checked_keep_span_groups">
           ${intReturn}
           <parameters>
             <parameter name="groups" transfer-ownership="none">
               <type name="GLib.HashTable" c:type="GHashTable*">
                 <type name="utf8"/><type name="GLib.PtrArray"><type name="Span"/></type>
               </type>
             </parameter>
           </parameters>
         </function>
         ${keptFunction("kept_group_span_sum")}
         ${tableFunction("add_items_to_set", "none", "Item", "Item")}
         <function name="release_set_items" c:identifier="gtkx_checked_release_set_items">${voidReturn}</function>
         <function name="tag_get" c:identifier="gtkx_checked_tag_get">
           <return-value transfer-ownership="none"><type name="Tag" c:type="GtkxCheckedTag*"/></return-value>
           <parameters><parameter name="index" transfer-ownership="none"><type name="gint" c:type="gint"/></parameter></parameters>
         </function>
         ${arrayFunction("count_tags", "none", "Tag")}
         ${tableFunction("sum_chunk_values", "none", "utf8", "GLib.Bytes")}
         ${countedFunction("chunk_sizes", '<array length="1" c:type="GBytes**"><type name="GLib.Bytes" c:type="GBytes*"/></array>', "none")}
         ${countedFunction("take_ints", '<array length="1" c:type="gint*"><type name="gint" c:type="gint"/></array>', "full")}
         <function name="take_terminated_ints" c:identifier="gtkx_checked_take_terminated_ints">
           ${intReturn}
           <parameters>
             <parameter name="values" transfer-ownership="full">
               <array zero-terminated="1" c:type="gint*"><type name="gint" c:type="gint"/></array>
             </parameter>
           </parameters>
         </function>
       </namespace>
     </repository>`,
);

const linkDir = join(directory, "link");

await runCodegen({
    libraries: ["GtkxChecked-1.0"],
    girPath: resolveGirPath([directory], directory),
    gi: { storeDir: join(directory, "store"), linkDir, version: runtimeManifest.version },
});

const GtkxChecked = (await import(join(linkDir, "gtkxchecked", "index.js"))) as {
    Pair: RecordClass<Pair>;
    Quad: RecordClass<Quad>;
    Span: RecordClass<Span>;
    Frame: RecordClass<Quad>;
    Holder: new () => Holder;
    Item: {
        new: () => { isItem: () => boolean; spanSum: () => number; spans: Map<string, unknown> | null };
        newForValue: (value: unknown) => { isItem: () => boolean };
        valueInt: (value: unknown) => number;
    };
    pairSum: (record: unknown) => number;
    quadSum: (record: unknown) => number;
    spanLength: (record: unknown) => number;
    frameSum: (record: unknown) => number;
    runItemFactory: (factory: () => unknown) => void;
    runQuadFactory: (factory: () => unknown) => number;
    runItemFiller: (filler: () => unknown) => void;
    runItemListFactory: (factory: () => unknown) => number;
    runItemArrayFactory: (factory: () => unknown) => number;
    runFixedFactory: (factory: () => unknown) => number;
    runFixedFiller: (filler: () => unknown) => number;
    runBytesFactory: (factory: () => unknown) => number;
    runIntListFactory: (factory: () => unknown) => number;
    runItemArrayTableFactory: (factory: () => unknown) => number;
    countItemArrays: (table: Map<unknown, unknown>) => number;
    receivedNull: () => boolean;
    valueIntAsync: (value: unknown) => Promise<number>;
    takePairValues: (table: Map<unknown, unknown>) => number;
    sumItemValues: (table: Map<unknown, unknown>) => number;
    sumItemKeys: (table: Map<unknown, unknown>) => number;
    sumSpanValues: (table: Map<unknown, unknown>) => number;
    sumSpanKeys: (table: Map<unknown, unknown>) => number;
    sumPairKeys: (table: Map<unknown, unknown>) => number;
    takeItemValues: (table: Map<unknown, unknown>) => number;
    takeItemKeys: (table: Map<unknown, unknown>) => number;
    takeItemKeysContainer: (table: Map<unknown, unknown>) => number;
    takeSpanValues: (table: Map<unknown, unknown>) => number;
    takeSpanKeys: (table: Map<unknown, unknown>) => number;
    takePairKeys: (table: Map<unknown, unknown>) => number;
    tableCalls: () => number;
    keepSpans: (array: unknown[]) => number;
    keepSpansContainer: (array: unknown[]) => number;
    keepPairs: (array: unknown[]) => number;
    keepPairsContainer: (array: unknown[]) => number;
    keepItems: (array: unknown[]) => number;
    keepItemsContainer: (array: unknown[]) => number;
    keepStrings: (array: string[]) => number;
    takeSpansContainer: (array: unknown[]) => number;
    keptSpanSum: () => number;
    keptPairSum: () => number;
    keptItemCount: () => number;
    keptStringLength: () => number;
    finalizedItems: () => number;
    keepSpansLent: (array: unknown[]) => number;
    keepSpanTable: (table: Map<string, unknown>) => number;
    keptTableSpanSum: () => number;
    releaseKeptTable: () => void;
    keepSpanGroups: (groups: Map<string, unknown[]>) => number;
    keptGroupSpanSum: () => number;
    addItemsToSet: (table: Map<unknown, unknown>) => number;
    releaseSetItems: () => void;
    tagGet: (index: number) => unknown;
    countTags: (array: unknown[]) => number;
    sumChunkValues: (table: Map<string, unknown>) => number;
    chunkSizes: (chunks: unknown[]) => number;
    takeInts: (values: number[] | Int32Array) => number;
    takeTerminatedInts: (values: number[] | Int32Array) => number;
    releaseKept: () => void;
};

const { Bytes } = (await import(join(linkDir, "glib", "index.js"))) as {
    Bytes: { new: (data: Uint8Array) => object };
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

test("a callback that fills an output argument with an object of another class throws a TypeError, and both objects are released", async () => {
    await expectReleased(() => {
        const other = new GObject.Object();

        expect(() => {
            GtkxChecked.runItemFiller(() => other);
        }).toThrow(TypeError);

        expect(GtkxChecked.receivedNull()).toBe(true);
        const item = GtkxChecked.Item.new();
        GtkxChecked.runItemFiller(() => item);
        expect(GtkxChecked.receivedNull()).toBe(false);

        return [other, item];
    });
});

test("a callback that returns a list holding an object of another class throws a TypeError and its caller receives null, and every object is released", async () => {
    await expectReleased(() => {
        const refused = [GtkxChecked.Item.new(), new GObject.Object()];
        expect(() => GtkxChecked.runItemListFactory(() => refused)).toThrow(TypeError);
        expect(GtkxChecked.receivedNull()).toBe(true);
        const taken = items();
        expect(GtkxChecked.runItemListFactory(() => taken)).toBe(2);

        return [...refused, ...taken];
    });
});

test("a callback result or output argument holding an array its caller cannot take throws, and the caller receives null", async () => {
    const cases: [(callback: () => unknown) => unknown, unknown, new () => Error][] = [
        [GtkxChecked.runFixedFactory, [1, 2], RangeError],
        [GtkxChecked.runFixedFactory, new Int32Array(2), RangeError],
        [GtkxChecked.runFixedFactory, new Float64Array(4), TypeError],
        [GtkxChecked.runFixedFiller, new Int32Array(4), TypeError],
        [GtkxChecked.runIntListFactory, new Int32Array(2), TypeError],
    ];

    for (const [run, result, ErrorClass] of cases) {
        const call = () => run(() => result);
        expect(call).toThrow(ErrorClass);
        expect(GtkxChecked.receivedNull()).toBe(true);
    }

    expect(GtkxChecked.runFixedFactory(() => new Int32Array([1, 2, 3, 4]))).toBe(10);
    expect(GtkxChecked.runFixedFiller(() => [1, 2, 3, 4])).toBe(10);
    expect(GtkxChecked.runBytesFactory(() => new Uint8Array(3))).toBe(3);
    expect(GtkxChecked.runIntListFactory(() => [1, 2, 3])).toBe(6);

    await expectReleased(() => {
        const item = GtkxChecked.Item.new();
        expect(GtkxChecked.runItemArrayTableFactory(() => new Map([["a", [item]]]))).toBe(1);

        return [item];
    });
});

test("a hash table of arrays passes each array to C, and the objects in it are released", async () => {
    await expectReleased(() => {
        const item = GtkxChecked.Item.new();
        expect(GtkxChecked.countItemArrays(new Map([["a", [item, item]]]))).toBe(2);

        return [item];
    });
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

test("hash tables keyed or valued by native instances reach C, which reads every entry back", () => {
    const first = GtkxChecked.Item.new();
    const second = GtkxChecked.Item.new();
    const span = new GtkxChecked.Span({ start: 1, end: 4 });
    const calls = GtkxChecked.tableCalls();

    expect(
        GtkxChecked.sumItemValues(
            new Map([
                ["ab", first],
                ["cde", second],
            ]),
        ),
    ).toBe(5);

    expect(
        GtkxChecked.sumItemKeys(
            new Map([
                [first, 2],
                [second, 3],
            ]),
        ),
    ).toBe(5);

    expect(GtkxChecked.sumSpanValues(new Map([["ab", span]]))).toBe(6);
    expect(GtkxChecked.sumSpanKeys(new Map([[span, 2]]))).toBe(6);

    expect(
        GtkxChecked.sumPairKeys(
            new Map([
                [new GtkxChecked.Pair({ first: 1, second: 2 }), 2],
                [new GtkxChecked.Pair({ first: 3, second: 4 }), 3],
            ]),
        ),
    ).toBe(27);

    expect(GtkxChecked.tableCalls()).toBe(calls + 5);
});

test.each([
    { cell: "ghashtable<string,object> none", sum: GtkxChecked.sumItemValues, table: itemsByName },
    { cell: "ghashtable<object,scalar> none", sum: GtkxChecked.sumItemKeys, table: countsByItem },
    { cell: "ghashtable<string,object> full", sum: GtkxChecked.takeItemValues, table: itemsByName },
    { cell: "ghashtable<object,scalar> full", sum: GtkxChecked.takeItemKeys, table: countsByItem },
    { cell: "ghashtable<object,scalar> container", sum: GtkxChecked.takeItemKeysContainer, table: countsByItem },
])("call.in $cell: C reads every object the table holds, and they are released", async ({ sum, table }) => {
    await expectReleased(() => {
        const first = GtkxChecked.Item.new();
        const second = GtkxChecked.Item.new();
        expect(sum(table(first, second))).toBe(5);

        return [first, second];
    });
});

test("hash tables that take their native instances or plain records leave the wrappers usable", () => {
    const first = GtkxChecked.Item.new();
    const second = GtkxChecked.Item.new();
    const pair = new GtkxChecked.Pair({ first: 1, second: 2 });

    const table = new Map([
        [first, 2],
        [second, 3],
    ]);

    expect(
        GtkxChecked.takeItemValues(
            new Map([
                ["ab", first],
                ["cde", second],
            ]),
        ),
    ).toBe(5);

    expect(GtkxChecked.takeItemKeys(table)).toBe(5);
    expect(GtkxChecked.takeItemKeysContainer(table)).toBe(5);
    expect(GtkxChecked.takePairKeys(new Map([[pair, 2]]))).toBe(6);
    expect(first.isItem()).toBe(true);
    expect(second.isItem()).toBe(true);
    expect(GtkxChecked.pairSum(pair)).toBe(3);
});

test("hash tables that take boxed instances free the copies they hold with the table", () => {
    const span = new GtkxChecked.Span({ start: 1, end: 4 });
    expect(GtkxChecked.takeSpanValues(new Map([["ab", span]]))).toBe(6);
    expect(GtkxChecked.takeSpanKeys(new Map([[span, 2]]))).toBe(6);
    expect(GtkxChecked.spanLength(span)).toBe(3);
});

test("a pointer array that takes boxed records frees its copies when the callee releases it", async () => {
    const records = spans();
    expect(GtkxChecked.keepSpans(records)).toBe(2);
    GtkxChecked.releaseKept();
    expect(records.map((span) => GtkxChecked.spanLength(span))).toEqual([3, 5]);
    expect(GtkxChecked.keepSpans(spans())).toBe(2);
    await drainGC();
    expect(GtkxChecked.keptSpanSum()).toBe(8);
    GtkxChecked.releaseKept();
});

test("pointer arrays that take plain records or strings free them when the callee releases them", () => {
    const records = pairs();
    expect(GtkxChecked.keepPairs(records)).toBe(2);
    expect(GtkxChecked.keptPairSum()).toBe(10);
    expect(GtkxChecked.keepStrings(["ab", "cde"])).toBe(2);
    expect(GtkxChecked.keptStringLength()).toBe(5);
    GtkxChecked.releaseKept();
    expect(records.map((pair) => GtkxChecked.pairSum(pair))).toEqual([3, 7]);
});

test("a pointer array that takes instances releases them when the callee releases it", async () => {
    const finalized = GtkxChecked.finalizedItems();

    await expectReleased(() => {
        const taken = items();
        expect(GtkxChecked.keepItems(taken)).toBe(2);
        expect(GtkxChecked.keptItemCount()).toBe(2);
        GtkxChecked.releaseKept();

        return taken;
    });

    expect(await didSettle(() => GtkxChecked.finalizedItems() === finalized + 2)).toBe(true);
});

test("a pointer array a callback returns releases the instances it holds when its caller releases it", async () => {
    const finalized = GtkxChecked.finalizedItems();

    await expectReleased(() => {
        const returned = items();
        expect(GtkxChecked.runItemArrayFactory(() => returned)).toBe(2);

        return returned;
    });

    expect(await didSettle(() => GtkxChecked.finalizedItems() === finalized + 2)).toBe(true);
});

test("a pointer array the callee keeps holds its own copies of the boxed records it borrows", async () => {
    expect(GtkxChecked.keepSpansContainer(spans())).toBe(2);
    await drainGC();
    expect(GtkxChecked.keptSpanSum()).toBe(8);
    GtkxChecked.releaseKept();
});

test("a pointer array the callee keeps holds its own copies of the plain records it borrows", async () => {
    expect(GtkxChecked.keepPairsContainer(pairs())).toBe(2);
    await drainGC();
    expect(GtkxChecked.keptPairSum()).toBe(10);
    GtkxChecked.releaseKept();
});

test("a pointer array the callee keeps holds references to the instances it borrows, and releases them with the array", async () => {
    const finalized = GtkxChecked.finalizedItems();
    expect(GtkxChecked.keepItemsContainer(items())).toBe(2);
    await drainGC();
    expect(GtkxChecked.keptItemCount()).toBe(2);
    GtkxChecked.releaseKept();
    expect(await didSettle(() => GtkxChecked.finalizedItems() === finalized + 2)).toBe(true);

    await expectReleased(() => {
        const borrowed = items();
        expect(GtkxChecked.keepItemsContainer(borrowed)).toBe(2);
        GtkxChecked.releaseKept();

        return borrowed;
    });
});

test("a pointer array that borrows boxed records frees its copies when the callee releases it at once", () => {
    const records = spans();
    expect(GtkxChecked.takeSpansContainer(records)).toBe(8);
    expect(records.map((span) => GtkxChecked.spanLength(span))).toEqual([3, 5]);
});

test("a pointer array lent to C holds copies of its records while C keeps the array", async () => {
    expect(GtkxChecked.keepSpansLent(spans())).toBe(2);
    await drainGC();
    expect(GtkxChecked.keptSpanSum()).toBe(8);
    GtkxChecked.releaseKept();
});

test("a hash table lent to C holds copies of its records while C keeps the table", async () => {
    expect(GtkxChecked.keepSpanTable(spanTable())).toBe(2);
    await drainGC();
    expect(GtkxChecked.keptTableSpanSum()).toBe(8);
    GtkxChecked.releaseKeptTable();
});

test("the pointer arrays in a hash table lent to C hold copies of their records", async () => {
    expect(GtkxChecked.keepSpanGroups(new Map([["a", spans()]]))).toBe(1);
    await drainGC();
    expect(GtkxChecked.keptGroupSpanSum()).toBe(8);
    GtkxChecked.releaseKeptTable();
});

test("a hash table set as a property holds copies of its records", async () => {
    const item = GtkxChecked.Item.new();
    item.spans = spanTable();
    await drainGC();
    expect(item.spanSum()).toBe(8);
});

test("a hash table lent to C whose keys and values are one type holds what the callee adds as it is, and the instance lent in it is released", async () => {
    const finalized = GtkxChecked.finalizedItems();

    await expectReleased(() => {
        const lent = GtkxChecked.Item.new();
        expect(GtkxChecked.addItemsToSet(new Map([[lent, lent]]))).toBe(3);

        return [lent];
    });

    expect(await didSettle(() => GtkxChecked.finalizedItems() === finalized + 1)).toBe(true);
    GtkxChecked.releaseSetItems();
    expect(GtkxChecked.finalizedItems()).toBe(finalized + 3);
});

test("a pointer array lent to C lends records this side cannot copy", () => {
    expect(GtkxChecked.countTags([GtkxChecked.tagGet(0), GtkxChecked.tagGet(1)])).toBe(3);
});

test("a wrong key or value in a hash table of native instances throws a TypeError before reaching C", () => {
    const item = GtkxChecked.Item.new();
    const calls = GtkxChecked.tableCalls();

    const cases: [(table: Map<unknown, unknown>) => number, Map<unknown, unknown>][] = [
        [GtkxChecked.sumItemKeys, new Map([[{}, 2]])],
        [GtkxChecked.sumPairKeys, new Map([[5, 2]])],
        [GtkxChecked.sumItemValues, new Map([["ab", {}]])],
        [GtkxChecked.sumSpanValues, new Map([["ab", 5]])],
        [
            GtkxChecked.takeItemKeys,
            new Map<unknown, number>([
                [item, 2],
                [{}, 3],
            ]),
        ],
    ];

    for (const [fn, table] of cases) {
        expect(() => fn(table)).toThrow(TypeError);
    }

    expect(GtkxChecked.tableCalls()).toBe(calls);
    expect(item.isItem()).toBe(true);
});

test("an instance of another type in a hash table throws a TypeError before reaching C and releases the entries taken so far", () => {
    const item = GtkxChecked.Item.new();
    const calls = GtkxChecked.tableCalls();

    const cases: [(table: Map<unknown, unknown>) => number, Map<unknown, unknown>][] = [
        [GtkxChecked.sumItemKeys, new Map([[new GObject.Object(), 2]])],
        [GtkxChecked.sumSpanKeys, new Map([[new GtkxChecked.Pair({ first: 1, second: 2 }), 2]])],
        [GtkxChecked.sumItemValues, new Map([["ab", new GObject.Object()]])],
        [
            GtkxChecked.takeItemKeys,
            new Map<object, number>([
                [item, 2],
                [new GObject.Object(), 3],
            ]),
        ],
        [
            GtkxChecked.takeItemValues,
            new Map<string, object>([
                ["ab", item],
                ["cd", new GObject.Object()],
            ]),
        ],
        [
            GtkxChecked.takePairKeys,
            new Map<object, number>([
                [new GtkxChecked.Pair({ first: 1, second: 2 }), 2],
                [new GtkxChecked.Span({ start: 1, end: 4 }), 3],
            ]),
        ],
    ];

    for (const [fn, table] of cases) {
        expect(() => fn(table)).toThrow(TypeError);
    }

    expect(GtkxChecked.tableCalls()).toBe(calls);
    expect(item.isItem()).toBe(true);
});

test("a wrong value for a value parameter of a constructor, static method or async function throws a ValueMarshalError", async () => {
    const cases: ((...inputs: never[]) => unknown)[] = [
        GtkxChecked.Item.newForValue,
        GtkxChecked.Item.valueInt,
        GtkxChecked.valueIntAsync,
    ];

    for (const fn of cases) {
        const call = async (): Promise<void> => {
            await Reflect.apply(fn, undefined, [Symbol("value")]);
        };

        await expect(call()).rejects.toThrow(ValueMarshalError);
    }

    expect(GtkxChecked.Item.newForValue(5).isItem()).toBe(true);
    expect(GtkxChecked.Item.valueInt(5)).toBe(5);
    await expect(GtkxChecked.valueIntAsync(5)).resolves.toBe(5);
});

test("Uint8Array elements stand for the GBytes of an array or a table", () => {
    const chunks = [new Uint8Array(1), Bytes.new(new Uint8Array(2)), new Uint8Array(3)];
    expect(GtkxChecked.chunkSizes(chunks)).toBe(123);
    expect(GtkxChecked.sumChunkValues(new Map(chunks.map((chunk, index) => [`${index}`, chunk])))).toBe(6);
    expect(() => GtkxChecked.chunkSizes([new Float64Array(1)])).toThrow(TypeError);
});

test("a function that takes over its array gets a copy of a typed array", () => {
    const view = new Int32Array([1, 2, 3]);

    for (const take of [GtkxChecked.takeInts, GtkxChecked.takeTerminatedInts]) {
        expect(take(view)).toBe(6);
        expect(take([1, 2, 3])).toBe(6);
        expect(take(new Int32Array())).toBe(0);
    }

    expect([...view]).toEqual([1, 2, 3]);
});
