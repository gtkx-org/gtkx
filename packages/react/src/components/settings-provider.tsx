import * as Gio from "@gtkx/gi/gio";
import { type ReactNode, type Ref, use, useImperativeHandle, useMemo } from "react";
import { lookupSettingsSchema, type SettingsSchema } from "../utils/settings.js";
import { createSettingsStore, SettingsContext, type SettingsScope } from "./settings-context.js";

type SettingsRefProps = { settings: Gio.Settings; ref?: Ref<Gio.Settings> | undefined };

/** Props of {@link SettingsProvider}. */
type SettingsProviderProps = {
    /**
     * Schema to instantiate: a module GTKX generates for a `.gschema.xml` or `gsettings:<id>` import, one path of a
     * relocatable schema obtained from its `at(path)`, or a hand-written object describing a schema installed on the
     * system.
     */
    schema: SettingsSchema;
    /** Receives the `Gio.Settings` instance, for calls the hooks do not cover such as `reset` and `createAction`. */
    ref?: Ref<Gio.Settings>;
    /** Elements whose `useSetting` and `useBindSetting` calls use the instance. */
    children?: ReactNode;
};

const SettingsRef = ({ settings, ref }: SettingsRefProps): ReactNode => {
    useImperativeHandle(ref, () => settings, [settings]);

    return null;
};

/**
 * Owns the `Gio.Settings` instance of a schema and gives it to the `useSetting` and `useBindSetting` calls
 * below that name the same schema. Providers nest, one per schema or relocatable path.
 *
 * When `schema` names another path of a relocatable schema, the children stay mounted and the hooks below follow the
 * instance of that path; a `key` made from the path remounts them instead. They are remounted when `schema` names
 * another id.
 */
function SettingsProvider({ schema, ref, children }: SettingsProviderProps): ReactNode {
    const { id, path, source } = schema;
    const parent = use(SettingsContext);
    const instance = useMemo(() => {
        const settings = new Gio.Settings({ settingsSchema: lookupSettingsSchema({ id, source }), path });

        return { settings, store: createSettingsStore(settings) };
    }, [id, path, source]);
    const scope = useMemo((): SettingsScope => ({ id, path, ...instance, parent }), [id, path, instance, parent]);

    return (
        <>
            <SettingsRef ref={ref} settings={instance.settings} />
            <SettingsContext key={id} value={scope}>
                {children}
            </SettingsContext>
        </>
    );
}

export { SettingsProvider, type SettingsProviderProps };
