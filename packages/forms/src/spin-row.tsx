import type * as Adw from "@gtkx/gi/adw";
import type { ReactNode } from "react";
import { AdwSpinRow } from "@gtkx/jsx/adw";
import { type FieldValues, useController } from "react-hook-form";
import type { FormFieldPath, SpinRowProps } from "./types.js";
import { useEditableFieldWidget, widgetProps } from "./internal/field.js";

/**
 * Renders an `Adw.SpinRow` controlled by React Hook Form. Set its range with a JSX `GtkAdjustment` in `adjustment`,
 * such as `adjustment={<GtkAdjustment lower={1} upper={10} stepIncrement={1} />}`. Supports
 * `setFocus(name, { shouldSelect: true })`. Its ref receives the native row and keeps React callback-ref cleanup, and
 * controllers passed through `controllers` stay attached beside the form's focus tracking. While validation reports a
 * message, the spin button inside the row has it as its accessible description.
 */
function SpinRow<
    TFieldValues extends FieldValues = FieldValues,
    TName extends FormFieldPath<TFieldValues, number> = FormFieldPath<TFieldValues, number>,
    TTransformedValues = TFieldValues,
>(props: SpinRowProps<TFieldValues, TName, TTransformedValues>): ReactNode {
    const { field, fieldState } = useController<TFieldValues, TName, TTransformedValues>(props);
    const rowProps = widgetProps(props);

    const value = field.value ?? 0;
    const binding = useEditableFieldWidget(field, fieldState, rowProps, {
        value,
        read: (row: Adw.SpinRow) => row.getValue(),
    });

    return (
        <AdwSpinRow
            {...rowProps}
            {...binding}
            value={value}
            onNotifyValue={(nextValue, row) => {
                field.onChange(nextValue ?? 0);
                rowProps.onNotifyValue?.(nextValue, row);
            }}
        />
    );
}

export { SpinRow };
