import type { ControllerFieldState, ControllerRenderProps, UseControllerProps } from "react-hook-form";
import * as Adw from "@gtkx/gi/adw";
import * as Gtk from "@gtkx/gi/gtk";
import { GtkEventControllerFocus } from "@gtkx/jsx/gtk";
import { useMergedRef } from "@gtkx/react/internal";
import { createLogger, type DistributedOmit, type Logger, omit } from "@gtkx/utils";
import {
    type ReactElement,
    type ReactNode,
    type Ref,
    type RefCallback,
    type RefObject,
    useCallback,
    useLayoutEffect,
    useRef,
    useState,
} from "react";

type FormFieldPropName = keyof UseControllerProps;
type EditableWidget = Gtk.Widget & Pick<Gtk.Editable, "getDelegate" | "selectRegion">;

type FieldHandle<Widget> = {
    focus: (widget: Widget) => void;
    select?: (widget: Widget) => void;
};

type FieldWidgetOptions<Widget extends Gtk.Widget> = {
    ref?: Ref<Widget> | undefined;
    controllers?: ReactNode | null | undefined;
    cssClasses?: string[] | null | undefined;
    sensitive?: boolean | undefined;
    tooltipText?: string | null | undefined;
};

type FieldBinding = Pick<ControllerRenderProps, "ref" | "disabled" | "onBlur">;
type EditableFieldBinding = FieldBinding & Pick<ControllerRenderProps, "name" | "onChange">;

type ShownValue<Widget, Value> = {
    value: Value;
    read: (widget: Widget) => Value;
};

type FieldState = Pick<ControllerFieldState, "invalid" | "error" | "isDirty" | "isTouched">;

type FieldWidgetBinding<Widget extends Gtk.Widget> = {
    ref: Ref<Widget>;
    controllers: ReactElement;
    cssClasses: string[] | null | undefined;
    sensitive: boolean | undefined;
    tooltipText: string | null | undefined;
    accessibleInvalid: Gtk.AccessibleInvalidState | undefined;
};

type EditableFieldWidgetBinding<Widget extends Gtk.Widget, Value> = {
    binding: FieldWidgetBinding<Widget>;
    report: (value: Value) => void;
};

type EntryRowController = {
    field: EditableFieldBinding & { value: string | null | undefined };
    fieldState: FieldState;
};

type TextHandler<Row> = (text: string, row: Row) => void;

type EntryRowOptions<Row extends Gtk.Widget> = FieldWidgetOptions<Row> & {
    onNotifyText?: TextHandler<Row> | null | undefined;
};

type EntryRowBinding<Row extends Gtk.Widget> = FieldWidgetBinding<Row> & {
    text: string;
    onNotifyText: TextHandler<Row>;
};

const log: Logger = createLogger("forms");

const FORM_FIELD_PROP_NAMES: FormFieldPropName[] = [
    "control",
    "defaultValue",
    "disabled",
    "exact",
    "name",
    "rules",
    "shouldUnregister",
];

const getErrorMessage = (state: FieldState): string | undefined => (state.invalid ? state.error?.message : undefined);

const withErrorClass = (cssClasses: string[] | null | undefined, isInvalid: boolean): string[] | null | undefined => {
    if (!isInvalid || cssClasses?.includes("error") === true) {
        return cssClasses;
    }

    return [...(cssClasses ?? []), "error"];
};

const getPathToRoot = (widget: Gtk.Widget): Gtk.Widget[] => {
    const parent = widget.getParent();

    return parent === null ? [widget] : [widget, ...getPathToRoot(parent)];
};

const isShownByParent = (widget: Gtk.Widget): boolean => {
    const parent = widget.getParent();
    const isOpening = parent instanceof Gtk.Revealer && parent.getRevealChild();

    return widget.getVisible() && (widget.getChildVisible() || isOpening);
};

const canTakeFocus = (widget: Gtk.Widget): boolean => {
    const path = getPathToRoot(widget);
    const root = widget.getRoot();
    const dialogContent = path.find((part) => part instanceof Adw.Dialog)?.getChild();
    const outermostIndex = path.findIndex((part) => part === (dialogContent ?? root));

    return (
        root !== null &&
        path.every((part) => part.getCanFocus()) &&
        path.slice(0, outermostIndex).every(isShownByParent)
    );
};

const findText = (editable: Pick<Gtk.Editable, "getDelegate">): Gtk.Text | null => {
    const delegate = editable.getDelegate();

    return delegate === null || delegate instanceof Gtk.Text ? delegate : findText(delegate);
};

const whenMapped = (widget: Gtk.Widget, callback: () => void): void => {
    if (widget.getMapped()) {
        callback();
    } else {
        widget.once("map", callback);
    }
};

const focusRow = (row: Gtk.Widget): void => {
    row.grabFocus();
};

const focusText = (row: EditableWidget): void => {
    findText(row)?.grabFocusWithoutSelecting();
};

const selectText = (row: EditableWidget): void => {
    row.selectRegion(0, -1);
};

const useControllerRef = <Widget extends Gtk.Widget>(
    { ref: controllerRef }: FieldBinding,
    { focus, select }: FieldHandle<Widget>,
): RefCallback<Widget> =>
    useCallback(
        (widget) => {
            if (widget === null) {
                controllerRef(null);

                return;
            }

            controllerRef({
                focus: () => {
                    if (canTakeFocus(widget)) {
                        whenMapped(widget, () => {
                            focus(widget);
                        });
                    }
                },
                ...(select !== undefined && {
                    select: () => {
                        select(widget);
                    },
                }),
            });
        },
        [controllerRef, focus, select],
    );

const useAccessibleInvalid = ({ invalid, isDirty, isTouched }: FieldState): Gtk.AccessibleInvalidState | undefined => {
    const [hasFailed, setHasFailed] = useState(false);
    const isChecked = invalid || (hasFailed && (isDirty || isTouched));

    if (isChecked !== hasFailed) {
        setHasFailed(isChecked);
    }

    if (!isChecked) {
        return undefined;
    }

    return invalid ? Gtk.AccessibleInvalidState.TRUE : Gtk.AccessibleInvalidState.FALSE;
};

const useFieldWidget = <Widget extends Gtk.Widget>(
    field: FieldBinding,
    state: FieldState,
    props: FieldWidgetOptions<Widget>,
    handle: FieldHandle<Widget> = { focus: focusRow },
): FieldWidgetBinding<Widget> => ({
    ref: useMergedRef(props.ref, useControllerRef(field, handle)),
    controllers: (
        <>
            {props.controllers}
            <GtkEventControllerFocus onLeave={field.onBlur} />
        </>
    ),
    cssClasses: withErrorClass(props.cssClasses, state.invalid),
    sensitive: field.disabled !== true && props.sensitive,
    tooltipText: getErrorMessage(state) ?? props.tooltipText,
    accessibleInvalid: useAccessibleInvalid(state),
});

const useCoercedValue = <Widget, Value>(
    widgetRef: RefObject<Widget | null>,
    name: string,
    shown: ShownValue<Widget, Value>,
): [isCoerced: boolean, setIsCoerced: (isCoerced: boolean) => void] => {
    const [isCoerced, setIsCoerced] = useState(false);
    const warnedValue = useRef<{ value: Value } | null>(null);

    useLayoutEffect(() => {
        const widget = widgetRef.current;
        const shownValue = widget === null ? shown.value : shown.read(widget);
        const isMismatch = !Object.is(shownValue, shown.value);
        setIsCoerced(isMismatch);

        if (
            process.env.NODE_ENV !== "production" &&
            isMismatch &&
            !Object.is(warnedValue.current?.value, shown.value)
        ) {
            warnedValue.current = { value: shown.value };

            log.warn(
                `Form field "${name}" holds a value its row cannot show; the row is marked invalid until an edit replaces the value`,
            );
        }
    }, [widgetRef, name, shown]);

    return [isCoerced, setIsCoerced];
};

const useEditableFieldWidget = <Widget extends EditableWidget, Value>(
    field: EditableFieldBinding,
    state: FieldState,
    props: FieldWidgetOptions<Widget>,
    shown: ShownValue<Widget, Value>,
): EditableFieldWidgetBinding<Widget, Value> => {
    const widgetRef = useRef<Widget | null>(null);
    const [isCoerced, setIsCoerced] = useCoercedValue(widgetRef, field.name, shown);

    const binding = useFieldWidget(
        field,
        { ...state, invalid: state.invalid || isCoerced },
        { ...props, ref: useMergedRef(props.ref, widgetRef) },
        { focus: focusText, select: selectText },
    );

    const message = getErrorMessage(state);

    useLayoutEffect(() => {
        const delegate = widgetRef.current?.getDelegate();

        if (binding.accessibleInvalid === undefined) {
            delegate?.resetState(Gtk.AccessibleState.INVALID);
        } else {
            delegate?.updateState([Gtk.AccessibleState.INVALID], [binding.accessibleInvalid]);
        }

        if (message === undefined) {
            delegate?.resetProperty(Gtk.AccessibleProperty.DESCRIPTION);
        } else {
            delegate?.updateProperty([Gtk.AccessibleProperty.DESCRIPTION], [message]);
        }
    }, [binding.accessibleInvalid, message]);

    return {
        binding,
        report: (value) => {
            setIsCoerced(false);
            field.onChange(value);
        },
    };
};

const useEntryRowWidget = <Row extends Adw.EntryRow>(
    { field, fieldState }: EntryRowController,
    props: EntryRowOptions<Row>,
): EntryRowBinding<Row> => {
    const value = field.value ?? "";

    const { binding, report } = useEditableFieldWidget(field, fieldState, props, {
        value,
        read: (row: Row) => row.getText(),
    });

    return {
        ...binding,
        text: value,
        onNotifyText: (text, row) => {
            report(text ?? "");
            props.onNotifyText?.(text, row);
        },
    };
};

const widgetProps = <Props extends Partial<Record<FormFieldPropName, unknown>>>(
    props: Props,
): DistributedOmit<Props, FormFieldPropName> => omit(props, FORM_FIELD_PROP_NAMES);

export { useEditableFieldWidget, useEntryRowWidget, useFieldWidget, widgetProps };
