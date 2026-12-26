import type { ComboRowProps as BaseComboRowProps } from "@gtkx/components";
import type { AdwEntryRowProps, AdwPasswordEntryRowProps, AdwSpinRowProps, AdwSwitchRowProps } from "@gtkx/jsx/adw";
import type { FutureTypes } from "@gtkx/runtime";
import type { DistributedOmit } from "@gtkx/utils";
import type {
    FieldPath,
    FieldPathByValue,
    FieldPathValue,
    FieldValues,
    IsAny,
    UseControllerProps,
} from "react-hook-form";

/** A form field path whose value can be represented by a GTKX control. */
type FormFieldPath<TFieldValues extends FieldValues, TValue> = FieldPathByValue<
    TFieldValues,
    TValue | null | undefined
>;

/** React Hook Form controller options shared by every GTKX form field. */
type FormFieldProps<
    TFieldValues extends FieldValues = FieldValues,
    TName extends FieldPath<TFieldValues> = FieldPath<TFieldValues>,
    TTransformedValues = TFieldValues,
> = UseControllerProps<TFieldValues, TName, TTransformedValues>;

/**
 * Props for an Adwaita entry row controlled by React Hook Form. Accessible props such as `accessibleDescription`
 * describe the row, not the text field inside it that takes the focus. A native handler for an edit, such as
 * `onNotifyText`, runs after the form has received the edit.
 */
type EntryRowProps<
    TFieldValues extends FieldValues = FieldValues,
    TName extends FormFieldPath<TFieldValues, string> = FormFieldPath<TFieldValues, string>,
    TTransformedValues = TFieldValues,
> = Omit<AdwEntryRowProps, "accessibleInvalid" | "text" | "defaultText"> &
    FormFieldProps<TFieldValues, TName, TTransformedValues>;

/**
 * Props for an Adwaita password entry row controlled by React Hook Form. Accessible props such as
 * `accessibleDescription` describe the row, not the password field inside it that takes the focus. A native handler for
 * an edit, such as `onNotifyText`, runs after the form has received the edit.
 */
type PasswordEntryRowProps<
    TFieldValues extends FieldValues = FieldValues,
    TName extends FormFieldPath<TFieldValues, string> = FormFieldPath<TFieldValues, string>,
    TTransformedValues = TFieldValues,
> = Omit<AdwPasswordEntryRowProps, "accessibleInvalid" | "text" | "defaultText"> &
    FormFieldProps<TFieldValues, TName, TTransformedValues>;

/** Props for an Adwaita switch row controlled by React Hook Form. */
type SwitchRowProps<
    TFieldValues extends FieldValues = FieldValues,
    TName extends FormFieldPath<TFieldValues, boolean> = FormFieldPath<TFieldValues, boolean>,
    TTransformedValues = TFieldValues,
> = Omit<AdwSwitchRowProps, "accessibleInvalid" | "active" | "defaultActive"> &
    FormFieldProps<TFieldValues, TName, TTransformedValues>;

/**
 * Props for an Adwaita spin row controlled by React Hook Form. Accessible props such as `accessibleDescription`
 * describe the row, not the spin button inside it that takes the focus. A native handler for an edit, such as
 * `onNotifyValue`, runs after the form has received the edit.
 */
type SpinRowProps<
    TFieldValues extends FieldValues = FieldValues,
    TName extends FormFieldPath<TFieldValues, number> = FormFieldPath<TFieldValues, number>,
    TTransformedValues = TFieldValues,
> = Omit<AdwSpinRowProps, "accessibleInvalid" | "text" | "value" | "defaultText" | "defaultValue"> &
    FormFieldProps<TFieldValues, TName, TTransformedValues>;

/**
 * The type of the ids of a `ComboRow`'s choices, for a field of type `TValue`: the strings in `TValue` under
 * `future.v3TypedFormChoices`, and any `string` without it or for a form without a type.
 */
type FormChoiceId<TValue> = "v3TypedFormChoices" extends keyof FutureTypes
    ? IsAny<TValue> extends true
        ? string
        : Extract<TValue, string>
    : string;

/**
 * Props for an ID-based Adwaita combo row controlled by React Hook Form. With `control` passed, TypeScript infers every
 * type parameter, so renderers get the item and section types of `items` or `sections`; naming the form type explicitly
 * leaves them `unknown`. Under `future.v3TypedFormChoices`, the ids of the choices, which `onSelectionChanged` also
 * receives, have the type of the field; without it, they are any `string`.
 */
type ComboRowProps<
    TFieldValues extends FieldValues = FieldValues,
    TName extends FieldPathByValue<TFieldValues, string> = FieldPathByValue<TFieldValues, string>,
    TTransformedValues = TFieldValues,
    TItem = unknown,
    TSection = unknown,
> = DistributedOmit<
    BaseComboRowProps<TItem, TSection, FormChoiceId<FieldPathValue<TFieldValues, TName>>>,
    "accessibleInvalid" | "selectedId"
> &
    FormFieldProps<TFieldValues, TName, TTransformedValues>;

export {
    type ComboRowProps,
    type EntryRowProps,
    type FormChoiceId,
    type FormFieldPath,
    type FormFieldProps,
    type PasswordEntryRowProps,
    type SpinRowProps,
    type SwitchRowProps,
};
