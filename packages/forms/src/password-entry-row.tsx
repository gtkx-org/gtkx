import type * as Adw from "@gtkx/gi/adw";
import type { ReactNode } from "react";
import { AdwPasswordEntryRow } from "@gtkx/jsx/adw";
import { type FieldValues, useController } from "react-hook-form";
import type { FormFieldPath, PasswordEntryRowProps } from "./types.js";
import { useEditableFieldWidget, widgetProps } from "./internal/field.js";

/**
 * Renders an `Adw.PasswordEntryRow` controlled by React Hook Form. Supports `setFocus(name, { shouldSelect: true })`.
 * Its ref receives the native row and keeps React callback-ref cleanup, and controllers passed through `controllers`
 * stay attached beside the form's focus tracking. While validation reports a message, the password field inside the row
 * has it as its accessible description.
 *
 * While validation fails, the row has the `error` style class and an accessible invalid state, and shows the message as
 * its tooltip. A correction brings back the classes and the tooltip that the props give.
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
    const { field, fieldState } = useController<TFieldValues, TName, TTransformedValues>(props);
    const rowProps = widgetProps(props);

    const value = field.value ?? "";
    const { binding, report } = useEditableFieldWidget(field, fieldState, rowProps, {
        value,
        read: (row: Adw.PasswordEntryRow) => row.getText(),
    });

    return (
        <AdwPasswordEntryRow
            {...rowProps}
            {...binding}
            text={value}
            onNotifyText={(text, row) => {
                report(text ?? "");
                rowProps.onNotifyText?.(text, row);
            }}
        />
    );
}

export { PasswordEntryRow };
