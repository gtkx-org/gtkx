import type * as Adw from "@gtkx/gi/adw";
import type { ReactNode } from "react";
import { AdwSwitchRow } from "@gtkx/jsx/adw";
import { type FieldValues, useController } from "react-hook-form";
import type { FormFieldPath, SwitchRowProps } from "./types.js";
import { useFieldWidget, widgetProps } from "./internal/field.js";

/**
 * Renders an `Adw.SwitchRow` controlled by React Hook Form. Its ref receives the native row and keeps React
 * callback-ref cleanup, and controllers passed through `controllers` stay attached beside the form's focus tracking.
 *
 * The form focuses the row only while it is shown: in a closed `AdwExpanderRow` or on another page, it leaves the focus
 * where it is. To focus such a row after a failed submit, show it in the second function that you pass to
 * `handleSubmit`.
 *
 * While validation fails, the row has the `error` style class and an accessible invalid state, and shows the message as
 * its tooltip. A correction brings back the classes and the tooltip that the props give, and makes the accessible state
 * valid. A row that has not failed yet reports neither.
 */
function SwitchRow<
    TFieldValues extends FieldValues = FieldValues,
    TName extends FormFieldPath<TFieldValues, boolean> = FormFieldPath<TFieldValues, boolean>,
    TTransformedValues = TFieldValues,
>(props: SwitchRowProps<TFieldValues, TName, TTransformedValues>): ReactNode {
    const { field, fieldState } = useController<TFieldValues, TName, TTransformedValues>(props);
    const rowProps = widgetProps(props);
    const binding = useFieldWidget<Adw.SwitchRow>(field, fieldState, rowProps);

    return (
        <AdwSwitchRow
            {...rowProps}
            {...binding}
            active={field.value ?? false}
            onNotifyActive={(isActive, row) => {
                field.onChange(isActive ?? false);
                rowProps.onNotifyActive?.(isActive, row);
            }}
        />
    );
}

export { SwitchRow };
