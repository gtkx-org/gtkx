import type { ReactNode } from "react";
import * as GLib from "@gtkx/gi/glib";
import { GSimpleAction } from "@gtkx/jsx/gio";
import { useMemo } from "react";
import type { ParameterActionProps } from "./types.js";

/**
 * Renders a `Gio.SimpleAction` that receives its parameter as a plain JavaScript value instead of a `GLib.Variant`. A
 * menu item passes the parameter as its `target`, and a button as its `actionTarget`.
 */
const ParameterAction = <S extends string>({
    parameterType,
    onActivate,
    ...rest
}: ParameterActionProps<S>): ReactNode => {
    const type = useMemo(() => GLib.VariantType.new(parameterType), [parameterType]);

    return (
        <GSimpleAction
            {...rest}
            parameterType={type}
            onActivate={(parameter) => {
                if (parameter !== null) {
                    onActivate?.(parameter.deepUnpack<S>());
                }
            }}
        />
    );
};

export { ParameterAction };
