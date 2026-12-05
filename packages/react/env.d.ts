declare module "virtual:gtkx-config" {
    /** The application id from `gtkx.config.ts`, used as the default for application elements. */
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
    /** The elements that `elements.config` in `gtkx.config.ts` marks `isLazy`, keyed by GLib type name. */
    export const elements: Record<string, import("@gtkx/react/config").ElementConfig>;
}
