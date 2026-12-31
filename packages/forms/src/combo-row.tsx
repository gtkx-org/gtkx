import type * as Adw from "@gtkx/gi/adw";
import type { ReactNode } from "react";
import { ComboRow as BaseComboRow } from "@gtkx/components";
import { type FieldPathByValue, type FieldValues, useController } from "react-hook-form";
import type { ComboRowProps } from "./types.js";
import { useFieldWidget, widgetProps } from "./internal/field.js";

/**
 * Renders an ID-based Adwaita combo row controlled by React Hook Form. Its field is a non-nullable string: give it a
 * default ID that exists in its choices. While its source is empty, the field keeps that ID, so choices that reload
 * asynchronously restore the selection without changing the form's value or dirty state. Its ref receives the native
 * row and keeps React callback-ref cleanup, and controllers passed through `controllers` stay attached beside the
 * form's focus tracking.
 *
 * The form focuses the row only while it is shown: in a closed `AdwExpanderRow` or on another page, it leaves the focus
 * where it is. To focus such a row after a failed submit, show it in the second function that you pass to
 * `handleSubmit`.
 *
 * While validation fails, the row has the `error` style class and an accessible invalid state, and shows the message as
 * its tooltip. A correction brings back the classes and the tooltip that the props give, and makes the accessible state
 * valid. A row that has not failed yet reports neither.
 */
function ComboRow<
    TFieldValues extends FieldValues = FieldValues,
    TName extends FieldPathByValue<TFieldValues, string> = FieldPathByValue<TFieldValues, string>,
    TTransformedValues = TFieldValues,
    TItem = unknown,
    TSection = unknown,
>(props: ComboRowProps<TFieldValues, TName, TTransformedValues, TItem, TSection>): ReactNode {
    const { field, fieldState } = useController<TFieldValues, TName, TTransformedValues>(props);
    const rowProps = widgetProps(props);
    const binding = useFieldWidget<Adw.ComboRow>(field, fieldState, rowProps);

    return (
        <BaseComboRow
            {...rowProps}
            {...binding}
            selectedId={field.value}
            onSelectionChanged={(id) => {
                if (id !== null) {
                    field.onChange(id);
                }

                rowProps.onSelectionChanged?.(id);
            }}
        />
    );
}

export { ComboRow };
