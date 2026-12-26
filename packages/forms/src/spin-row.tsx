import type * as Adw from "@gtkx/gi/adw";
import * as GObject from "@gtkx/gi/gobject";
import * as Gtk from "@gtkx/gi/gtk";
import { AdwSpinRow, type AdwSpinRowProps } from "@gtkx/jsx/adw";
import { type ReactNode, useCallback, useRef } from "react";
import { type FieldValues, useController } from "react-hook-form";
import type { FormFieldPath, SpinRowProps } from "./types.js";
import { useEditableFieldWidget, widgetProps } from "./internal/field.js";

type ValueHandlers = Pick<AdwSpinRowProps, "onChanged" | "onNotifyValue" | "onOutput">;

/**
 * Handlers that report the value of a spin row to `report`, also after each edit of its text. An edit makes GTK read
 * the number from the text as it does when the user commits it, except that GTK then leaves the text as it is. Text
 * that GTK or `onOutput` writes to show a value is not an edit.
 */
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

    const commitText = (row: Adw.SpinRow): void => {
        if (row.getUpdatePolicy() === Gtk.SpinButtonUpdatePolicy.IF_VALID) {
            row.setValue(shownValue.current);
        }

        row.update();
    };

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
                    commitText(row);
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
 * While validation fails, the row has the `error` style class and an accessible invalid state, and shows the message as
 * its tooltip. A correction brings back the classes and the tooltip that the props give.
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
