import type * as Gtk from "@gtkx/gi/gtk";

type ExposedObject = { object: Gtk.Accessible; widget: Gtk.Widget };

class WidgetRegistry {
    private idByTarget: WeakMap<Gtk.Accessible, string> = new WeakMap();
    private nextId = 0;
    private widgetById: Map<string, Gtk.Widget> = new Map();
    private exposedById: Map<string, ExposedObject> = new Map();
    private toplevelWindows: Gtk.Window[] = [];

    refresh(toplevelWindows: Gtk.Window[]): void {
        this.widgetById.clear();
        this.toplevelWindows = toplevelWindows;

        for (const window of this.toplevelWindows) {
            this.register(window);
        }

        for (const [id, { widget }] of this.exposedById) {
            if (!this.widgetById.has(this.getOrCreateId(widget))) {
                this.exposedById.delete(id);
            }
        }
    }

    toplevels(): Gtk.Window[] {
        return this.toplevelWindows;
    }

    register(widget: Gtk.Widget): void {
        const id = this.getOrCreateId(widget);
        this.widgetById.set(id, widget);
        let child = widget.getFirstChild();

        while (child) {
            this.register(child);
            child = child.getNextSibling();
        }
    }

    registerExposed(exposed: ExposedObject): void {
        this.exposedById.set(this.getOrCreateId(exposed.object), exposed);
    }

    getOrCreateId(target: Gtk.Accessible): string {
        let id = this.idByTarget.get(target);

        if (!id) {
            id = String(this.nextId++);
            this.idByTarget.set(target, id);
        }

        return id;
    }

    get(id: string): Gtk.Widget | undefined {
        return this.widgetById.get(id);
    }

    getExposed(id: string): ExposedObject | undefined {
        return this.exposedById.get(id);
    }
}

export { WidgetRegistry };
