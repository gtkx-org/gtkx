import type { Plugin } from "vite";

const MODULE_LEVEL_DIRECTIVE = "MODULE_LEVEL_DIRECTIVE";
const REACT_DIRECTIVES = ['"use client"', '"use server"'];

const gtkxReactDirectives = (): Plugin => ({
    name: "gtkx:react-directives",
    apply: "build",

    onLog: (_level, log) =>
        log.code !== MODULE_LEVEL_DIRECTIVE || !REACT_DIRECTIVES.some((directive) => log.message.includes(directive)),
});

export { gtkxReactDirectives };
