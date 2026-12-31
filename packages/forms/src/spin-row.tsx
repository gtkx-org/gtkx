import type * as Adw from "@gtkx/gi/adw";
import * as GObject from "@gtkx/gi/gobject";
import * as Gtk from "@gtkx/gi/gtk";
import { AdwSpinRow, type AdwSpinRowProps } from "@gtkx/jsx/adw";
import { type ReactNode, useCallback, useRef } from "react";
import { type FieldValues, useController } from "react-hook-form";
import type { FormFieldPath, SpinRowProps } from "./types.js";
import { useEditableFieldWidget, widgetProps } from "./internal/field.js";

type ValueHandlers = Pick<AdwSpinRowProps, "onChanged" | "onNotifyValue" | "onOutput">;

const commitText = (row: Adw.SpinRow, shownValue: number): void => {
    if (row.getUpdatePolicy() === Gtk.SpinButtonUpdatePolicy.IF_VALID) {
        row.setValue(shownValue);
    }

    row.update();
};

const useValueHandlers = (
    { onChanged, onNotifyValue, onOutput }: ValueHandlers,
    report: (value: number) => void,
): Required<ValueHandlers> => {
    const isSyncing = useRef(false);
    const shownValue = useRef(0);

    const sync = useCallback(<T,>(run: () => T): T => {
        isSyncing.current = true;

        try {
            return run();
        } finally {
            isSyncing.current = false;
        }
    }, []);

    return {
        onOutput: useCallback(
            (row) => {
                if (isSyncing.current) {
                    return true;
                }

                shownValue.current = row.getValue();

                return sync(() => onOutput?.(row));
            },
            [onOutput, sync],
        ),
        onNotifyValue: (value, row) => {
            if (!isSyncing.current) {
                report(value);
                onNotifyValue?.(value, row);
            }
        },
        onChanged: (row) => {
            if (!isSyncing.current && GObject.signalGetInvocationHint(row.getAdjustment()) === null) {
                const previousValue = row.getValue();

                sync(() => {
                    commitText(row, shownValue.current);
                });

                const value = row.getValue();
                report(value);

                if (value !== previousValue) {
                    onNotifyValue?.(value, row);
                }
            }

            onChanged?.(row);
        },
    };
};

/**
 * Renders an `Adw.SpinRow` controlled by React Hook Form. Set its range with a JSX `GtkAdjustment` in `adjustment`,
 * such as `adjustment={<GtkAdjustment lower={1} upper={10} stepIncrement={1} />}`. While the user types, the form
 * holds the number GTK would commit, within the range and through `snapToTicks`, `updatePolicy` and `onInput`; the
 * text stays as typed until GTK commits it, as on Enter or when the focus leaves the row. Supports
 * `setFocus(name, { shouldSelect: true })`. Its ref receives the native row and keeps React callback-ref cleanup, and
 * controllers passed through `controllers` stay attached beside the form's focus tracking. While validation reports a
 * message, the spin button inside the row has it as its accessible description.
 *
 * The form focuses the row without selecting its text, and only while the row is shown: in a closed `AdwExpanderRow` or
 * on another page, it leaves the focus where it is. To focus such a row after a failed submit, show it in the second
 * function that you pass to `handleSubmit`.
 *
 * While validation fails, the row has the `error` style class and an accessible invalid state, and shows the message as
 * its tooltip. A correction brings back the classes and the tooltip that the props give, and makes the accessible state
 * valid. A row that has not failed yet reports neither.
 *
 * When GTK clamps the form's value to the range, the form keeps its value and submits it, and the row is marked invalid
 * until an edit replaces the value.
 */
function SpinRow<
    TFieldValues extends FieldValues = FieldValues,
    TName extends FormFieldPath<TFieldValues, number> = FormFieldPath<TFieldValues, number>,
    TTransformedValues = TFieldValues,
>(props: SpinRowProps<TFieldValues, TName, TTransformedValues>): ReactNode {
    const { field, fieldState } = useController<TFieldValues, TName, TTransformedValues>(props);
    const rowProps = widgetProps(props);
    const value = field.value ?? 0;

    const { binding, report } = useEditableFieldWidget(field, fieldState, rowProps, {
        value,
        read: (row: Adw.SpinRow) => row.getValue(),
    });

    const handlers = useValueHandlers(rowProps, report);

    return <AdwSpinRow {...rowProps} {...binding} {...handlers} value={value} />;
}

export { SpinRow };
