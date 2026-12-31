import type * as Gio from "@gtkx/gi/gio";
import { type ReactNode, type Ref, use, useImperativeHandle, useMemo } from "react";
import { createSettings, type SettingsSchema } from "../utils/settings.js";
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
    /**
     * Settings backend that stores the values, such as one `Gio.keyfileSettingsBackendNew` creates for a file; the
     * default backend when omitted. Give the same object on every render: the hooks below follow another backend to a
     * new `Gio.Settings` instance, while the children stay mounted.
     */
    backend?: Gio.SettingsBackend | undefined;
    /**
     * Receives the `Gio.Settings` instance, for calls the hooks do not cover such as `reset` and `createAction`.
     *
     * @example
     * A dialog that saves only when the user confirms renders its own provider and delays the instance's changes. The
     * hooks inside the provider read and write those changes, and `settings.apply()` saves them. Without that call,
     * they go when the dialog closes.
     * ```tsx
     * <SettingsProvider
     *     schema={schema}
     *     ref={(instance) => {
     *         instance?.delay();
     *         setSettings(instance);
     *     }}
     * >
     *     <DarkStyleRow />
     * </SettingsProvider>
     * ```
     */
    ref?: Ref<Gio.Settings>;
    /** Elements whose `useSetting`, `useSettingWritable` and `useBindSetting` calls use the instance. */
    children?: ReactNode;
};

const SettingsRef = ({ settings, ref }: SettingsRefProps): ReactNode => {
    useImperativeHandle(ref, () => settings, [settings]);

    return null;
};

/**
 * Owns the `Gio.Settings` instance of a schema and gives it to the `useSetting`, `useSettingWritable` and
 * `useBindSetting` calls below that name the same schema. Providers nest, one per schema or relocatable path.
 *
 * When `schema` has another path of a relocatable schema, the children stay mounted and the hooks below follow the
 * instance of that path; a `key` made from the path remounts them instead. They are remounted when `schema` names
 * another id.
 */
function SettingsProvider({ schema, backend, ref, children }: SettingsProviderProps): ReactNode {
    const { id, path, source } = schema;
    const parent = use(SettingsContext);

    const instance = useMemo(() => {
        const settings = createSettings({ id, path, source }, backend);

        return { settings, store: createSettingsStore(settings) };
    }, [id, path, source, backend]);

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
