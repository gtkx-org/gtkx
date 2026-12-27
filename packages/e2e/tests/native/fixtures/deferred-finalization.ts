const GObject = await import("@gtkx/gi/gobject");
const { callParent, quit, registerClass } = await import("@gtkx/runtime");
const { deferFinalization, getHandle } = await import("@gtkx/runtime/internal");

const dependent = new GObject.Object();

class DeferringBase extends GObject.Object {
    calls: string[] = [];

    vfuncDispose(): void {
        callParent(Deferring, "vfuncDispose", this);
        deferFinalization(getHandle(this), getHandle(dependent));
        this.calls.push("dispose");
    }

    vfuncFinalize(): void {
        this.calls.push(`finalize ${String(GObject.typeNameFromInstance(this))}`);
        callParent(Deferring, "vfuncFinalize", this);
    }
}

const Deferring = registerClass(DeferringBase, { typeName: "GtkxDeferring" });
const deferring = new Deferring();
quit();
process.stdout.write(`${JSON.stringify(deferring.calls)}\n`);
