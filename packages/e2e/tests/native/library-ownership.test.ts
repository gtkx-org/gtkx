import type * as Gio from "@gtkx/gi/gio";
import type * as GLib from "@gtkx/gi/glib";
import type * as GObject from "@gtkx/gi/gobject";
import runtimeManifest from "@gtkx/runtime/package.json" with { type: "json" };
import { resolveExecutable } from "@gtkx/utils";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, expect, test } from "vitest";
import { resolveGirPath, runCodegen } from "../../../codegen/src/index.js";
import { drainGC, expectReleased } from "./helpers/memory.js";

type ContentType = { simple: () => string };

type Filter = Record<
    "filter" | "complete" | "vfuncFilter" | "vfuncComplete",
    (input: Uint8Array, prespace: number) => [Iterable<number>, number]
>;

type Address = { addMember: (member: Address) => void; format: () => string };

type Stream = {
    length: () => number;
    setByteArray: (array: Uint8Array) => void;
    setOwner: (isOwner: boolean) => void;
};

const directory = mkdtempSync(join(tmpdir(), "gtkx-library-ownership-"));
const library = join(directory, "libgtkx-library-ownership.so");

const compileFlags = execFileSync(resolveExecutable("pkg-config"), ["--cflags", "--libs", "gio-2.0"], {
    encoding: "utf8",
})
    .trim()
    .split(/\s+/);

const type = (name: string, cType: string) => `<type name="${name}" c:type="${cType}"/>`;

const nothing = `<return-value transfer-ownership="none">${type("none", "void")}</return-value>`;

const returns = (content: string, transfer = "full") =>
    `<return-value transfer-ownership="${transfer}">${content}</return-value>`;

const parameter = (name: string, content: string, attributes = 'transfer-ownership="none"') =>
    `<parameter name="${name}" ${attributes}>${content}</parameter>`;

const output = (name: string, content: string) =>
    parameter(name, content, 'direction="out" caller-allocates="0" transfer-ownership="full"');

const optionalOutput = (name: string, content: string) =>
    parameter(
        name,
        content,
        'direction="inout" caller-allocates="0" transfer-ownership="full" nullable="1" optional="1" allow-none="1"',
    );

const self = (name: string, cType: string) =>
    `<instance-parameter name="self" transfer-ownership="none">${type(name, cType)}</instance-parameter>`;

const signature = (result: string, ...parameters: string[]) =>
    `${result}<parameters>${parameters.join("")}</parameters>`;

const callable = (tag: string, identifier: string, name: string, contents: string) =>
    `<${tag} name="${name}" c:identifier="${identifier}">${contents}</${tag}>`;

const repository = (namespace: string, version: string, symbolPrefix: string, content: string) =>
    writeFileSync(
        join(directory, `${namespace}-${version}.gir`),
        `<?xml version="1.0"?>
         <repository version="1.2" xmlns="http://www.gtk.org/introspection/core/1.0"
           xmlns:c="http://www.gtk.org/introspection/c/1.0" xmlns:glib="http://www.gtk.org/introspection/glib/1.0">
           <include name="Gio" version="2.0"/>
           <namespace name="${namespace}" version="${version}" shared-library="${library}"
             c:identifier-prefixes="${namespace}" c:symbol-prefixes="${symbolPrefix}">${content}</namespace>
         </repository>`,
    );

const bytes = (length: number, cType: string) =>
    `<array length="${length}" zero-terminated="0" c:type="${cType}"><type name="guint8"/></array>`;

const strings = (cType: string) => `<array name="GLib.PtrArray" c:type="${cType}"><type name="utf8"/></array>`;

const filterSignature = signature(
    nothing,
    self("MimeFilter", "CamelMimeFilter*"),
    parameter("in", bytes(1, "const gchar*")),
    parameter("len", type("gsize", "gsize")),
    parameter("prespace", type("gsize", "gsize")),
    output("out", bytes(4, "gchar**")),
    output("outlen", type("gsize", "gsize*")),
    output("outprespace", type("gsize", "gsize*")),
);

const filterSlot = (name: string) => `
    ${callable("method", `camel_mime_filter_${name}`, name, filterSignature)}
    <virtual-method name="${name}" invoker="${name}">${filterSignature}</virtual-method>`;

const filterField = (name: string) => `
    <field name="${name}"><callback name="${name}">${filterSignature
        .replace('<instance-parameter name="self"', '<parameter name="self"')
        .replace("</instance-parameter>", "</parameter>")
        .replace('length="1"', 'length="2"')
        .replace('length="4"', 'length="5"')}</callback></field>`;

const address = type("HeaderAddress", "CamelHeaderAddress*");
const addresses = `<array c:type="CamelHeaderAddress**">${address}</array>`;
const byteArray = `<array name="GLib.ByteArray" c:type="GByteArray*">${type("guint8", "guint8")}</array>`;
const stream = type("Stream", "GMimeStream*");
const file = type("Gio.File", "GFile*");

const encode = (text: string) => new TextEncoder().encode(text);
const decode = (data: Iterable<number>) => new TextDecoder().decode(Uint8Array.from(data));
const readBytes = (bytes: GLib.Bytes) => decode(bytes.getData() ?? []);

const expectSameAfterCollection = async <T extends object>(read: () => T, describe: (value: T) => unknown) => {
    const described = describe(read());
    await expectReleased(() => [read()]);
    expect(describe(read())).toEqual(described);

    return described;
};

execFileSync(resolveExecutable("gcc"), [
    "-shared",
    "-fPIC",
    "-fsanitize=address",
    "-Wall",
    "-Wextra",
    "-Werror",
    join(import.meta.dirname, "fixtures/library-ownership.c"),
    "-o",
    library,
    ...compileFlags,
]);

repository(
    "Camel",
    "1.2",
    "camel",
    `<record name="ContentType" c:type="CamelContentType" glib:type-name="CamelContentType"
       glib:get-type="camel_content_type_get_type">
       ${callable("method", "camel_content_type_simple", "simple", signature(returns(type("utf8", "gchar*")), self("ContentType", "CamelContentType*")))}
     </record>
     <record name="HeaderAddress" c:type="CamelHeaderAddress" glib:type-name="CamelHeaderAddress"
       glib:get-type="camel_header_address_get_type">
       ${callable("constructor", "camel_header_address_new_name", "new_name", signature(returns(address), parameter("name", type("utf8", "const gchar*"))))}
       ${callable("method", "camel_header_address_add_member", "add_member", signature(nothing, self("HeaderAddress", "CamelHeaderAddress*"), parameter("member", address)))}
       ${callable("method", "camel_header_address_format", "format", signature(returns(type("utf8", "gchar*")), self("HeaderAddress", "CamelHeaderAddress*")))}
       ${callable("function", "camel_header_address_list_append", "list_append", signature(nothing, parameter("addrlistp", addresses), parameter("addr", address)))}
       ${callable("function", "camel_header_address_list_append_list", "list_append_list", signature(nothing, parameter("addrlistp", addresses), parameter("addrs", addresses)))}
       ${callable("function", "camel_header_address_list_clear", "list_clear", signature(nothing, parameter("addrlistp", addresses)))}
     </record>
     <class name="MimeFilter" c:type="CamelMimeFilter" parent="GObject.Object" glib:type-name="CamelMimeFilter"
       glib:get-type="camel_mime_filter_get_type" glib:type-struct="MimeFilterClass">
       ${filterSlot("filter")}${filterSlot("complete")}
     </class>
     <record name="MimeFilterClass" c:type="CamelMimeFilterClass" glib:is-gtype-struct-for="MimeFilter">
       <field name="parent_class">${type("GObject.ObjectClass", "GObjectClass")}</field>
       ${filterField("filter")}${filterField("complete")}
     </record>
     ${callable("function", "camel_mime_parser_content_type", "parser_content_type", signature(returns(type("ContentType", "CamelContentType*"))))}
     ${callable(
         "function",
         "camel_mime_parser_step",
         "parser_step",
         signature(
             returns(type("gint", "gint"), "none"),
             optionalOutput("databuffer", bytes(1, "gchar**")),
             optionalOutput("datalength", type("gsize", "gsize*")),
         ),
     )}
     ${callable("function", "camel_html_parser_attr_list", "attr_list", signature(returns(strings("const GPtrArray*"), "none"), optionalOutput("values", strings("const GPtrArray**"))))}
     ${callable(
         "function",
         "camel_strstrcase",
         "strstrcase",
         signature(
             returns(type("utf8", "gchar*")),
             parameter("haystack", type("utf8", "const gchar*")),
             parameter("needle", type("utf8", "const gchar*")),
         ),
     )}
     ${callable(
         "function",
         "camel_pstring_add",
         "pstring_add",
         signature(
             returns(type("utf8", "const gchar*"), "none"),
             parameter("string", type("utf8", "gchar*")),
             parameter("own", type("gboolean", "gboolean")),
         ),
     )}
     ${callable("function", "camel_db_sqlize_string", "sqlize_string", signature(returns(type("utf8", "gchar*")), parameter("string", type("utf8", "const gchar*"))))}`,
);

repository(
    "GMime",
    "3.0",
    "g_mime",
    `<class name="Stream" c:type="GMimeStream" parent="GObject.Object" glib:type-name="GMimeStream"
       glib:get-type="g_mime_stream_get_type">
       ${callable("method", "g_mime_stream_length", "length", signature(returns(type("guint", "guint"), "none"), self("Stream", "GMimeStream*")))}
       ${callable("method", "g_mime_stream_mem_set_byte_array", "set_byte_array", signature(nothing, self("Stream", "GMimeStream*"), parameter("array", byteArray)))}
       ${callable("method", "g_mime_stream_mem_set_owner", "set_owner", signature(nothing, self("Stream", "GMimeStream*"), parameter("owner", type("gboolean", "gboolean"))))}
     </class>
     ${callable("function", "g_mime_stream_gio_new", "stream_gio_new", signature(returns(stream), parameter("file", file)))}
     ${callable(
         "function",
         "g_mime_stream_gio_new_with_bounds",
         "stream_gio_new_with_bounds",
         signature(
             returns(stream),
             parameter("file", file),
             parameter("start", type("gint64", "gint64")),
             parameter("end", type("gint64", "gint64")),
         ),
     )}
     ${callable("function", "g_mime_stream_mem_new_with_byte_array", "stream_mem_new_with_byte_array", signature(returns(stream), parameter("array", byteArray)))}
     ${callable("function", "g_mime_certificate_list_get_certificate", "get_certificate", signature(returns(type("Gio.SimpleAction", "GSimpleAction*"))))}`,
);

repository(
    "Gcr",
    "4",
    "gcr",
    callable(
        "function",
        "gcr_general_name_get_value_raw",
        "get_value_raw",
        signature(returns(type("GLib.Bytes", "GBytes*"))),
    ),
);

repository(
    "Uhm",
    "1.0",
    "uhm",
    [
        ...["request_body", "request_headers", "response_body", "response_headers"].map((part) =>
            callable(
                "function",
                `uhm_message_get_${part}`,
                `get_${part}`,
                signature(returns(type("GLib.Bytes", "GBytes*"))),
            ),
        ),
        callable("function", "uhm_message_get_uri", "get_uri", signature(returns(type("GLib.Uri", "GUri*")))),
    ].join(""),
);

const action = type("Gio.SimpleAction", "GSimpleAction*");

repository(
    "Gegl",
    "0.4",
    "gegl",
    `${callable(
        "function",
        "gegl_node_get_consumers",
        "get_consumers",
        signature(
            returns(type("gint", "gint"), "none"),
            output("nodes", `<array c:type="GSimpleAction***">${action}</array>`),
            output("pads", `<array c:type="const gchar***">${type("utf8", "gchar**")}</array>`),
        ),
    )}
     ${callable("function", "gegl_processor_get_buffer", "get_buffer", signature(returns(action)))}
     ${callable("function", "gegl_metadata_store_declare", "declare", signature(nothing, parameter("pspec", type("GObject.ParamSpec", "GParamSpec*"))))}
     ${callable("function", "gegl_metadata_store_get_declared", "get_declared", signature(returns(type("utf8", "const gchar*"), "none")))}`,
);

repository(
    "GESTimeline",
    "1.0",
    "ges_timeline",
    `${callable("function", "ges_timeline_save_to_uri", "save_to_uri", signature(returns(type("gboolean", "gboolean"), "none"), parameter("formatter_asset", action, 'transfer-ownership="none" nullable="1" allow-none="1"')))}
     ${callable("function", "ges_timeline_get_pad_for_track", "get_pad_for_track", signature(returns(action, "none")))}
     ${callable("function", "ges_timeline_remove_pad", "remove_pad", signature(nothing))}`,
);

const linkDir = join(directory, "link");

await runCodegen({
    libraries: ["Camel-1.2", "GMime-3.0", "Gcr-4", "Uhm-1.0", "Gegl-0.4", "GESTimeline-1.0"],
    girPath: resolveGirPath([directory], directory),
    gi: { storeDir: join(directory, "store"), linkDir, version: runtimeManifest.version },
});

const { SimpleAction, Vfs } = (await import(join(linkDir, "gio", "index.js"))) as typeof Gio;
const { ParamFlags, paramSpecBoolean } = (await import(join(linkDir, "gobject", "index.js"))) as typeof GObject;

const Camel = (await import(join(linkDir, "camel", "index.js"))) as {
    HeaderAddress: {
        newName: (name: string) => Address;
        listAppend: (list: Address[], address: Address) => void;
        listAppendList: (list: Address[], addresses: Address[]) => void;
        listClear: (list: Address[]) => void;
    };
    MimeFilter: new () => Filter;
    attrList: () => [string[], string[]];
    parserContentType: () => ContentType;
    parserStep: () => [number, Iterable<number>];
    pstringAdd: (string: string, own: boolean) => string;
    sqlizeString: (string: string) => string;
    strstrcase: (haystack: string, needle: string) => string;
};

const GMime = (await import(join(linkDir, "gmime", "index.js"))) as {
    getCertificate: () => Gio.SimpleAction;
    streamGioNew: (file: Gio.File) => Stream;
    streamGioNewWithBounds: (file: Gio.File, start: bigint, end: bigint) => Stream;
    streamMemNewWithByteArray: (array: Uint8Array) => Stream;
};

const Gcr = (await import(join(linkDir, "gcr", "index.js"))) as { getValueRaw: () => GLib.Bytes };

const Uhm = (await import(join(linkDir, "uhm", "index.js"))) as Record<
    "getRequestBody" | "getRequestHeaders" | "getResponseBody" | "getResponseHeaders",
    () => GLib.Bytes
> & { getUri: () => GLib.Uri };

const Gegl = (await import(join(linkDir, "gegl", "index.js"))) as {
    declare: (spec: GObject.ParamSpec) => void;
    getBuffer: () => Gio.SimpleAction;
    getConsumers: () => [number, Gio.SimpleAction[], string[]];
    getDeclared: () => string;
};

const GESTimeline = (await import(join(linkDir, "gestimeline", "index.js"))) as {
    getPadForTrack: () => Gio.SimpleAction;
    removePad: () => void;
    saveToUri: (formatterAsset: Gio.SimpleAction | null) => boolean;
};

afterAll(() => rmSync(directory, { recursive: true, force: true }));

test("reads the data and the content type that a Camel parser keeps", async () => {
    const steps = [Camel.parserStep(), Camel.parserStep()];

    expect(steps.map(([state, data]) => [state, decode(data)])).toEqual([
        [1, "hello"],
        [1, "hello"],
    ]);

    expect([Camel.attrList(), Camel.attrList()]).toEqual([
        [["href"], ["x"]],
        [["href"], ["x"]],
    ]);

    expect(await expectSameAfterCollection(Camel.parserContentType, (type) => type.simple())).toBe("text/plain");
});

test("reads the output that a Camel filter keeps, from its methods and its virtual functions", () => {
    const filter = new Camel.MimeFilter();

    for (const name of ["filter", "complete", "vfuncFilter", "vfuncComplete"] as const) {
        const outputs = ["one", "two"].map((text) => filter[name](encode(text), 2));

        expect(outputs.map(([data, prespace]) => [decode(data), prespace])).toEqual([
            ["ONE", 2],
            ["TWO", 2],
        ]);
    }
});

test("reads the strings that Camel keeps and gives it those it takes over", () => {
    expect([Camel.strstrcase("Hello World", "world"), Camel.strstrcase("Hello World", "world")]).toEqual([
        "World",
        "World",
    ]);

    expect([Camel.sqlizeString("one"), Camel.sqlizeString("two")]).toEqual(["'one'", "'two'"]);
    expect([Camel.pstringAdd("pooled", true), Camel.pstringAdd("pooled", true)]).toEqual(["pooled", "pooled"]);
});

test("gives a Camel address list and group the addresses added to them", async () => {
    const { HeaderAddress } = Camel;
    const first = HeaderAddress.newName("first");

    await expectReleased(() => {
        const group = HeaderAddress.newName("group");
        const members = [HeaderAddress.newName("ada"), HeaderAddress.newName("bob")];

        for (const member of members) {
            group.addMember(member);
        }

        HeaderAddress.listAppend([first], group);
        const last = HeaderAddress.newName("last");
        HeaderAddress.listAppendList([first], [last]);

        return [group, ...members, last];
    });

    expect(first.format()).toBe("first, group (ada, bob), last");
    HeaderAddress.listClear([first]);
    expect(first.format()).toBe("first");
});

test("gives a GMime stream the file or the bytes it reads", async () => {
    const file = Vfs.getLocal().getFileForPath("/gtkx/message");
    await expectReleased(() => [GMime.streamGioNew(file), GMime.streamGioNewWithBounds(file, 0n, 5n)]);
    expect(file.getPath()).toBe("/gtkx/message");
    const stream = GMime.streamMemNewWithByteArray(encode("hello"));
    await drainGC();
    expect(stream.length()).toBe(5);
    stream.setByteArray(encode("hello world"));
    stream.setOwner(true);
    await drainGC();
    expect(stream.length()).toBe(11);
});

test("reads the certificate that a GMime list keeps", async () => {
    expect(GMime.getCertificate().getName()).toBe("certificate");
    await drainGC();
    expect(GMime.getCertificate().getName()).toBe("certificate");
});

test("reads the encoded value that a gcr name keeps", async () => {
    expect(await expectSameAfterCollection(Gcr.getValueRaw, readBytes)).toBe("raw");
});

test("reads the address, the headers and the bodies that a uhttpmock message keeps", async () => {
    for (const name of ["getRequestBody", "getRequestHeaders", "getResponseBody", "getResponseHeaders"] as const) {
        expect(await expectSameAfterCollection(Uhm[name], readBytes)).toBe("part");
    }

    expect(await expectSameAfterCollection(Uhm.getUri, (uri) => uri.getPath())).toBe("/a");
});

test("reads the nodes and the buffer that a GEGL graph keeps", async () => {
    const consumers = await expectSameAfterCollection(Gegl.getConsumers, ([count, nodes, pads]) => [
        count,
        nodes.map((node) => node.getName()),
        pads,
    ]);

    expect(consumers).toEqual([2, ["crop", "over"], ["input", "aux"]]);
    expect(Gegl.getBuffer().getName()).toBe("buffer");
    await drainGC();
    expect(Gegl.getBuffer().getName()).toBe("buffer");
});

test("gives a GEGL metadata store the values declared in it", async () => {
    for (const name of ["rating", "label"]) {
        await expectReleased(() => {
            const spec = paramSpecBoolean(name, null, null, false, ParamFlags.READWRITE);
            Gegl.declare(spec);

            return [spec];
        });

        expect(Gegl.getDeclared()).toBe(name);
    }
});

test("saves a GStreamer Editing Services timeline several times with one formatter", async () => {
    const formatter = SimpleAction.new("formatter", null);

    for (const asset of [formatter, formatter, null]) {
        expect(GESTimeline.saveToUri(asset)).toBe(true);
    }

    await drainGC();
    expect(formatter.getName()).toBe("formatter");
});

test("releases the pad that a GStreamer Editing Services timeline returned once the timeline drops it", async () => {
    await expectReleased(() => {
        const pad = GESTimeline.getPadForTrack();
        GESTimeline.removePad();

        return [pad];
    });
});
