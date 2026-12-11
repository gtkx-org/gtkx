import { ParamSpec } from "../gobject.js";

declare module "../gobject.js" {
    interface ParamSpec {
        /** Nickname of the spec, as `getNick` returns it. */
        readonly nick: string;

        /** Short description of the spec, as `getBlurb` returns it. */
        readonly blurb: string | null;
    }
}

Object.defineProperties(ParamSpec.prototype, {
    nick: {
        get(this: ParamSpec): string {
            return this.getNick();
        },
    },
    blurb: {
        get(this: ParamSpec): string | null {
            return this.getBlurb();
        },
    },
});

export {};
