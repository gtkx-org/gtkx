import type { ReactNode } from "react";
import { AdwPasswordEntryRow } from "@gtkx/jsx/adw";
import { type FieldValues, useController } from "react-hook-form";
import type { FormFieldPath, PasswordEntryRowProps } from "./types.js";
import { useEntryRowWidget, widgetProps } from "./internal/field.js";

/**
 * Renders an `Adw.PasswordEntryRow` controlled by React Hook Form. Supports `setFocus(name, { shouldSelect: true })`.
 * Its ref receives the native row and keeps React callback-ref cleanup, and controllers passed through `controllers`
 * stay attached beside the form's focus tracking. While validation reports a message, the password field inside the row
 * has it as its accessible description.
 *
 * The form focuses the row without selecting its text, and only while the row is shown: in a closed `AdwExpanderRow` or
 * on another page, it leaves the focus where it is. To focus such a row after a failed submit, show it in the second
 * function that you pass to `handleSubmit`.
 *
 * While validation fails, the row has the `error` style class and an accessible invalid state, and shows the message as
 * its tooltip. A correction brings back the classes and the tooltip that the props give, and makes the accessible state
 * valid. A row that has not failed yet reports neither.
 *
 * When `maxLength` cuts the text, the form keeps the longer value and submits it, and the row is marked invalid until an
 * edit replaces the value.
 *
 * The form keeps a copy of the password in the JavaScript heap from the first edit on. For a secret that should stay in
 * the entry until the user submits, render an `AdwPasswordEntryRow` from `@gtkx/jsx/adw` and call `getText()` on its
 * ref in the submit handler. A password that a handler copies from any entry into React state is in the heap too.
 */
function PasswordEntryRow<
    TFieldValues extends FieldValues = FieldValues,
    TName extends FormFieldPath<TFieldValues, string> = FormFieldPath<TFieldValues, string>,
    TTransformedValues = TFieldValues,
>(props: PasswordEntryRowProps<TFieldValues, TName, TTransformedValues>): ReactNode {
    const controller = useController<TFieldValues, TName, TTransformedValues>(props);
    const rowProps = widgetProps(props);
    const binding = useEntryRowWidget(controller, rowProps);

    return <AdwPasswordEntryRow {...rowProps} {...binding} />;
}

export { PasswordEntryRow };
