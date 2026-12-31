import type { State } from "../gst/gst.js";

declare class Pipeline {
    getByName(name: string): object | null;
    setMode(mode: number): boolean;
    setState(state: State): number;
}

export { Pipeline };
