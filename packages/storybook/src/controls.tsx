import type * as Adw from "@gtkx/gi/adw";
import type { ReactNode, RefCallback } from "react";
import { ComboRow } from "@gtkx/components";
import * as Gdk from "@gtkx/gi/gdk";
import { markupEscapeText } from "@gtkx/gi/glib";
import * as Gtk from "@gtkx/gi/gtk";
import { AdwActionRow, AdwEntryRow, AdwPreferencesGroup, AdwSpinRow, AdwSwitchRow } from "@gtkx/jsx/adw";
import { GtkAdjustment, GtkButton, GtkColorDialog, GtkColorDialogButton } from "@gtkx/jsx/gtk";
import { useLayoutEffect, useRef, useState } from "react";
import type { Args, ArgTypes } from "./types.js";
import { isConditionalArgIncluded } from "./upstream.js";

type ControlsProps = { argTypes: ArgTypes; args: Args; globals: Args; onChange: (update: Args) => void };

type ControlProps = {
    argument: string;
    title: string;
    value: unknown;
    type: string;
    settings: Args;
    options: unknown;
    isDisabled: boolean;
    onChange: (update: Args) => void;
};

type SettableControlProps = ControlProps & {
    focusRef: RefCallback<Gtk.Widget> | undefined;
    onSet: (value: unknown) => void;
};

type UnsetControlProps = Pick<SettableControlProps, "argument" | "title" | "isDisabled" | "onSet"> & {
    label: string;
    initialValue: unknown;
};

type Bounds = { min: number; max: number; step: number };

const NO_SELECTION_ID = "no-selection";
const NO_SELECTION_LABEL = "Choose option...";

const isObject = (value: unknown): value is Args =>
    value !== null && typeof value === "object" && !Array.isArray(value);

const isWithinBounds = (value: unknown, { min, max }: Bounds): value is number =>
    typeof value === "number" && Number.isFinite(value) && value >= min && value <= max;

const getBounds = (settings: Args): Bounds | null => {
    const min = settings.min ?? -Number.MAX_SAFE_INTEGER;
    const max = settings.max ?? Number.MAX_SAFE_INTEGER;
    const step = settings.step ?? 1;

    if (
        typeof min !== "number" ||
        typeof max !== "number" ||
        typeof step !== "number" ||
        !Number.isFinite(min) ||
        !Number.isFinite(max) ||
        !Number.isFinite(step) ||
        step <= 0 ||
        min > max
    ) {
        return null;
    }

    return { min, max, step };
};

const getControlType = (control: unknown): string => {
    const type = isObject(control) ? control.type : control;

    return typeof type === "string" ? type : "unknown";
};

const controlTitle = (name: unknown, argument: string): string => (typeof name === "string" ? name : argument);

const numberDigits = (value: number): number => {
    const [coefficient = "", exponent = "0"] = String(value).split("e", 2);
    const fraction = coefficient.split(".", 2)[1]?.length ?? 0;
    const digits = Math.max(0, fraction - Number(exponent));

    return Math.min(20, digits);
};

const NoControl = ({ title, description }: { title: string; description?: string }): ReactNode => (
    <AdwActionRow
        title={markupEscapeText(title, -1)}
        subtitle={description === undefined ? undefined : markupEscapeText(description, -1)}
        sensitive={false}
    />
);

const UnsetControl = ({ argument, title, label, initialValue, isDisabled, onSet }: UnsetControlProps): ReactNode => {
    const set = (): void => {
        onSet(initialValue);
    };

    return (
        <AdwActionRow
            name={`storybook-control-${argument}`}
            title={markupEscapeText(title, -1)}
            sensitive={!isDisabled}
            activatable
            onActivated={set}
            suffix={<GtkButton label={label} valign={Gtk.Align.CENTER} onClicked={set} />}
        />
    );
};

const BooleanControl = (props: SettableControlProps): ReactNode => {
    const { argument, title, value, isDisabled, onChange, focusRef } = props;

    if (value === undefined) {
        return <UnsetControl {...props} label="Set boolean" initialValue={false} />;
    }

    return (
        <AdwSwitchRow
            ref={focusRef}
            name={`storybook-control-${argument}`}
            title={markupEscapeText(title, -1)}
            sensitive={!isDisabled}
            active={value === true}
            onNotifyActive={(isActive) => {
                if (!Object.is(isActive, value)) {
                    onChange({ [argument]: isActive });
                }
            }}
        />
    );
};

const TextControl = ({ argument, title, value, isDisabled, onChange }: ControlProps): ReactNode => (
    <AdwEntryRow
        name={`storybook-control-${argument}`}
        title={markupEscapeText(title, -1)}
        sensitive={!isDisabled}
        text={typeof value === "string" ? value : ""}
        onNotifyText={(text) => {
            if (!Object.is(text, value)) {
                onChange({ [argument]: text });
            }
        }}
    />
);

const NumberControl = (props: SettableControlProps): ReactNode => {
    const { argument, title, value, settings, isDisabled, onChange, focusRef } = props;
    const bounds = getBounds(settings);

    if (bounds === null || !(value === undefined || isWithinBounds(value, bounds))) {
        return <NoControl title={title} description="Provide a finite number and valid bounds." />;
    }

    const { min, max, step } = bounds;

    if (value === undefined) {
        return <UnsetControl {...props} label="Set number" initialValue={Math.max(min, Math.min(0, max))} />;
    }

    return (
        <AdwSpinRow
            ref={focusRef}
            name={`storybook-control-${argument}`}
            title={markupEscapeText(title, -1)}
            sensitive={!isDisabled}
            value={value}
            digits={Math.max(numberDigits(step), numberDigits(value))}
            numeric
            widthChars={8}
            adjustment={
                <GtkAdjustment
                    lower={min}
                    upper={max}
                    stepIncrement={step}
                    pageIncrement={Math.min(Number.MAX_VALUE, step * 10)}
                    value={value}
                />
            }
            onNotifyValue={(next) => {
                if (!Object.is(next, value)) {
                    onChange({ [argument]: next });
                }
            }}
        />
    );
};

const SelectControl = (props: Omit<ControlProps, "type">): ReactNode => {
    const { argument, title, value, options, settings, isDisabled, onChange } = props;

    if (
        !Array.isArray(options) ||
        options.length === 0 ||
        options.some(
            (option: unknown) =>
                option !== null &&
                typeof option !== "string" &&
                typeof option !== "number" &&
                typeof option !== "boolean",
        )
    ) {
        return <NoControl title={title} description="Provide a list of text, number, or boolean options." />;
    }

    const values: unknown[] = options;
    const selected = values.findIndex((option) => Object.is(option, value));
    const labels = isObject(settings.labels) ? settings.labels : {};

    const items = [
        { id: NO_SELECTION_ID, value: NO_SELECTION_LABEL },
        ...values.map((option, index) => {
            const label = labels[String(option)];

            return { id: String(index), value: typeof label === "string" ? label : String(option) };
        }),
    ];

    return (
        <ComboRow
            name={`storybook-control-${argument}`}
            title={markupEscapeText(title, -1)}
            sensitive={!isDisabled}
            items={items}
            selectedId={selected === -1 ? NO_SELECTION_ID : String(selected)}
            onSelectionChanged={(id) => {
                if (id === NO_SELECTION_ID) {
                    onChange({ [argument]: undefined });

                    return;
                }

                if (id === null) {
                    return;
                }

                onChange({ [argument]: values[Number(id)] });
            }}
        />
    );
};

const parseColor = (value: unknown): Gdk.RGBA | null => {
    const color = new Gdk.RGBA();

    return typeof value === "string" && color.parse(value) ? color : null;
};

const ColorControl = (props: SettableControlProps): ReactNode => {
    const { argument, title, value, isDisabled, onChange, focusRef } = props;
    const [button, setButton] = useState<Gtk.ColorDialogButton | null>(null);
    const color = parseColor(value);

    if (value === undefined) {
        return <UnsetControl {...props} label="Set color" initialValue="#000000" />;
    }

    if (color === null) {
        return <NoControl title={title} description="Provide a CSS color." />;
    }

    return (
        <AdwActionRow
            ref={focusRef}
            name={`storybook-control-${argument}`}
            title={markupEscapeText(title, -1)}
            sensitive={!isDisabled}
            activatableWidget={button ?? undefined}
            suffix={
                <GtkColorDialogButton
                    ref={setButton}
                    valign={Gtk.Align.CENTER}
                    dialog={<GtkColorDialog />}
                    rgba={color}
                    onNotifyRgba={(picked) => {
                        if (picked !== null && picked.toString() !== color.toString()) {
                            onChange({ [argument]: picked.toString() });
                        }
                    }}
                />
            }
        />
    );
};

const stringifyJson = (value: unknown): string | undefined => {
    try {
        return JSON.stringify(value);
    } catch {
        return undefined;
    }
};

const parseJson = (text: string): unknown => {
    try {
        return JSON.parse(text);
    } catch {
        return undefined;
    }
};

const ObjectControl = ({ argument, title, value, isDisabled, onChange }: ControlProps): ReactNode => {
    const rowRef = useRef<Adw.EntryRow>(null);
    const [text, setText] = useState(() => (value === undefined ? "" : stringifyJson(value)));
    const isUnset = value === undefined && text === "";
    const isInvalid = text !== undefined && !isUnset && parseJson(text) === undefined;

    useLayoutEffect(() => {
        const delegate = rowRef.current?.getDelegate();

        if (isInvalid) {
            delegate?.updateState([Gtk.AccessibleState.INVALID], [Gtk.AccessibleInvalidState.TRUE]);
        } else {
            delegate?.resetState(Gtk.AccessibleState.INVALID);
        }
    }, [isInvalid]);

    if (text === undefined) {
        return <NoControl title={title} description="Provide a value that JSON can represent." />;
    }

    return (
        <AdwEntryRow
            ref={rowRef}
            name={`storybook-control-${argument}`}
            title={markupEscapeText(title, -1)}
            sensitive={!isDisabled}
            cssClasses={isInvalid ? ["error"] : []}
            text={text}
            onNotifyText={(next) => {
                const parsed = parseJson(next);
                setText(next);

                if (parsed !== undefined) {
                    onChange({ [argument]: parsed });
                }
            }}
        />
    );
};

const focusWidget = (widget: Gtk.Widget | null): void => {
    widget?.grabFocus();
};

const Control = (props: ControlProps): ReactNode => {
    const { argument, title, type, settings, onChange } = props;
    const [isSetHere, setIsSetHere] = useState(false);

    const settableProps: SettableControlProps = {
        ...props,
        focusRef: isSetHere ? focusWidget : undefined,
        onSet: (initialValue) => {
            setIsSetHere(true);
            onChange({ [argument]: initialValue });
        },
    };

    if (settings.disable === true) {
        return <NoControl title={title} />;
    }

    switch (type) {
        case "boolean": {
            return <BooleanControl {...settableProps} />;
        }
        case "text": {
            return <TextControl {...props} />;
        }
        case "number":
        case "range": {
            return <NumberControl {...settableProps} />;
        }
        case "color": {
            return <ColorControl {...settableProps} />;
        }
        case "object": {
            return <ObjectControl {...props} />;
        }
        case "select":
        case "radio":
        case "inline-radio": {
            return <SelectControl {...props} />;
        }
        default: {
            return <NoControl title={title} description={`Unsupported control: ${type}`} />;
        }
    }
};

const Controls = ({ argTypes, args, globals, onChange }: ControlsProps): ReactNode => (
    <AdwPreferencesGroup title="Controls">
        {Object.entries(argTypes).map(([argument, annotation]) => {
            const control: unknown = annotation?.control;
            const table = isObject(annotation?.table) ? annotation.table : {};

            if (
                control === undefined ||
                table.disable === true ||
                !isConditionalArgIncluded(annotation ?? {}, args, globals)
            ) {
                return null;
            }

            return (
                <Control
                    key={argument}
                    argument={argument}
                    title={controlTitle(annotation?.name, argument)}
                    value={args[argument]}
                    type={getControlType(control)}
                    settings={isObject(control) ? control : {}}
                    options={annotation?.options}
                    isDisabled={table.readonly === true}
                    onChange={onChange}
                />
            );
        })}
    </AdwPreferencesGroup>
);

export { Controls };
