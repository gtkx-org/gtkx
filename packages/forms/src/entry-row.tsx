import type * as Adw from "@gtkx/gi/adw";
import type { ReactNode } from "react";
import { AdwEntryRow } from "@gtkx/jsx/adw";
import { type FieldValues, useController } from "react-hook-form";
import type { EntryRowProps, FormFieldPath } from "./types.js";
import { useEditableFieldWidget, widgetProps } from "./internal/field.js";

/**
 * Renders an `Adw.EntryRow` controlled by React Hook Form. Supports `setFocus(name, { shouldSelect: true })`. Its ref
 * receives the native row and keeps React callback-ref cleanup, and controllers passed through `controllers` stay
 * attached beside the form's focus tracking. While validation reports a message, the text field inside the row has it
 * as its accessible description.
 *
 * While validation fails, the row has the `error` style class and an accessible invalid state, and shows the message as
 * its tooltip. A correction brings back the classes and the tooltip that the props give.
 *
 * When `maxLength` cuts the text, the form keeps the longer value and submits it, and the row is marked invalid until an
 * edit replaces the value.
 */
function EntryRow<
    TFieldValues extends FieldValues = FieldValues,
    TName extends FormFieldPath<TFieldValues, string> = FormFieldPath<TFieldValues, string>,
    TTransformedValues = TFieldValues,
>(props: EntryRowProps<TFieldValues, TName, TTransformedValues>): ReactNode {
    const { field, fieldState } = useController<TFieldValues, TName, TTransformedValues>(props);
    const rowProps = widgetProps(props);

    const value = field.value ?? "";
    const { binding, report } = useEditableFieldWidget(field, fieldState, rowProps, {
        value,
        read: (row: Adw.EntryRow) => row.getText(),
    });

    return (
        <AdwEntryRow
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

export { EntryRow };
