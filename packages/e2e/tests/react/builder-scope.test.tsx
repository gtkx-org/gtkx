import * as GLib from "@gtkx/gi/glib";
import * as GObject from "@gtkx/gi/gobject";
import * as Gtk from "@gtkx/gi/gtk";
import { type ClosureCallback, registerClass } from "@gtkx/runtime";
import { isNativeHandleAlive } from "@gtkx/runtime/internal";
import { expect, it } from "vitest";
import { finalizationWitness, gcUntil } from "../helpers/native-utils.js";
import { createTypeNameFactory } from "../helpers/unique-name.js";

type Request = {
    name: string;
    isSwapped: boolean;
    object: Parameters<NonNullable<Gtk.BuilderScopeImpl["vfuncCreateClosure"]>>[3];
};

const uniqueName = createTypeNameFactory("_");
const CLICKED_BUTTON = '<object class="GtkButton" id="button"><signal name="clicked" handler="on_clicked"/></object>';

const build = (scope: InstanceType<typeof Scope>, objects: string): Gtk.Builder => {
    const builder = new Gtk.Builder();
    builder.setScope(scope);
    builder.addFromString(`<interface>${objects}</interface>`, -1);

    return builder;
};

const getButton = (builder: Gtk.Builder): Gtk.Button => {
    const button = builder.getObject("button");

    if (!(button instanceof Gtk.Button)) {
        throw new Error("The UI definition builds no button");
    }

    return button;
};

class HandlerScope extends GObject.Object implements Gtk.BuilderScopeImpl {
    handlers = new Map<string, ClosureCallback>();
    requests: Request[] = [];

    vfuncCreateClosure(_builder: Gtk.Builder, name: string, flags: Gtk.BuilderClosureFlags, object: Request["object"]) {
        this.requests.push({ name, isSwapped: (flags & Gtk.BuilderClosureFlags.SWAPPED) !== 0, object });
        const handler = this.handlers.get(name);

        if (handler === undefined) {
            throw new Error(`No handler is named ${name}`);
        }

        return handler;
    }
}

const Scope = registerClass(HandlerScope, { typeName: uniqueName("GtkxHandlerScope"), implements: [Gtk.BuilderScope] });

it("connects the function a JavaScript scope returns for a handler", () => {
    const scope = new Scope();
    const calls: unknown[][] = [];

    scope.handlers.set("on_clicked", (...args: unknown[]) => {
        calls.push(args);
    });

    const button = getButton(build(scope, CLICKED_BUTTON));
    button.emit("clicked");
    const requests: Request[] = [{ name: "on_clicked", isSwapped: false, object: null }];
    expect(scope.requests).toEqual(requests);
    expect(calls).toEqual([[button]]);
});

it.each([
    { attributes: 'swapped="yes"', isSwapped: true, hasObject: false },
    { attributes: 'object="label"', isSwapped: true, hasObject: true },
    { attributes: 'object="label" swapped="no"', isSwapped: false, hasObject: true },
])(
    "gives the scope the flags and object of a signal with $attributes and the handler only the emitter",
    ({ attributes, isSwapped, hasObject }) => {
        const scope = new Scope();
        const calls: unknown[][] = [];

        scope.handlers.set("on_clicked", (...args: unknown[]) => {
            calls.push(args);
        });

        const builder = build(
            scope,
            `<object class="GtkLabel" id="label"/>
        <object class="GtkButton" id="button"><signal name="clicked" handler="on_clicked" ${attributes}/></object>`,
        );

        const button = getButton(builder);
        button.emit("clicked");

        expect(scope.requests).toEqual([
            { name: "on_clicked", isSwapped, object: hasObject ? builder.getObject("label") : null },
        ]);

        expect(calls).toEqual([[button]]);
    },
);

it("keeps the handler while its object lives and releases it once the object is finalized", async () => {
    const scope = new Scope();

    const { handler, retained } = (() => {
        const onClicked = (): void => {};
        scope.handlers.set("on_clicked", onClicked);
        const button = getButton(build(scope, CLICKED_BUTTON));
        scope.handlers.clear();

        return { handler: new WeakRef(onClicked), retained: new Set([button]) };
    })();

    await gcUntil(() => handler.deref() === undefined, 10);
    expect(handler.deref()).toBeDefined();
    retained.clear();
    await gcUntil(() => handler.deref() === undefined);
    expect(handler.deref()).toBeUndefined();
});

it("releases the handler of a closure createClosure returns once the closure is collected", async () => {
    const scope = new Scope();

    const handler = (() => {
        const onClicked = (): void => {};
        scope.handlers.set("on_clicked", onClicked);
        build(scope, "").createClosure("on_clicked", 0, null);
        scope.handlers.clear();

        return new WeakRef(onClicked);
    })();

    await gcUntil(() => handler.deref() === undefined);
    expect(handler.deref()).toBeUndefined();
});

it("runs a closure createClosure returns while a signal holds it and releases it once disconnected", async () => {
    const scope = new Scope();
    const calls: unknown[][] = [];
    const builder = build(scope, '<object class="GtkButton" id="button"/>');
    const button = getButton(builder);

    const { handler, handlerId } = (() => {
        const onClicked = (...args: unknown[]): void => {
            calls.push(args);
        };

        scope.handlers.set("on_clicked", onClicked);
        const closure = builder.createClosure("on_clicked", 0, null);
        scope.handlers.clear();

        if (closure === null) {
            throw new Error("The scope creates no closure");
        }

        return {
            handler: new WeakRef(onClicked),
            handlerId: GObject.signalConnectClosure(button, "clicked", closure, false),
        };
    })();

    await gcUntil(() => handler.deref() === undefined, 10);
    button.emit("clicked");
    expect(calls).toEqual([[button]]);
    GObject.signalHandlerDisconnect(button, handlerId);
    await gcUntil(() => handler.deref() === undefined);
    expect(handler.deref()).toBeUndefined();
});

it("finalizes an object without its destroy handler once its wrapper is collected", async () => {
    const scope = new Scope();
    let calls = 0;

    scope.handlers.set("on_destroy", () => {
        calls += 1;
    });

    const witness = finalizationWitness(
        getButton(
            build(
                scope,
                '<object class="GtkButton" id="button"><signal name="destroy" handler="on_destroy"/></object>',
            ),
        ),
    );

    await gcUntil(() => !isNativeHandleAlive(witness));
    expect(isNativeHandleAlive(witness)).toBe(false);
    expect(calls).toBe(0);
});

it("fails to build a UI definition whose handler the scope throws for", () => {
    expect(() => build(new Scope(), CLICKED_BUTTON)).toThrow(GLib.Error);
});
