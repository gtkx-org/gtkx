declare module "@babel/preset-typescript" {
    import type { PluginTarget } from "@babel/core";
    const preset: PluginTarget & { default?: PluginTarget };
    export default preset;
}
