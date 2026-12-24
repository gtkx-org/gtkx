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

| Row                            | Stored value |
| ------------------------------ | ------------ |
| `EntryRow`, `PasswordEntryRow` | Text         |
| `SwitchRow`                    | Boolean      |
| `SpinRow`                      | Number       |
| `ComboRow`                     | Item ID      |

The rows retain their native props, children, refs and signal handlers.

Text and spin rows report each edit as the user types. `SpinRow` reports the number GTK would commit, and its text stays as typed until the user presses Enter or leaves the row.

The form owns the current value, so change it with `setValue` or `reset`. The row shows those values without reporting them as edits, so the options you pass to `setValue` alone decide dirty state and validation.

If GTK clamps a value to a spin row's range or cuts text at `maxLength`, the form keeps the stored value and submits it. The row is marked invalid, and a development build logs a warning, until an edit replaces the value.

`ComboRow` takes the same `items`, `sections` and renderers as the [collection `DropDown`](/guide/components#dropdown) and stores the selected item's ID, which stays stable when items move or their labels change. Turn on [`v3TypedFormChoices`](/reference/@gtkx/config/index/type-aliases/FutureOptions#v3typedformchoices) to check the IDs of its choices against the type of the field.

## Native validation feedback

An invalid row gains Adwaita's `error` CSS class. The row and, for text and spin rows, the field that receives focus expose an accessible invalid state. When validation supplies a message, the row uses it as its tooltip, and in text and spin rows the field that receives focus uses it as its accessible description. Correcting the field restores the caller's classes and tooltip and clears that description.

In text and spin rows, a screen reader announces the field that receives focus, not the row around it. Accessible props such as `accessibleDescription` describe the row and do not reach that field.

<figure class="result">
    <img class="result-light" src="/figures/guide-forms-preferences-light.png" width="420" height="300" loading="lazy" alt="A window titled Forms with a Preferences group: an empty Display name row outlined in red with the text cursor in it, a Theme row set to Follow system, and a Save button." />
    <img class="result-dark" src="/figures/guide-forms-preferences-dark.png" width="420" height="300" loading="lazy" alt="A window titled Forms with a Preferences group: an empty Display name row outlined in red with the text cursor in it, a Theme row set to Follow system, and a Save button." />
    <figcaption>Captured from <a href="#connect-a-form">the form above</a> after clicking <strong>Save</strong> with an empty display name. The row has the <code>error</code> class and the focus.</figcaption>
</figure>

The rows do not add a persistent error label. Render one beside the row when your application needs visible feedback. Native handlers such as `onNotifyText` on an entry row or `onNotifyValue` on a spin row still run after the form receives an edit.

## Focus and disabled fields

Form focus operations, including focus on the first invalid field, reach the native row through `grabFocus()`.

Leaving the row's native subtree marks the field touched and supports blur validation. Moving focus between widgets inside the same row does not.

`disabled` makes a row insensitive and omits its value from submission. Use the native `sensitive={false}` prop when the value should remain in the submitted form. Disabling the whole form also disables its rows.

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

`field.ref` needs a handle with a no-argument `focus()` method. Passing the widget directly does not work, because GTK's `focus` method expects a direction.

See the [forms reference](/reference/@gtkx/forms/) for GTKX prop types and the [testing guide](/guide/testing) for driving native controls.

## React Compiler

GTKX compiles components with the React Compiler [by default](/reference/@gtkx/config/index/type-aliases/Config#reactcompiler), so read a field with `useWatch` rather than `form.watch`. The compiler leaves a component that calls `watch` from `useForm` or `useFormContext` uncompiled and warns about it. When `form` or `watch` arrives as a prop, the compiler can cache what `watch` returns, as [React Hook Form documents](https://react-hook-form.com/docs/useform/watch), and the component keeps showing a stale value after `setValue`:

```tsx
import { useWatch } from "@gtkx/forms";

const theme = useWatch({ control: form.control, name: "theme" });
```

React Hook Form also updates nested `formState.errors` objects in place, so the compiler can keep rendering an old result for a message read below a field array or a nested object. For example, once `errors.stops` holds an error for an empty row, a field array `validate` rule that fails on submit adds `root` to that same object, and a label showing `errors.stops?.root?.message` never appears. Add the [`"use no memo"`](https://react.dev/reference/react-compiler/directives/use-no-memo) directive at the top of a component that renders such messages:

```tsx
import { useFieldArray, useForm } from "@gtkx/forms";
import { GtkLabel } from "@gtkx/jsx/gtk";

type Trip = { stops: { city: string; nights: number }[] };

const StopsError = () => {
    "use no memo";
    const form = useForm<Trip>({ defaultValues: { stops: [] } });
    useFieldArray({
        control: form.control,
        name: "stops",
        rules: {
            validate: (stops) => stops.length <= 6 || "Plan at most six stops",
        },
    });
    const message = form.formState.errors.stops?.root?.message;

    return message ? <GtkLabel cssClasses={["error"]} label={message} /> : null;
};
```
