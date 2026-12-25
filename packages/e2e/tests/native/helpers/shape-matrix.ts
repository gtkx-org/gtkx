import type { Interface, TypedClass } from "@gtkx/runtime";
import runtimeManifest from "@gtkx/runtime/package.json" with { type: "json" };
import { resolveExecutable } from "@gtkx/utils";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, expect } from "vitest";
import { resolveGirPath, runCodegen } from "../../../../codegen/src/index.js";
import { didSettle, expectReleased } from "./memory.js";

const directory = mkdtempSync(join(tmpdir(), "gtkx-shape-matrix-"));
const library = join(directory, "libgtkx-shape-matrix.so");
const compileFlags = execFileSync(resolveExecutable("pkg-config"), ["--cflags", "--libs", "gio-2.0"], {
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
    join(import.meta.dirname, "../fixtures/shape-matrix.c"),
    "-o",
    library,
    ...compileFlags,
]);
afterAll(() => rmSync(directory, { recursive: true, force: true }));

const none = '<type name="none" c:type="void"/>';
const uint = '<type name="guint" c:type="guint"/>';
const boolean = '<type name="gboolean" c:type="gboolean"/>';
const item = '<type name="Item" c:type="GtkxShapesItem*"/>';
const itemSlot = '<type name="Item" c:type="GtkxShapesItem**"/>';
const counted = '<type name="Counted" c:type="GtkxShapesCounted*"/>';
const countedSlot = '<type name="Counted" c:type="GtkxShapesCounted**"/>';
const plain = '<type name="Plain" c:type="GtkxShapesPlain*"/>';
const plainSlot = '<type name="Plain" c:type="GtkxShapesPlain**"/>';
const variant = '<type name="GLib.Variant" c:type="GVariant*"/>';
const variantSlot = '<type name="GLib.Variant" c:type="GVariant**"/>';
const itemList = `<type name="GLib.List" c:type="GList*">${item}</type>`;
const ptrArray = (element: string, cType = "GPtrArray*") =>
    `<array name="GLib.PtrArray" c:type="${cType}">${element}</array>`;
const out = ' direction="out" caller-allocates="0"';
const inout = ' direction="inout" caller-allocates="0"';
const returns = (transfer: string, type: string) =>
    `<return-value transfer-ownership="${transfer}">${type}</return-value>`;
const parameter = (name: string, transfer: string, type: string, attributes = "") =>
    `<parameter name="${name}" transfer-ownership="${transfer}"${attributes}>${type}</parameter>`;
const callable = (
    element: string,
    name: string,
    identifier: string,
    returnValue: string,
    parameters: string[],
    attributes = "",
) =>
    `<${element} name="${name}" c:identifier="gtkx_shapes_${identifier}"${attributes}>
       ${returnValue}
       ${parameters.length === 0 ? "" : `<parameters>${parameters.join("")}</parameters>`}
     </${element}>`;
const fn = (name: string, returnValue: string, parameters: string[] = [], attributes = "") =>
    callable("function", name, name, returnValue, parameters, attributes);
const method = (owner: string, name: string, returnValue: string, type: string) =>
    callable("method", name, `${owner}_${name}`, returnValue, [
        `<instance-parameter name="self" transfer-ownership="none">${type}</instance-parameter>`,
    ]);
const constructor = (owner: string, type: string) =>
    callable("constructor", "new", `${owner}_new`, returns("full", type), [parameter("value", "none", uint)]);
const asyncPair = (name: string, parameters: string[], finishReturn: string, finishParameters: string[] = []) =>
    `${fn(`${name}_async`, returns("none", none), [
        ...parameters,
        parameter("cancellable", "none", '<type name="Gio.Cancellable" c:type="GCancellable*"/>', ' nullable="1"'),
        parameter(
            "callback",
            "none",
            '<type name="Gio.AsyncReadyCallback" c:type="GAsyncReadyCallback"/>',
            ` nullable="1" scope="async" closure="${String(parameters.length + 2)}"`,
        ),
        parameter("user_data", "none", '<type name="gpointer" c:type="gpointer"/>', ' nullable="1"'),
    ])}
     ${fn(
         `${name}_finish`,
         finishReturn,
         [parameter("result", "none", '<type name="Gio.AsyncResult" c:type="GAsyncResult*"/>'), ...finishParameters],
         ' throws="1"',
     )}`;

const values = `
  <class name="Item" c:type="GtkxShapesItem" parent="GObject.Object" glib:type-name="GtkxShapesItem"
    glib:get-type="gtkx_shapes_item_get_type" glib:type-struct="ItemClass">
    ${constructor("item", item)}
    ${method("item", "get_value", returns("none", uint), item)}
  </class>
  <record name="ItemClass" c:type="GtkxShapesItemClass" glib:is-gtype-struct-for="Item">
    <field name="parent_class"><type name="GObject.ObjectClass" c:type="GObjectClass"/></field>
  </record>
  <record name="Counted" c:type="GtkxShapesCounted" glib:type-name="GtkxShapesCounted"
    glib:get-type="gtkx_shapes_counted_get_type">
    ${constructor("counted", counted)}
    ${method("counted", "ref", returns("full", counted), counted)}
    ${method("counted", "unref", returns("none", none), counted)}
    ${method("counted", "get_value", returns("none", uint), counted)}
  </record>
  <record name="Plain" c:type="GtkxShapesPlain" glib:type-name="GtkxShapesPlain"
    glib:get-type="gtkx_shapes_plain_get_type">
    <field name="value" writable="1">${uint}</field>
    ${method("plain", "get_value", returns("none", uint), plain)}
  </record>
  ${fn("live", returns("none", uint))}
  ${fn("release", returns("none", none))}`;

const containers = [
    {
        name: "list",
        jsName: "List",
        cell: "glist",
        type: (element: string) => `<type name="GLib.List" c:type="GList*">${element}</type>`,
    },
    {
        name: "slist",
        jsName: "Slist",
        cell: "gslist",
        type: (element: string) => `<type name="GLib.SList" c:type="GSList*">${element}</type>`,
    },
    {
        name: "ptr_array",
        jsName: "PtrArray",
        cell: "gptrarray",
        type: (element: string) => `<array name="GLib.PtrArray" c:type="GPtrArray*">${element}</array>`,
    },
    {
        name: "array",
        jsName: "Array",
        cell: "garray",
        type: (element: string) => `<array name="GLib.Array" c:type="GArray*">${element}</array>`,
    },
] as const;
const families = [
    { name: "item", jsName: "Item", cell: "object", type: item },
    { name: "counted", jsName: "Counted", cell: "boxed-refcounted", type: counted },
    { name: "plain", jsName: "Plain", cell: "boxed", type: plain },
] as const;
const transfers = [
    { name: "none", jsName: "None" },
    { name: "container", jsName: "Container" },
    { name: "full", jsName: "Full" },
] as const;
const containerReturns = containers.flatMap((container) =>
    families.flatMap((family) =>
        transfers.map((transfer) => ({
            cell: `${container.cell}<${family.cell}> ${transfer.name}`,
            name: `return_${container.name}_${family.name}_${transfer.name}`,
            jsName: `return${container.jsName}${family.jsName}${transfer.jsName}` as const,
            returnValue: returns(transfer.name, container.type(family.type)),
        })),
    ),
);

const callResults = `
  ${containerReturns.map(({ name, returnValue }) => fn(name, returnValue)).join("")}
  ${fn("share_items", returns("full", ptrArray(item)))}
  ${fn("out_variant", returns("none", none), [
      parameter("value", "none", uint),
      parameter("variant", "full", variantSlot, out),
  ])}
  ${fn("out_counted", returns("none", none), [
      parameter("value", "none", uint),
      parameter("counted", "full", countedSlot, out),
  ])}
  ${fn("out_item", returns("none", none), [parameter("value", "none", uint), parameter("item", "none", itemSlot, out)])}
  ${fn("out_items", returns("none", none), [parameter("array", "full", ptrArray(item, "GPtrArray**"), out)])}
  ${fn("double_plain", returns("none", none), [parameter("plain", "none", plain, inout)])}
  ${fn("replace_counted", returns("none", none), [parameter("counted", "full", countedSlot, inout)])}
  ${fn("replace_items", returns("none", none), [parameter("array", "full", ptrArray(item, "GPtrArray**"), inout)])}
  ${fn("swap_items", returns("none", none), [
      parameter(
          "items",
          "none",
          `<array fixed-size="2" zero-terminated="0" c:type="GtkxShapesItem***">${item}</array>`,
          inout,
      ),
  ])}
  ${asyncPair("item_list", [], returns("full", itemList))}
  ${asyncPair("items", [], returns("full", ptrArray(item)))}
  ${asyncPair("variant", [parameter("value", "none", uint)], returns("full", variant))}
  ${asyncPair("counted", [parameter("value", "none", uint)], returns("full", counted))}
  ${asyncPair("label", [parameter("value", "none", uint)], returns("none", boolean), [
      parameter("label", "full", '<type name="utf8" c:type="gchar**"/>', `${out} nullable="1"`),
  ])}
  ${asyncPair("item", [parameter("value", "none", uint)], returns("none", boolean), [
      parameter("item", "full", itemSlot, out),
  ])}`;

const callArguments = `
  ${fn("sum_item_list", returns("none", uint), [parameter("list", "none", itemList)])}
  ${fn("sum_item_array", returns("none", uint), [
      parameter("array", "none", `<array length="1" zero-terminated="0" c:type="GtkxShapesItem**">${item}</array>`),
      parameter("length", "none", '<type name="gsize" c:type="gsize"/>'),
  ])}
  ${fn("sum_item_ptr_array", returns("none", uint), [
      parameter("array", "none", `<array name="GLib.PtrArray" c:type="GPtrArray*">${item}</array>`),
  ])}
  ${fn("sum_codes_to_zero", returns("none", uint), [
      parameter("codes", "none", '<array c:type="const guint16*"><type name="guint16" c:type="guint16"/></array>'),
  ])}
  ${fn("sum_values_to_zero", returns("none", uint), [
      parameter("values", "none", `<array c:type="const guint*">${uint}</array>`),
  ])}
  ${fn("take_value", returns("none", uint), [
      parameter("value", "full", '<type name="GObject.Value" c:type="GValue*"/>'),
  ])}
  ${fn("take_bytes", returns("none", uint), [
      parameter(
          "bytes",
          "full",
          '<array length="1" zero-terminated="0" c:type="guint8*"><type name="guint8" c:type="guint8"/></array>',
      ),
      parameter("length", "none", '<type name="gsize" c:type="gsize"/>'),
  ])}`;

const token = '<type name="Token" c:type="GtkxShapesToken*"/>';
const provider = '<type name="Provider" c:type="GtkxShapesProvider*"/>';
const emitter = '<type name="Emitter" c:type="GtkxShapesEmitter*"/>';
const paramSpec = '<type name="GObject.ParamSpec" c:type="GParamSpec*"/>';
const length = parameter("length", "full", '<type name="gsize" c:type="gsize*"/>', out);
const callerAllocated = ' direction="out" caller-allocates="1"';
const record = '<type name="Record" c:type="GtkxShapesRecord*"/>';
const utf8 = '<type name="utf8"/>';
const list = (element: string) => `<type name="GLib.List" c:type="GList*">${element}</type>`;
const slist = (element: string) => `<type name="GLib.SList" c:type="GSList*">${element}</type>`;
const sizedValues = (lengthIndex: number) =>
    `<array length="${String(lengthIndex)}" zero-terminated="0" c:type="guint**">${uint}</array>`;
const strv = (cType: string) => `<array c:type="${cType}">${utf8}</array>`;
const hashTable = (value: string) =>
    `<type name="GLib.HashTable" c:type="GHashTable**"><type name="utf8"/>${value}</type>`;
const providerSlots = [
    { name: "counted_full", use: "useCountedFull", returnValue: returns("full", counted) },
    { name: "counted_none", use: "useCountedNone", returnValue: returns("none", counted) },
    { name: "plain_full", use: "usePlainFull", returnValue: returns("full", plain) },
    { name: "plain_none", use: "usePlainNone", returnValue: returns("none", plain) },
    { name: "variant_full", use: "useVariantFull", returnValue: returns("full", variant) },
    { name: "variant_none", use: "useVariantNone", returnValue: returns("none", variant) },
    { name: "list_item_none", use: "useListItemNone", returnValue: returns("none", itemList) },
    { name: "list_item_full", use: "useListItemFull", returnValue: returns("full", itemList) },
    { name: "list_item_container", use: "useListItemContainer", returnValue: returns("container", itemList) },
    { name: "list_plain_full", use: "useListPlainFull", returnValue: returns("full", list(plain)) },
    { name: "list_variant_full", use: "useListVariantFull", returnValue: returns("full", list(variant)) },
    { name: "slist_plain_full", use: "useSlistPlainFull", returnValue: returns("full", slist(plain)) },
    { name: "slist_label_full", use: "useSlistLabelFull", returnValue: returns("full", slist(utf8)) },
    { name: "ptr_array_item_full", use: "usePtrArrayItemFull", returnValue: returns("full", ptrArray(item)) },
    { name: "ptr_array_plain_full", use: "usePtrArrayPlainFull", returnValue: returns("full", ptrArray(plain)) },
    { name: "ptr_array_label_full", use: "usePtrArrayLabelFull", returnValue: returns("full", ptrArray(utf8)) },
    {
        name: "plains_full",
        use: "usePlainsFull",
        returnValue: returns("full", `<array c:type="GtkxShapesPlain**">${plain}</array>`),
    },
    { name: "strv_full", use: "useStrvFull", returnValue: returns("full", strv("gchar**")) },
    {
        name: "values_none",
        use: "useValuesNone",
        returnValue: returns("none", `<array length="1" zero-terminated="0" c:type="const guint*">${uint}</array>`),
        parameters: [length],
    },
    {
        name: "values_full",
        use: "useValuesFull",
        returnValue: returns("full", `<array length="1" zero-terminated="0" c:type="guint*">${uint}</array>`),
        parameters: [length],
    },
    { name: "record_none", use: "useRecordNone", returnValue: returns("none", record) },
    {
        name: "closure_full",
        use: "useClosureFull",
        returnValue: returns("full", '<type name="GObject.Closure" c:type="GClosure*"/>'),
    },
    { name: "param_none", use: "useParamNone", returnValue: returns("none", paramSpec) },
    {
        name: "value_full",
        use: "useValueFull",
        returnValue: returns("full", '<type name="GObject.Value" c:type="GValue*"/>'),
    },
    {
        name: "out_label_full",
        use: "useOutLabelFull",
        parameters: [parameter("label", "full", '<type name="utf8" c:type="gchar**"/>', out)],
    },
    {
        name: "out_label_none",
        use: "useOutLabelNone",
        parameters: [parameter("label", "none", '<type name="utf8" c:type="const gchar**"/>', out)],
    },
    {
        name: "out_counted_full",
        use: "useOutCountedFull",
        parameters: [parameter("counted", "full", countedSlot, out)],
    },
    {
        name: "out_variant_full",
        use: "useOutVariantFull",
        parameters: [parameter("variant", "full", variantSlot, out)],
    },
    {
        name: "out_param_full",
        use: "useOutParamFull",
        parameters: [parameter("param", "full", '<type name="GObject.ParamSpec" c:type="GParamSpec**"/>', out)],
    },
    { name: "out_strv_full", use: "useOutStrvFull", parameters: [parameter("strv", "full", strv("gchar***"), out)] },
    {
        name: "out_variant_table_full",
        use: "useOutVariantTableFull",
        parameters: [parameter("table", "full", hashTable(variant), out)],
    },
    {
        name: "out_item_table_full",
        use: "useOutItemTableFull",
        parameters: [parameter("table", "full", hashTable(item), out)],
    },
    {
        name: "out_items_container",
        use: "useOutItemsContainer",
        parameters: [
            parameter(
                "items",
                "container",
                `<array length="2" zero-terminated="0" c:type="GtkxShapesItem***">${item}</array>`,
                out,
            ),
            length,
        ],
    },
    {
        name: "out_records_container",
        use: "useOutRecordsContainer",
        parameters: [
            parameter(
                "records",
                "container",
                '<array length="2" zero-terminated="0" c:type="GtkxShapesRecord**"><type name="Record" c:type="GtkxShapesRecord"/></array>',
                out,
            ),
            length,
        ],
    },
    { name: "fill_plain", use: "useFillPlain", parameters: [parameter("plain", "none", plain, callerAllocated)] },
    {
        name: "fill_record",
        use: "useFillRecord",
        parameters: [parameter("record", "none", record, callerAllocated)],
    },
    { name: "token_full", use: "useTokenFull", returnValue: returns("full", token) },
    { name: "out_plain_none", use: "useOutPlainNone", parameters: [parameter("plain", "none", plainSlot, out)] },
    { name: "out_plain_full", use: "useOutPlainFull", parameters: [parameter("plain", "full", plainSlot, out)] },
    {
        name: "out_values_full",
        use: "useOutValuesFull",
        parameters: [parameter("values", "full", sizedValues(2), out), length],
    },
    {
        name: "out_list_plain_full",
        use: "useOutListPlainFull",
        parameters: [parameter("list", "full", `<type name="GLib.List" c:type="GList**">${plain}</type>`, out)],
    },
] as const;
const resultFuncs = [
    { name: "PlainFunc", call: "call_plain_func", returnValue: returns("full", plain) },
    {
        name: "LabelFunc",
        call: "call_label_func",
        returnValue: returns("none", '<type name="utf8" c:type="const gchar*"/>'),
    },
    { name: "TokenFunc", call: "call_token_func", returnValue: returns("full", token) },
    { name: "VariantFunc", call: "call_variant_func", returnValue: returns("full", variant) },
    {
        name: "CheckFunc",
        call: "call_check_func",
        returnValue: returns("none", boolean),
        parameters: [parameter("error", "full", '<type name="GLib.Error" c:type="GError**"/>', out)],
    },
    {
        name: "CountedOutFunc",
        call: "call_counted_out_func",
        returnValue: returns("none", none),
        parameters: [parameter("counted", "full", countedSlot, out)],
    },
    {
        name: "ValuesOutFunc",
        call: "call_values_out_func",
        returnValue: returns("none", none),
        parameters: [parameter("values", "full", sizedValues(1), out), length],
    },
    {
        name: "FillPlainFunc",
        call: "call_fill_plain_func",
        returnValue: returns("none", none),
        parameters: [parameter("plain", "none", plain, callerAllocated)],
    },
];
const pointer = '<type name="gpointer" c:type="gpointer"/>';
const signal = (name: string, returnValue: string, parameters: string[]) =>
    `<glib:signal name="${name}" when="last">
       ${returnValue}
       <parameters>${parameters.join("")}</parameters>
     </glib:signal>`;

const jsResults = `
  <class name="Token" c:type="GtkxShapesToken" glib:type-name="GtkxShapesToken"
    glib:get-type="gtkx_shapes_token_get_type" glib:fundamental="1" glib:ref-func="gtkx_shapes_token_ref"
    glib:unref-func="gtkx_shapes_token_unref">
    ${constructor("token", token)}
    ${method("token", "get_value", returns("none", uint), token)}
  </class>
  <record name="Record" c:type="GtkxShapesRecord">
    <field name="value" writable="1">${uint}</field>
  </record>
  ${fn("new_variant", returns("full", variant), [parameter("value", "none", uint)])}
  ${fn("new_param", returns("full", paramSpec), [parameter("value", "none", uint)])}
  ${fn("new_error", returns("full", '<type name="GLib.Error" c:type="GError*"/>'), [parameter("code", "none", uint)])}
  <interface name="Provider" c:type="GtkxShapesProvider" glib:type-name="GtkxShapesProvider"
    glib:get-type="gtkx_shapes_provider_get_type" glib:type-struct="ProviderInterface">
    <prerequisite name="GObject.Object"/>
  </interface>
  <record name="ProviderInterface" c:type="GtkxShapesProviderInterface" glib:is-gtype-struct-for="Provider">
    <field name="g_iface"><type name="GObject.TypeInterface" c:type="GTypeInterface"/></field>
    ${providerSlots
        .map(
            (slot) =>
                `<field name="${slot.name}">
                   <callback name="${slot.name}">
                     ${"returnValue" in slot ? slot.returnValue : returns("none", none)}
                     <parameters>
                       ${parameter("self", "none", provider)}${"parameters" in slot ? slot.parameters.join("") : ""}
                     </parameters>
                   </callback>
                 </field>`,
        )
        .join("")}
  </record>
  ${providerSlots.map(({ name }) => fn(`use_${name}`, returns("none", uint), [parameter("provider", "none", provider)])).join("")}
  ${resultFuncs
      .map(
          ({ name, call, returnValue, parameters = [] }) =>
              `<callback name="${name}" c:type="GtkxShapes${name}">
                 ${returnValue}
                 <parameters>
                   ${parameters.join("")}${parameter("user_data", "none", pointer, ` closure="${String(parameters.length)}"`)}
                 </parameters>
               </callback>
               ${fn(call, returns("none", uint), [
                   parameter(
                       "func",
                       "none",
                       `<type name="${name}" c:type="GtkxShapes${name}"/>`,
                       ' scope="call" closure="1"',
                   ),
                   parameter("user_data", "none", pointer, ' nullable="1"'),
               ])}`,
      )
      .join("")}
  <class name="Emitter" c:type="GtkxShapesEmitter" parent="GObject.Object" glib:type-name="GtkxShapesEmitter"
    glib:get-type="gtkx_shapes_emitter_get_type" glib:type-struct="EmitterClass">
    ${callable("constructor", "new", "emitter_new", returns("full", emitter), [])}
    ${signal("out-value", returns("none", none), [parameter("value", "full", '<type name="guint" c:type="gpointer"/>', out)])}
    ${signal("fill-plain", returns("none", none), [parameter("plain", "none", plain, callerAllocated)])}
    ${signal("make-counted", returns("full", counted), [parameter("value", "none", uint)])}
    ${signal("make-items", returns("full", ptrArray(item)), [parameter("value", "none", uint)])}
  </class>
  <record name="EmitterClass" c:type="GtkxShapesEmitterClass" glib:is-gtype-struct-for="Emitter">
    <field name="parent_class"><type name="GObject.ObjectClass" c:type="GObjectClass"/></field>
  </record>
  ${fn("emit_out_value", returns("none", uint), [parameter("emitter", "none", emitter)])}
  ${fn("emit_fill_plain", returns("none", uint), [parameter("emitter", "none", emitter)])}
  ${fn("emit_make_counted", returns("none", uint), [
      parameter("emitter", "none", emitter),
      parameter("value", "none", uint),
  ])}
  ${fn("emit_make_items", returns("none", uint), [parameter("emitter", "none", emitter), parameter("value", "none", uint)])}
  ${fn("shift_record", returns("none", uint), [parameter("record", "none", record, inout)])}
  ${fn("replace_error", returns("none", none), [
      parameter("failure", "full", '<type name="GLib.Error" c:type="GError**"/>', inout),
  ])}
  ${fn("double_counts", returns("none", uint), [parameter("table", "full", hashTable(uint), inout)])}`;

const unowned = '<type name="Unowned" c:type="GtkxShapesUnowned*"/>';
const receiver = '<type name="Receiver" c:type="GtkxShapesReceiver*"/>';
const sender = '<type name="Sender" c:type="GtkxShapesSender*"/>';
const holder = '<type name="Holder" c:type="GtkxShapesHolder*"/>';
const gvalue = '<type name="GObject.Value" c:type="GValue*"/>';
const gsize = '<type name="gsize" c:type="gsize"/>';
const floating = parameter("floating", "full", '<type name="gboolean" c:type="gboolean*"/>', out);
const labelTable = '<type name="GLib.HashTable" c:type="GHashTable*"><type name="utf8"/><type name="utf8"/></type>';
const gvalueTable = `<type name="GLib.HashTable" c:type="GHashTable*"><type name="utf8"/>${gvalue}</type>`;
const sizedPlains = (lengthIndex: number) =>
    `<array length="${String(lengthIndex)}" zero-terminated="0" c:type="const GtkxShapesPlain*"><type name="Plain" c:type="GtkxShapesPlain"/></array>`;
const receiverSlots = [
    { name: "counted_none", hand: "handCountedNone", parameters: [parameter("counted", "none", counted)] },
    { name: "counted_full", hand: "handCountedFull", parameters: [parameter("counted", "full", counted)] },
    { name: "plain_none", hand: "handPlainNone", parameters: [parameter("plain", "none", plain)] },
    { name: "plain_full", hand: "handPlainFull", parameters: [parameter("plain", "full", plain)] },
    { name: "variant_none", hand: "handVariantNone", parameters: [parameter("variant", "none", variant)] },
    { name: "record_none", hand: "handRecordNone", parameters: [parameter("record", "none", record)] },
    {
        name: "error_none",
        hand: "handErrorNone",
        parameters: [parameter("error", "none", '<type name="GLib.Error" c:type="const GError*"/>')],
    },
    { name: "token_none", hand: "handTokenNone", parameters: [parameter("token", "none", token)] },
    { name: "list_item_none", hand: "handListItemNone", parameters: [parameter("items", "none", itemList)] },
    { name: "list_label_none", hand: "handListLabelNone", parameters: [parameter("labels", "none", list(utf8))] },
    {
        name: "list_counted_none",
        hand: "handListCountedNone",
        parameters: [parameter("counteds", "none", list(counted))],
    },
    { name: "strv_none", hand: "handStrvNone", parameters: [parameter("strv", "none", strv("gchar**"))] },
    {
        name: "byte_array_none",
        hand: "handByteArrayNone",
        parameters: [
            parameter(
                "bytes",
                "none",
                '<array name="GLib.ByteArray" c:type="GByteArray*"><type name="guint8" c:type="guint8"/></array>',
            ),
        ],
    },
    {
        name: "array_plain_none",
        hand: "handArrayPlainNone",
        parameters: [parameter("plains", "none", `<array name="GLib.Array" c:type="GArray*">${plain}</array>`)],
    },
    {
        name: "array_record_none",
        hand: "handArrayRecordNone",
        parameters: [
            parameter(
                "records",
                "none",
                '<array name="GLib.Array" c:type="GArray*"><type name="Record" c:type="GtkxShapesRecord"/></array>',
            ),
        ],
    },
    {
        name: "array_value_none",
        hand: "handArrayValueNone",
        parameters: [parameter("values", "none", `<array name="GLib.Array" c:type="GArray*">${uint}</array>`)],
    },
    {
        name: "plains_none",
        hand: "handPlainsNone",
        parameters: [parameter("plains", "none", `<array c:type="GtkxShapesPlain**">${plain}</array>`)],
    },
    {
        name: "sized_plains_none",
        hand: "handSizedPlainsNone",
        parameters: [parameter("plains", "none", sizedPlains(2)), parameter("length", "none", gsize)],
    },
    {
        name: "sized_items_none",
        hand: "handSizedItemsNone",
        parameters: [
            parameter(
                "items",
                "none",
                `<array length="2" zero-terminated="0" c:type="GtkxShapesItem**">${item}</array>`,
            ),
            parameter("length", "none", gsize),
        ],
    },
    {
        name: "sized_gvalues_none",
        hand: "handSizedGvaluesNone",
        parameters: [
            parameter(
                "values",
                "none",
                '<array length="2" zero-terminated="0" c:type="const GValue*"><type name="GObject.Value" c:type="GValue"/></array>',
            ),
            parameter("length", "none", gsize),
        ],
    },
    { name: "gvalue_table_none", hand: "handGvalueTableNone", parameters: [parameter("table", "none", gvalueTable)] },
    {
        name: "replace_counted",
        hand: "handReplaceCounted",
        parameters: [parameter("counted", "full", countedSlot, inout)],
    },
    { name: "replace_strv", hand: "handReplaceStrv", parameters: [parameter("strv", "full", strv("gchar***"), inout)] },
    {
        name: "fill_records",
        hand: "handFillRecords",
        parameters: [
            parameter(
                "records",
                "none",
                '<array length="2" zero-terminated="0" c:type="GtkxShapesRecord*"><type name="Record" c:type="GtkxShapesRecord"/></array>',
                ' caller-allocates="1"',
            ),
            parameter("length", "none", gsize),
        ],
    },
    {
        name: "fill_plain_full",
        hand: "handFillPlainFull",
        parameters: [parameter("plain", "full", plain, callerAllocated)],
    },
    { name: "param_none", hand: "handParamNone", parameters: [parameter("param", "none", paramSpec)] },
] as const;
const floatingReceiverSlots = [
    { name: "floating_unowned", parameters: [parameter("unowned", "none", unowned)] },
    { name: "floating_variant", parameters: [parameter("variant", "none", variant)] },
];
const readFuncs = [
    { name: "ReadGValueFunc", parameters: [parameter("value", "none", gvalue)] },
    { name: "TakePlainFunc", parameters: [parameter("plain", "full", plain)] },
    { name: "TakeCountedFunc", parameters: [parameter("counted", "full", counted)] },
    { name: "TakeItemFunc", parameters: [parameter("item", "full", item)] },
    { name: "TakeItemsFunc", parameters: [parameter("array", "full", ptrArray(item))] },
    { name: "ReadVariantFunc", parameters: [parameter("variant", "none", variant)] },
    { name: "ReadLabelTableFunc", parameters: [parameter("table", "none", labelTable)] },
    { name: "ReadGValueTableFunc", parameters: [parameter("table", "none", gvalueTable)] },
    {
        name: "ReadPlainsFunc",
        parameters: [parameter("plains", "none", sizedPlains(1)), parameter("length", "none", gsize)],
    },
    { name: "ReadTokenFunc", parameters: [parameter("token", "none", token)] },
    { name: "ReadUnownedFunc", parameters: [parameter("unowned", "none", unowned)] },
];
const funcHands = [
    { name: "hand_gvalue_to_func", func: "ReadGValueFunc" },
    { name: "hand_plain_to_func", func: "TakePlainFunc" },
    { name: "hand_counted_to_func", func: "TakeCountedFunc" },
    { name: "hand_item_to_func", func: "TakeItemFunc" },
    { name: "hand_items_to_func", func: "TakeItemsFunc" },
    { name: "hand_variant_to_func", func: "ReadVariantFunc" },
    { name: "hand_label_table_to_func", func: "ReadLabelTableFunc" },
    { name: "hand_gvalue_table_to_func", func: "ReadGValueTableFunc" },
    { name: "hand_plains_to_func", func: "ReadPlainsFunc" },
    { name: "hand_token_to_func", func: "ReadTokenFunc" },
    { name: "hand_floating_unowned_to_func", func: "ReadUnownedFunc", parameters: [floating] },
    { name: "hand_floating_variant_to_func", func: "ReadVariantFunc", parameters: [floating] },
];
const senderSignals = [
    { name: "gvalue", parameters: [parameter("value", "none", gvalue)] },
    {
        name: "ptr-array-item",
        parameters: [parameter("items", "none", `<array name="GLib.PtrArray" c:type="GPtrArray*">${item}</array>`)],
    },
    {
        name: "sized-items",
        parameters: [
            parameter("items", "none", `<array length="1" zero-terminated="0" c:type="gpointer">${item}</array>`),
            parameter("length", "none", uint),
        ],
    },
    {
        name: "list-counted",
        parameters: [parameter("counteds", "none", `<type name="GLib.List" c:type="gpointer">${counted}</type>`)],
    },
    { name: "values", parameters: [parameter("values", "none", `<array c:type="gpointer">${uint}</array>`)] },
    { name: "label-table", parameters: [parameter("table", "none", labelTable)] },
    { name: "floating-unowned", parameters: [parameter("unowned", "none", unowned)] },
    { name: "floating-variant", parameters: [parameter("variant", "none", variant)] },
    { name: "fill-gvalue", parameters: [parameter("value", "none", gvalue, callerAllocated)] },
];

const lentValues = `
  <class name="Unowned" c:type="GtkxShapesUnowned" parent="GObject.InitiallyUnowned"
    glib:type-name="GtkxShapesUnowned" glib:get-type="gtkx_shapes_unowned_get_type" glib:type-struct="UnownedClass">
    ${method("unowned", "get_value", returns("none", uint), unowned)}
  </class>
  <record name="UnownedClass" c:type="GtkxShapesUnownedClass" glib:is-gtype-struct-for="Unowned">
    <field name="parent_class"><type name="GObject.InitiallyUnownedClass" c:type="GInitiallyUnownedClass"/></field>
  </record>
  <interface name="Receiver" c:type="GtkxShapesReceiver" glib:type-name="GtkxShapesReceiver"
    glib:get-type="gtkx_shapes_receiver_get_type" glib:type-struct="ReceiverInterface">
    <prerequisite name="GObject.Object"/>
  </interface>
  <record name="ReceiverInterface" c:type="GtkxShapesReceiverInterface" glib:is-gtype-struct-for="Receiver">
    <field name="g_iface"><type name="GObject.TypeInterface" c:type="GTypeInterface"/></field>
    ${[...receiverSlots, ...floatingReceiverSlots]
        .map(
            (slot) =>
                `<field name="${slot.name}">
                   <callback name="${slot.name}">
                     ${returns("none", none)}
                     <parameters>${parameter("self", "none", receiver)}${slot.parameters.join("")}</parameters>
                   </callback>
                 </field>`,
        )
        .join("")}
  </record>
  ${receiverSlots.map(({ name }) => fn(`hand_${name}`, returns("none", uint), [parameter("receiver", "none", receiver)])).join("")}
  ${floatingReceiverSlots
      .map(({ name }) => fn(`hand_${name}`, returns("none", uint), [parameter("receiver", "none", receiver), floating]))
      .join("")}
  ${readFuncs
      .map(
          ({ name, parameters }) =>
              `<callback name="${name}" c:type="GtkxShapes${name}">
                 ${returns("none", none)}
                 <parameters>
                   ${parameters.join("")}${parameter("user_data", "none", pointer, ` closure="${String(parameters.length)}"`)}
                 </parameters>
               </callback>`,
      )
      .join("")}
  ${funcHands
      .map(({ name, func, parameters = [] }) =>
          fn(name, returns("none", uint), [
              parameter(
                  "func",
                  "none",
                  `<type name="${func}" c:type="GtkxShapes${func}"/>`,
                  ' scope="call" closure="1"',
              ),
              parameter("user_data", "none", pointer, ' nullable="1"'),
              ...parameters,
          ]),
      )
      .join("")}
  <class name="Sender" c:type="GtkxShapesSender" parent="GObject.Object" glib:type-name="GtkxShapesSender"
    glib:get-type="gtkx_shapes_sender_get_type" glib:type-struct="SenderClass">
    ${callable("constructor", "new", "sender_new", returns("full", sender), [])}
    ${senderSignals.map(({ name, parameters }) => signal(name, returns("none", none), parameters)).join("")}
  </class>
  <record name="SenderClass" c:type="GtkxShapesSenderClass" glib:is-gtype-struct-for="Sender">
    <field name="parent_class"><type name="GObject.ObjectClass" c:type="GObjectClass"/></field>
  </record>
  ${senderSignals
      .map(({ name }) =>
          fn(`hand_${name.replaceAll("-", "_")}_to_handlers`, returns("none", uint), [
              parameter("sender", "none", sender),
              ...(name.startsWith("floating-") ? [floating] : []),
          ]),
      )
      .join("")}
  <class name="Holder" c:type="GtkxShapesHolder" parent="GObject.Object" glib:type-name="GtkxShapesHolder"
    glib:get-type="gtkx_shapes_holder_get_type" glib:type-struct="HolderClass">
    <implements name="Gio.Initable"/>
    ${callable("constructor", "new", "holder_new", returns("full", holder), [])}
    <property name="labels" writable="1" transfer-ownership="full">${labelTable}</property>
    <property name="items" writable="1" transfer-ownership="none">${ptrArray(item)}</property>
    <property name="counteds" writable="1" transfer-ownership="none">${ptrArray(counted)}</property>
    <property name="plains" writable="1" transfer-ownership="none">${ptrArray(plain)}</property>
    <property name="names" writable="1" transfer-ownership="none">${ptrArray(utf8)}</property>
  </class>
  <record name="HolderClass" c:type="GtkxShapesHolderClass" glib:is-gtype-struct-for="Holder">
    <field name="parent_class"><type name="GObject.ObjectClass" c:type="GObjectClass"/></field>
  </record>`;

const shapesParam = '<type name="Param" c:type="GtkxShapesParam*"/>';
const paramSpecSlot = '<type name="GObject.ParamSpec" c:type="GParamSpec**"/>';
const valueParameter = parameter("value", "none", uint);
const floatingParameter = parameter("floating", "none", boolean);
const fullParams = `
  <class name="Param" c:type="GtkxShapesParam" parent="GObject.ParamSpec" glib:type-name="GtkxShapesParam"
    glib:get-type="gtkx_shapes_param_get_type" glib:fundamental="1">
    ${callable("constructor", "new", "param_new", returns("full", shapesParam), [valueParameter, floatingParameter])}
    ${callable("method", "copy", "param_copy", returns("full", paramSpec), [
        `<instance-parameter name="self" transfer-ownership="none">${shapesParam}</instance-parameter>`,
        floatingParameter,
    ])}
  </class>
  ${fn("get_param_value", returns("none", uint), [parameter("param", "none", paramSpec)])}
  ${fn("keep_param", returns("none", none), [parameter("param", "none", paramSpec)])}
  ${fn("return_param", returns("full", paramSpec), [valueParameter, floatingParameter])}
  ${fn("out_param", returns("none", none), [
      valueParameter,
      floatingParameter,
      parameter("param", "full", paramSpecSlot, out),
  ])}
  ${fn("replace_param", returns("none", none), [
      valueParameter,
      floatingParameter,
      parameter("param", "full", paramSpecSlot, ' direction="inout" caller-allocates="0"'),
  ])}
  ${fn("return_param_list", returns("full", list(paramSpec)), [floatingParameter])}
  ${fn(
      "return_params_container",
      returns("container", `<array length="0" zero-terminated="0" c:type="GParamSpec**">${paramSpec}</array>`),
      [length],
  )}
  ${fn("return_param_value", returns("full", '<type name="GObject.Value" c:type="GValue*"/>'), [
      valueParameter,
      floatingParameter,
  ])}
  ${asyncPair("param", [valueParameter, floatingParameter], returns("full", paramSpec))}
  ${asyncPair("out_param", [valueParameter, floatingParameter], returns("none", boolean), [
      parameter("param", "full", paramSpecSlot, out),
  ])}`;

writeFileSync(
    join(directory, "GtkxShapes-1.0.gir"),
    `<?xml version="1.0"?>
     <repository version="1.2" xmlns="http://www.gtk.org/introspection/core/1.0"
       xmlns:c="http://www.gtk.org/introspection/c/1.0" xmlns:glib="http://www.gtk.org/introspection/glib/1.0">
       <include name="GObject" version="2.0"/>
       <include name="Gio" version="2.0"/>
       <namespace name="GtkxShapes" version="1.0" shared-library="${library}" c:identifier-prefixes="GtkxShapes"
         c:symbol-prefixes="gtkx_shapes">
         ${values}
         ${callResults}
         ${callArguments}
         ${jsResults}
         ${lentValues}
         ${fullParams}
       </namespace>
     </repository>`,
);
const linkDir = join(directory, "link");
await runCodegen({
    libraries: ["GtkxShapes-1.0"],
    girPath: resolveGirPath([directory], directory),
    gi: { storeDir: join(directory, "store"), linkDir, version: runtimeManifest.version },
});

type Value = { getValue: () => number };
type Variant = { getUint32: () => number };
type Field = { value: number };
type GValue = {
    getObject: () => Value;
    getString: () => string;
    init: (type: unknown) => void;
    setObject: (object: Value) => void;
};
type Emitter = {
    connect: ((signal: "out-value", handler: () => number) => number) &
        ((signal: "fill-plain", handler: (plain: Field) => void) => number) &
        ((signal: "make-counted", handler: (value: number) => Value) => number) &
        ((signal: "make-items", handler: (value: number) => Value[]) => number);
};
type SenderSignals = {
    gvalue: (value: GValue) => void;
    "ptr-array-item": (items: Value[]) => void;
    "sized-items": (items: Value[]) => void;
    "list-counted": (counteds: Value[]) => void;
    values: (values: number[]) => void;
    "label-table": (table: Map<string, string>) => void;
    "floating-unowned": (unowned: Value) => void;
    "floating-variant": (variant: Variant) => void;
    "fill-gvalue": (value: GValue) => void;
};
type Sender = { connect: <K extends keyof SenderSignals>(signal: K, handler: SenderSignals[K]) => number };
type Holder = {
    labels: Map<string, string> | null;
    items: Value[] | null;
    counteds: Value[] | null;
    plains: Value[] | null;
    names: string[] | null;
};
type HandedToHandlers =
    | "handGvalueToHandlers"
    | "handPtrArrayItemToHandlers"
    | "handSizedItemsToHandlers"
    | "handListCountedToHandlers"
    | "handValuesToHandlers"
    | "handLabelTableToHandlers"
    | "handFillGvalueToHandlers";
const Shapes = (await import(join(linkDir, "gtkxshapes", "index.js"))) as {
    Item: { new: (value: number) => Value };
    Counted: { new: (value: number) => Value };
    Plain: new (fields: Field) => Value & Field;
    Token: { new: (value: number) => Value };
    Record: new (fields: Field) => Field;
    Provider: Interface<never>;
    Emitter: { new: () => Emitter };
    live: () => number;
    release: () => void;
    outVariant: (value: number) => Variant;
    outCounted: (value: number) => Value;
    outItem: (value: number) => Value;
    shareItems: () => Value[];
    outItems: () => Value[];
    doublePlain: (plain: Value) => void;
    replaceCounted: (counted: Value) => Value;
    replaceItems: (items: Value[]) => Value[];
    swapItems: (items: Value[]) => Value[];
    itemListAsync: () => Promise<Value[]>;
    itemsAsync: () => Promise<Value[]>;
    variantAsync: (value: number) => Promise<Variant>;
    countedAsync: (value: number) => Promise<Value>;
    labelAsync: (value: number) => Promise<string | null>;
    itemAsync: (value: number) => Promise<Value>;
    sumItemList: (list: Value[]) => number;
    sumItemArray: (array: Value[]) => number;
    sumItemPtrArray: (array: Value[]) => number;
    sumCodesToZero: (codes: Uint16Array | Uint32Array | number[]) => number;
    sumValuesToZero: (values: Uint16Array | Uint32Array | number[]) => number;
    takeValue: (value: object) => number;
    takeBytes: (bytes: number[]) => number;
    newVariant: (value: number) => Variant;
    newParam: (value: number) => object;
    callPlainFunc: (func: () => Field) => number;
    callLabelFunc: (func: () => string) => number;
    callTokenFunc: (func: () => Value) => number;
    callVariantFunc: (func: () => Variant) => number;
    newError: (code: number) => object;
    callCheckFunc: (func: () => [boolean, object]) => number;
    emitOutValue: (emitter: Emitter) => number;
    emitFillPlain: (emitter: Emitter) => number;
    emitMakeCounted: (emitter: Emitter, value: number) => number;
    emitMakeItems: (emitter: Emitter, value: number) => number;
    callCountedOutFunc: (func: () => Value) => number;
    callValuesOutFunc: (func: () => number[]) => number;
    callFillPlainFunc: (func: (plain: Field) => void) => number;
    shiftRecord: (record: Field) => number;
    replaceError: (failure: object) => { code: number; message: string };
    doubleCounts: (table: Map<string, number>) => [number, Map<string, number>];
    Receiver: Interface<never>;
    Sender: { new: () => Sender };
    Holder: { new: () => Holder } & (new () => TypedClass & { init: (cancellable: null) => boolean });
    handFloatingUnowned: (receiver: object) => [number, boolean];
    handFloatingVariant: (receiver: object) => [number, boolean];
    handGvalueToFunc: (func: (value: GValue) => void) => number;
    handPlainToFunc: (func: (plain: Value & Field) => void) => number;
    handCountedToFunc: (func: (counted: Value) => void) => number;
    handItemToFunc: (func: (item: Value) => void) => number;
    handItemsToFunc: (func: (items: Value[]) => void) => number;
    handVariantToFunc: (func: (variant: Variant) => void) => number;
    handLabelTableToFunc: (func: (table: Map<string, string>) => void) => number;
    handGvalueTableToFunc: (func: (table: Map<string, GValue>) => void) => number;
    handPlainsToFunc: (func: (plains: Field[]) => void) => number;
    handTokenToFunc: (func: (token: Value) => void) => number;
    handFloatingUnownedToFunc: (func: (unowned: Value) => void) => [number, boolean];
    handFloatingVariantToFunc: (func: (variant: Variant) => void) => [number, boolean];
    handFloatingUnownedToHandlers: (sender: Sender) => [number, boolean];
    handFloatingVariantToHandlers: (sender: Sender) => [number, boolean];
    Param: { new: (value: number, floating: boolean) => { copy: (floating: boolean) => object } };
    getParamValue: (param: object) => number;
    keepParam: (param: object) => void;
    returnParam: (value: number, floating: boolean) => object;
    outParam: (value: number, floating: boolean) => object;
    replaceParam: (value: number, floating: boolean, param: object) => object;
    returnParamList: (floating: boolean) => object[];
    returnParamsContainer: () => object[];
    returnParamValue: (value: number, floating: boolean) => object;
    paramAsync: (value: number, floating: boolean) => Promise<object>;
    outParamAsync: (value: number, floating: boolean) => Promise<object>;
} & Record<(typeof containerReturns)[number]["jsName"], () => Value[]> &
    Record<(typeof providerSlots)[number]["use"], (provider: object) => number> &
    Record<(typeof receiverSlots)[number]["hand"], (receiver: object) => number> &
    Record<HandedToHandlers, (sender: Sender) => number>;
const GObject = (await import(join(linkDir, "gobject", "index.js"))) as {
    Object: new () => TypedClass;
    Value: new () => { init: (type: unknown) => void; setObject: (object: Value) => void };
    getProperty: <T extends object, K extends keyof T>(object: T, name: K) => T[K];
    setProperty: <T extends object, K extends keyof T>(object: T, name: K, value: T[K]) => void;
};
const GLib = (await import(join(linkDir, "glib", "index.js"))) as {
    LogLevelFlags: { LEVEL_CRITICAL: number };
    logSetHandler: (
        domain: string,
        level: number,
        handler: (domain: string, level: number, message: string) => void,
    ) => number;
    logRemoveHandler: (domain: string, handler: number) => void;
};

/** Each container a fixture function returns, named by its cell in the leak coverage matrix. */
const returnedContainers = containerReturns.map(({ cell, jsName }) => ({ cell, call: Shapes[jsName] }));

/**
 * Fails the test unless garbage collection releases every value `produce` returns and the fixture then holds no
 * object, reference-counted record or variant it created.
 */
const expectFixtureReleased = async (
    produce: () => Iterable<object> | PromiseLike<Iterable<object>>,
): Promise<void> => {
    await expectReleased(produce);
    expect(await didSettle(() => Shapes.live() === 0)).toBe(true);
};

export type { Field, GValue, SenderSignals, Value, Variant };
export { expectFixtureReleased, GLib, GObject, returnedContainers, Shapes };
