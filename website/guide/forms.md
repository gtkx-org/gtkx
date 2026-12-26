---
title: "Forms"
description: "Connect React Hook Form to native Adwaita rows, focus and validation feedback."
---

# Forms

`@gtkx/forms` connects [React Hook Form](https://react-hook-form.com) to native Adwaita rows. For form state, validation rules and submission, see the [React Hook Form documentation](https://react-hook-form.com/docs).

Install the package with React Hook Form:

```bash
npm install @gtkx/forms react-hook-form@^7
```

## Connect a form

Pass `control={form.control}` to infer the row's field names from your form type. GTK buttons submit through `onClicked`:

<<< @/figures/guide/forms-preferences.tsx [src/preferences-form.tsx]

You can also import `FormProvider` from `@gtkx/forms` to supply the control to rows below it. When a row relies on the provider, give it the form type explicitly, such as `<EntryRow<Preferences> name="displayName" />`, to check its field name.

## Choose a row

| Row                                                                                                             | Stored value |
| --------------------------------------------------------------------------------------------------------------- | ------------ |
| `EntryRow`, <span id="passwords"></span>[`PasswordEntryRow`](/reference/@gtkx/forms/functions/PasswordEntryRow) | Text         |
| `SwitchRow`                                                                                                     | Boolean      |
| `SpinRow`                                                                                                       | Number       |
| `ComboRow`                                                                                                      | Item ID      |

The rows retain their native props, children, refs and signal handlers.

Text and spin rows report each edit as the user types. The form owns the current value, so change it with `setValue` or `reset`.

`ComboRow` takes the same `items`, `sections` and renderers as the [collection `DropDown`](/guide/components#dropdown) and stores the selected item's ID.

## Native validation feedback

An invalid row gets Adwaita's `error` style and shows the message as its tooltip. A screen reader reports it as invalid.

<figure class="result">
    <img class="result-light" src="/figures/guide-forms-preferences-light.png" width="420" height="300" loading="lazy" alt="A window titled Forms with a Preferences group: an empty Display name row outlined in red with the text cursor in it, a Theme row set to Follow system, and a Save button." />
    <img class="result-dark" src="/figures/guide-forms-preferences-dark.png" width="420" height="300" loading="lazy" alt="A window titled Forms with a Preferences group: an empty Display name row outlined in red with the text cursor in it, a Theme row set to Follow system, and a Save button." />
    <figcaption>Captured from <a href="#connect-a-form">the form above</a> after clicking <strong>Save</strong> with an empty display name. The row has the <code>error</code> class and the focus.</figcaption>
</figure>

The rows do not add a persistent error label. Render one beside the row when your application needs visible feedback.

## Submit with Enter

A text row emits `onEntryActivated` when the user presses Enter in it. Submit the form there:

<<< @/figures/guide/forms-sign-in.tsx [src/sign-in-form.tsx]

Enter in an incomplete form shows its errors and moves the focus to the first invalid row.

## Disabled fields

<span id="focus-and-disabled-fields"></span>`disabled` makes a row insensitive and omits its value from submission. Use the native `sensitive={false}` prop when the value should remain in the submitted form. Disabling the whole form also disables its rows.

## Other GTK controls

For a control without a form row, use [`Controller`](https://react-hook-form.com/docs/usecontroller/controller) from `@gtkx/forms` and connect its `field` to the control's props and signals:

```tsx
import { Controller, useForm } from "@gtkx/forms";
import { GtkCheckButton, GtkEventControllerFocus } from "@gtkx/jsx/gtk";

type Terms = { accepted: boolean };

export const TermsForm = () => {
    const form = useForm<Terms>({ defaultValues: { accepted: false } });

    return (
        <Controller
            control={form.control}
            name="accepted"
            rules={{ required: "Accept the terms to continue" }}
            render={({ field, fieldState }) => (
                <GtkCheckButton
                    label="I accept the terms"
                    active={field.value}
                    onToggled={(button) => field.onChange(button.getActive())}
                    ref={(button) =>
                        field.ref(button && { focus: () => button.grabFocus() })
                    }
                    cssClasses={fieldState.invalid ? ["error"] : []}
                    controllers={
                        <GtkEventControllerFocus onLeave={field.onBlur} />
                    }
                />
            )}
        />
    );
};
```

`field.ref` needs a handle with a no-argument `focus()` method. Passing the widget directly does not focus it, because a widget has `grabFocus()` and no `focus()`.

See the [forms reference](/reference/@gtkx/forms/) for GTKX prop types and the [testing guide](/guide/testing) for driving native controls.

## React Compiler

GTKX compiles components with the React Compiler [by default](/reference/@gtkx/config/index/type-aliases/Config#reactcompiler), so read a field with `useWatch` rather than `form.watch`, which [can return a stale value](https://react-hook-form.com/docs/useform/watch) in a compiled component.

Read form state such as `isValid` with `useFormState` rather than `form.formState`, or a button can stay insensitive after the form becomes valid:

```tsx
import { useFormState } from "@gtkx/forms";

const { isValid } = useFormState({ control: form.control });
```

If an error below a field array or a nested object does not appear, see [Troubleshooting](/guide/troubleshooting#a-nested-form-error-does-not-appear).
