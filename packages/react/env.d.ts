declare module "virtual:gtkx-config" {
    /**
     * The application id from `gtkx.config.ts`, used as the default for application elements. In the Storybook explorer
     * it has a `.Storybook` suffix, and application elements in stories default to an id of their own.
     */
    export const applicationId: import("@gtkx/config").ResolvedConfig["applicationId"];
    /** The production application id, used as the gettext domain and for the program name in every mode. */
    export const translationDomain: import("@gtkx/config").ResolvedConfig["translationDomain"];
    /** The resource base derived from `gtkx.config.ts`, used by application elements. */
    export const resourceBasePath: string;
    /**
     * Signals a user can trigger, which stay blocked while props are written, keyed by GLib type name.
     * `notify` is blocked only for the property being written.
     */
    export const userEventSignals: import("@gtkx/config").ResolvedConfig["userEventSignals"];
    /** The `future` flags from `gtkx.config.ts`, each resolved to whether it is on. */
    export const future: import("@gtkx/config").ResolvedConfig["future"];
    /**
     * What `elements.config` in `gtkx.config.ts` declares for the renderer, keyed by GLib type name: whether a type is
     * lazy, and the props it lists as construct-only. A built-in type carries its own `props` with those joined.
     */
    export const elements: Record<
        string,
        {
            isLazy?: true;
            props?: import("@gtkx/react/config").ElementPropsExport | { constructOnly: string[] };
        }
    >;
    /**
     * The controlled props that `elements.config` in `gtkx.config.ts` declares, keyed by GLib type name. The renderer
     * adds them to the built-in ones.
     */
    export const controlledProps: import("@gtkx/config").ResolvedConfig["controlledProps"];
}
