import runtimeManifest from "@gtkx/runtime/package.json" with { type: "json" };
import { type Descriptor, t } from "@gtkx/runtime/internal";
import { resolveExecutable } from "@gtkx/utils";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, expect, test } from "vitest";
import { resolveGirPath, runCodegen } from "../../../codegen/src/index.js";

const directory = mkdtempSync(join(tmpdir(), "gtkx-opaque-names-"));
const library = join(directory, "libgtkx-opaque-names.so");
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
    join(import.meta.dirname, "fixtures/opaque-names.c"),
    "-o",
    library,
    ...compileFlags,
]);
const returns = (type: string, transfer = "none") =>
    `<return-value transfer-ownership="${transfer}"><type name="${type}" c:type="${type === "none" ? "void" : "gpointer"}"/></return-value>`;
const takes = (type: string, transfer = "none") =>
    `<parameters><parameter name="token" transfer-ownership="${transfer}"><type name="${type}" c:type="gpointer"/></parameter></parameters>`;
const fn = (name: string, identifier: string, body: string) =>
    `<function name="${name}" c:identifier="${identifier}">${body}</function>`;
const takesCallback = (type: string) =>
    `<parameters>
       <parameter name="callback" transfer-ownership="none" scope="call" closure="1"><type name="${type}" c:type="gpointer"/></parameter>
       <parameter name="user_data" transfer-ownership="none" nullable="1" allow-none="1"><type name="gpointer" c:type="gpointer"/></parameter>
     </parameters>`;
writeFileSync(
    join(directory, "GtkxNames-1.0.gir"),
    `<?xml version="1.0"?>
     <repository version="1.2" xmlns="http://www.gtk.org/introspection/core/1.0"
       xmlns:c="http://www.gtk.org/introspection/c/1.0" xmlns:glib="http://www.gtk.org/introspection/glib/1.0">
       <include name="GObject" version="2.0"/>
       <namespace name="GtkxNames" version="1.0" shared-library="${library}" c:identifier-prefixes="GtkxNames"
         c:symbol-prefixes="gtkx_names">
         <alias name="Token" c:type="GtkxNamesTokenHandle"><type name="gpointer" c:type="gpointer"/></alias>
         <alias name="Ticket" c:type="GtkxNamesTicketHandle"><type name="gpointer" c:type="gpointer"/></alias>
         <callback name="Visitor" c:type="GtkxNamesVisitor">
           <return-value transfer-ownership="none"><type name="none" c:type="void"/></return-value>
           <parameters>
             <parameter name="token" transfer-ownership="none"><type name="Token" c:type="gpointer"/></parameter>
             <parameter name="user_data" transfer-ownership="none" closure="1"><type name="gpointer" c:type="gpointer"/></parameter>
           </parameters>
         </callback>
         <callback name="Source" c:type="GtkxNamesSource">
           <return-value transfer-ownership="none"><type name="Token" c:type="gpointer"/></return-value>
           <parameters>
             <parameter name="user_data" transfer-ownership="none" closure="0"><type name="gpointer" c:type="gpointer"/></parameter>
           </parameters>
         </callback>
         <class name="Emitter" c:type="GtkxNamesEmitter" parent="GObject.Object" glib:type-name="GtkxNamesEmitter"
           glib:get-type="gtkx_names_emitter_get_type">
           <constructor name="new" c:identifier="gtkx_names_emitter_new">
             <return-value transfer-ownership="full"><type name="Emitter" c:type="GtkxNamesEmitter*"/></return-value>
           </constructor>
           <method name="hand" c:identifier="gtkx_names_emitter_hand">
             <return-value transfer-ownership="none"><type name="none" c:type="void"/></return-value>
             <parameters>
               <instance-parameter name="self" transfer-ownership="none"><type name="Emitter" c:type="GtkxNamesEmitter*"/></instance-parameter>
             </parameters>
           </method>
           <glib:signal name="handed" when="last">
             <return-value transfer-ownership="none"><type name="none" c:type="void"/></return-value>
             <parameters>
               <parameter name="token" transfer-ownership="none"><type name="Token" c:type="gpointer"/></parameter>
             </parameters>
           </glib:signal>
         </class>
         <record name="EmitterClass" c:type="GtkxNamesEmitterClass" glib:is-gtype-struct-for="Emitter">
           <field name="parent_class"><type name="GObject.ObjectClass" c:type="GObjectClass"/></field>
         </record>
         ${fn("token_lend", "gtkx_names_token_lend", returns("Token"))}
         ${fn("ticket_lend", "gtkx_names_ticket_lend", returns("Ticket"))}
         ${fn("token_new", "gtkx_names_token_new", returns("Token", "full"))}
         ${fn("ticket_new", "gtkx_names_ticket_new", returns("Ticket", "full"))}
         ${fn("token_ref", "gtkx_names_ref", `<return-value transfer-ownership="none"><type name="gint" c:type="gint"/></return-value>${takes("Token")}`)}
         ${fn("ticket_refs", "gtkx_names_refs", `<return-value transfer-ownership="none"><type name="gint" c:type="gint"/></return-value>${takes("Ticket")}`)}
         ${fn("token_free", "gtkx_names_token_free", `${returns("none")}${takes("Token", "full")}`)}
         ${fn("ticket_free", "gtkx_names_ticket_free", `${returns("none")}${takes("Ticket", "full")}`)}
         ${fn("freed", "gtkx_names_freed", '<return-value transfer-ownership="none"><type name="guint" c:type="guint"/></return-value>')}
         ${fn("visit", "gtkx_names_visit", `${returns("none")}${takesCallback("Visitor")}`)}
         ${fn("source_refs", "gtkx_names_source_refs", `<return-value transfer-ownership="none"><type name="gint" c:type="gint"/></return-value>${takesCallback("Source")}`)}
       </namespace>
     </repository>`,
);
const linkDir = join(directory, "link");
await runCodegen({
    libraries: ["GtkxNames-1.0"],
    girPath: resolveGirPath([directory], directory),
    gi: { storeDir: join(directory, "store"), linkDir, version: runtimeManifest.version },
});
type Emitter = {
    hand: () => void;
    emit: (signal: "handed", token: unknown) => void;
    connect: (signal: "handed", handler: (token: unknown) => void) => number;
    disconnect: (id: number) => void;
};
const GtkxNames = (await import(join(linkDir, "gtkxnames", "index.js"))) as {
    Emitter: { new: () => Emitter };
    tokenLend: () => unknown;
    ticketLend: () => unknown;
    tokenNew: () => unknown;
    ticketNew: () => unknown;
    tokenRef: (token: unknown) => number;
    ticketRefs: (ticket: unknown) => number;
    tokenFree: (token: unknown) => void;
    ticketFree: (ticket: unknown) => void;
    freed: () => number;
    visit: (visitor: (token: unknown) => void) => void;
    sourceRefs: (source: () => unknown) => number;
};
afterAll(() => rmSync(directory, { recursive: true, force: true }));

const refuses = (action: () => unknown): boolean => {
    try {
        action();
    } catch {
        return true;
    }

    return false;
};

test("a call that takes a named handle refuses one of another name, an unnamed one or memory, before C runs", () => {
    const ticket = GtkxNames.ticketLend();
    const unnamed = t.bind(library, "gtkx_names_ticket_lend", [], t.buffer)();
    const before = GtkxNames.ticketRefs(ticket);

    expect([
        refuses(() => GtkxNames.tokenRef(ticket)),
        refuses(() => GtkxNames.tokenRef(unnamed)),
        refuses(() => GtkxNames.tokenRef(new Int32Array(1))),
    ]).toEqual([true, true, true]);
    expect(GtkxNames.ticketRefs(ticket)).toBe(before);
    expect(GtkxNames.tokenRef(GtkxNames.tokenLend())).toBeGreaterThan(1);
});

test("a handle of another name or of none throws a TypeError naming the function and the parameter, or the callback that returned it", () => {
    const ticket = GtkxNames.ticketLend();
    const unnamed = t.bind(library, "gtkx_names_ticket_lend", [], t.buffer)();

    for (const handle of [ticket, unnamed]) {
        expect(() => GtkxNames.tokenRef(handle)).toThrow(TypeError);
        expect(() => GtkxNames.tokenRef(handle)).toThrow('gtkx_names_ref: argument "token"');
        expect(() => GtkxNames.sourceRefs(() => handle)).toThrow(TypeError);
        expect(() => GtkxNames.sourceRefs(() => handle)).toThrow(
            "GtkxNames.Source returned a value its native caller cannot take",
        );
    }
});

test("a typed array returned for a pointer throws a TypeError naming the callback", () => {
    const sourceRefs = t.fn(library, "gtkx_names_source_refs", {
        args: [{ type: t.callback([t.buffer], t.buffer, { hasUserData: true, userDataIndex: 0, scope: "call" }) }],
        returns: t.int32,
    });

    expect(() => sourceRefs(() => new Uint8Array(4))).toThrow(TypeError);
    expect(() => sourceRefs(() => new Uint8Array(4))).toThrow(
        "callback returned a value its native caller cannot take",
    );
    expect(sourceRefs(() => GtkxNames.tokenLend())).toBeGreaterThan(0);
});

test("a call that takes a named handle over refuses one of another name and leaves it usable", () => {
    const ticket = GtkxNames.ticketNew();
    const before = GtkxNames.freed();

    expect(refuses(() => GtkxNames.tokenFree(ticket))).toBe(true);
    expect(GtkxNames.freed()).toBe(before);
    GtkxNames.ticketFree(ticket);
    expect(GtkxNames.freed()).toBe(before + 1);
});

test("a callback receives a handle of the name its type declares and must return one", () => {
    const outcomes: boolean[] = [];

    GtkxNames.visit((token) => {
        outcomes.push(
            refuses(() => GtkxNames.ticketRefs(token)),
            GtkxNames.tokenRef(token) > 1,
        );
    });

    expect(outcomes).toEqual([true, true]);
    expect(GtkxNames.sourceRefs(() => GtkxNames.tokenLend())).toBeGreaterThan(0);
    expect(refuses(() => GtkxNames.sourceRefs(() => GtkxNames.ticketLend()))).toBe(true);
});

test("a signal hands its handler a handle of the name its type declares and refuses another on emission", () => {
    const emitter = GtkxNames.Emitter.new();
    const outcomes: boolean[] = [];
    const id = emitter.connect("handed", (token) => {
        outcomes.push(
            refuses(() => GtkxNames.ticketRefs(token)),
            GtkxNames.tokenRef(token) > 1,
        );
    });

    try {
        emitter.hand();
        expect(refuses(() => emitter.emit("handed", GtkxNames.ticketLend()))).toBe(true);
    } finally {
        emitter.disconnect(id);
    }

    expect(outcomes).toEqual([true, true]);
});

test("a descriptor written by hand cannot claim a name", () => {
    const handWritten: unknown[] = [
        { kind: "buffer", name: "GtkxNames.Token" },
        { kind: "buffer", name: Symbol("GtkxNames.Token") },
    ];

    for (const descriptor of handWritten) {
        const claim = () => t.bind(library, "gtkx_names_token_lend", [], descriptor as Descriptor)();

        expect(refuses(() => GtkxNames.tokenRef(claim()))).toBe(true);
    }
});
