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
const item = '<type name="Item" c:type="GtkxShapesItem*"/>';
const counted = '<type name="Counted" c:type="GtkxShapesCounted*"/>';
const countedSlot = '<type name="Counted" c:type="GtkxShapesCounted**"/>';
const plain = '<type name="Plain" c:type="GtkxShapesPlain*"/>';
const variant = '<type name="GLib.Variant" c:type="GVariant*"/>';
const variantSlot = '<type name="GLib.Variant" c:type="GVariant**"/>';
const itemList = `<type name="GLib.List" c:type="GList*">${item}</type>`;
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
  ${fn("out_variant", returns("none", none), [
      parameter("value", "none", uint),
      parameter("variant", "full", variantSlot, ' direction="out" caller-allocates="0"'),
  ])}
  ${fn("out_counted", returns("none", none), [
      parameter("value", "none", uint),
      parameter("counted", "full", countedSlot, ' direction="out" caller-allocates="0"'),
  ])}
  ${fn("double_plain", returns("none", none), [
      parameter("plain", "none", plain, ' direction="inout" caller-allocates="0"'),
  ])}
  ${fn("replace_counted", returns("none", none), [
      parameter("counted", "full", countedSlot, ' direction="inout" caller-allocates="0"'),
  ])}
  ${asyncPair("item_list", [], returns("full", itemList))}
  ${asyncPair("variant", [parameter("value", "none", uint)], returns("full", variant))}
  ${asyncPair("counted", [parameter("value", "none", uint)], returns("full", counted))}
  ${asyncPair(
      "label",
      [parameter("value", "none", uint)],
      returns("none", '<type name="gboolean" c:type="gboolean"/>'),
      [
          parameter(
              "label",
              "full",
              '<type name="utf8" c:type="gchar**"/>',
              ' direction="out" caller-allocates="0" nullable="1"',
          ),
      ],
  )}`;

const callArguments = `
  ${fn("sum_item_list", returns("none", uint), [parameter("list", "none", itemList)])}
  ${fn("sum_item_array", returns("none", uint), [
      parameter("array", "none", `<array length="1" zero-terminated="0" c:type="GtkxShapesItem**">${item}</array>`),
      parameter("length", "none", '<type name="gsize" c:type="gsize"/>'),
  ])}
  ${fn("sum_item_ptr_array", returns("none", uint), [
      parameter("array", "none", `<array name="GLib.PtrArray" c:type="GPtrArray*">${item}</array>`),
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
const Shapes = (await import(join(linkDir, "gtkxshapes", "index.js"))) as {
    Item: { new: (value: number) => Value };
    Counted: { new: (value: number) => Value };
    Plain: new (fields: { value: number }) => Value & { value: number };
    live: () => number;
    release: () => void;
    outVariant: (value: number) => Variant;
    outCounted: (value: number) => Value;
    doublePlain: (plain: Value) => void;
    replaceCounted: (counted: Value) => Value;
    itemListAsync: () => Promise<Value[]>;
    variantAsync: (value: number) => Promise<Variant>;
    countedAsync: (value: number) => Promise<Value>;
    labelAsync: (value: number) => Promise<string | null>;
    sumItemList: (list: Value[]) => number;
    sumItemArray: (array: Value[]) => number;
    sumItemPtrArray: (array: Value[]) => number;
    takeValue: (value: object) => number;
    takeBytes: (bytes: number[]) => number;
} & Record<(typeof containerReturns)[number]["jsName"], () => Value[]>;
const GObject = (await import(join(linkDir, "gobject", "index.js"))) as {
    Value: new () => { init: (type: unknown) => void; setObject: (object: Value) => void };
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

export { expectFixtureReleased, GObject, returnedContainers, Shapes };
