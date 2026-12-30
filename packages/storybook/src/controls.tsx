import type { ReactNode } from "react";
import { ComboRow } from "@gtkx/components";
import { markupEscapeText } from "@gtkx/gi/glib";
import { AdwActionRow, AdwEntryRow, AdwPreferencesGroup, AdwSpinRow, AdwSwitchRow } from "@gtkx/jsx/adw";
import { GtkAdjustment } from "@gtkx/jsx/gtk";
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

type Bounds = { min: number; max: number; step: number };

const NO_SELECTION_ID = "no-selection";
const NO_SELECTION_LABEL = "Choose option...";

const isObject = (value: unknown): value is Args =>
    value !== null && typeof value === "object" && !Array.isArray(value);

const isWithinBoundsOrAbsent = (value: unknown, min: number, max: number): boolean =>
    value === undefined || (typeof value === "number" && Number.isFinite(value) && value >= min && value <= max);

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

const NumberControl = ({
    argument,
    title,
    value,
    settings,
    isDisabled,
    onChange,
}: Omit<ControlProps, "type" | "options">): ReactNode => {
    const bounds = getBounds(settings);

    if (bounds === null || !isWithinBoundsOrAbsent(value, bounds.min, bounds.max)) {
        return <NoControl title={title} description="Provide a finite number and valid bounds." />;
    }

    const { min, max, step } = bounds;
    const currentValue = typeof value === "number" ? value : Math.max(min, Math.min(0, max));

    return (
        <AdwSpinRow
            name={`storybook-control-${argument}`}
            title={markupEscapeText(title, -1)}
            sensitive={!isDisabled}
            value={currentValue}
            digits={Math.max(numberDigits(step), numberDigits(currentValue))}
            numeric
            widthChars={8}
            adjustment={
                <GtkAdjustment
                    lower={min}
                    upper={max}
                    stepIncrement={step}
                    pageIncrement={Math.min(Number.MAX_VALUE, step * 10)}
                    value={currentValue}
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

const Control = (props: ControlProps): ReactNode => {
    const { argument, title, value, type, settings, isDisabled, onChange } = props;

    if (settings.disable === true) {
        return <NoControl title={title} />;
    }

    switch (type) {
        case "boolean": {
            return (
                <AdwSwitchRow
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
        }
        case "text": {
            return (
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
        }
        case "number":
        case "range": {
            return <NumberControl {...props} />;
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
