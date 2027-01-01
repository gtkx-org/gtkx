import * as Gtk from "@gtkx/gi/gtk";

type EditableTarget = Gtk.Editable | Gtk.TextView;
type TextReader = (widget: Gtk.Editable) => string;

const EDITABLE_ROLES: Set<Gtk.AccessibleRole> = new Set<Gtk.AccessibleRole>([
    Gtk.AccessibleRole.TEXT_BOX,
    Gtk.AccessibleRole.SEARCH_BOX,
    Gtk.AccessibleRole.SPIN_BUTTON,
]);

const isEditable = (widget: unknown): widget is EditableTarget =>
    widget instanceof Gtk.Editable || widget instanceof Gtk.TextView;

const getEditableDelegate = (widget: Gtk.Widget): Gtk.Widget | null => {
    if (!(widget instanceof Gtk.Editable)) {
        return null;
    }

    return widget.getDelegate();
};

const readTextViewBufferText = (widget: Gtk.TextView): string => {
    const buffer = widget.getBuffer();
    const [start, end] = buffer.getBounds();

    return buffer.getText(start, end, true);
};

const readEditableText = (widget: EditableTarget): string => {
    if (widget instanceof Gtk.TextView) {
        return readTextViewBufferText(widget);
    }

    return widget.getText();
};

const findTextField = (widget: Gtk.Accessible): Gtk.Text | null => {
    if (widget instanceof Gtk.Text) {
        return widget;
    }

    const delegate = widget instanceof Gtk.Editable ? widget.getDelegate() : null;

    return delegate === null ? null : findTextField(delegate);
};

const findPasswordField = (widget: Gtk.Accessible): Gtk.Text | null => {
    const field = findTextField(widget);

    return field?.getVisibility() === false || field?.getBuffer() instanceof Gtk.PasswordEntryBuffer ? field : null;
};

const isPasswordWidget = (widget: Gtk.Accessible): widget is Gtk.Editable & Gtk.Widget =>
    findPasswordField(widget) !== null;

const readMaskedText = (widget: EditableTarget): string => {
    const field = findPasswordField(widget);

    return field === null
        ? readEditableText(widget)
        : field.getInvisibleChar().replace("\0", " ").repeat(field.getTextLength());
};

export {
    EDITABLE_ROLES,
    findTextField,
    isEditable,
    isPasswordWidget,
    getEditableDelegate,
    readEditableText,
    readMaskedText,
    type EditableTarget,
    type TextReader,
};
