import * as Gtk from "@gtkx/gi/gtk";
import { registerClass } from "@gtkx/runtime";

class SearchFieldBase extends Gtk.Widget implements Gtk.EditableImpl {
    declare private delegate: Gtk.Text;
    declare initDelegate: Gtk.Editable["initDelegate"];
    declare finishDelegate: Gtk.Editable["finishDelegate"];

    override vfuncConstructed(): void {
        super.vfuncConstructed();
        this.delegate = new Gtk.Text({ hexpand: true });
    }

    vfuncGetDelegate(): Gtk.Editable {
        return this.delegate;
    }

    override vfuncRoot(): void {
        super.vfuncRoot();
        this.delegate.setParent(this);
        this.initDelegate();
    }

    override vfuncUnroot(): void {
        this.finishDelegate();
        this.delegate.unparent();
        super.vfuncUnroot();
    }
}

export const SearchField = registerClass(SearchFieldBase, {
    typeName: "ExampleSearchField",
    implements: [Gtk.Editable],
    classInit(klass) {
        klass.setLayoutManagerType(Gtk.BoxLayout);
        klass.setAccessibleRole(Gtk.AccessibleRole.SEARCH_BOX);
    },
});

export type SearchField = InstanceType<typeof SearchField>;
