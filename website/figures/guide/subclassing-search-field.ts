import * as Gtk from "@gtkx/gi/gtk";
import { registerClass } from "@gtkx/runtime";

class SearchFieldBase extends Gtk.Widget implements Gtk.EditableImpl {
    declare private delegate: Gtk.Text | null;
    declare initDelegate: Gtk.Editable["initDelegate"];
    declare finishDelegate: Gtk.Editable["finishDelegate"];

    override vfuncConstructed(): void {
        super.vfuncConstructed();
        const text = new Gtk.Text({ hexpand: true });
        text.setParent(this);
        this.delegate = text;
        this.initDelegate();
    }

    vfuncGetDelegate(): Gtk.Editable | null {
        return this.delegate;
    }

    override vfuncUnroot(): void {
        if (this.delegate !== null) {
            this.finishDelegate();
            this.delegate.unparent();
            this.delegate = null;
        }

        super.vfuncUnroot();
    }
}

export const SearchField = registerClass(SearchFieldBase, {
    typeName: "ExampleSearchField",
    implements: [Gtk.Editable],
    classInit(klass: Gtk.WidgetClass) {
        klass.setLayoutManagerType(Gtk.BoxLayout);
    },
});
