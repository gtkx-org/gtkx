import type { BooleanArgDef, StringArgDef } from "citty";
import { resolveMcpSocketPath } from "@gtkx/mcp/internal";
import { resolveHeadlessOptions, startHeadlessDisplay } from "@gtkx/vitest/headless";

type HeadlessDevDisplay = {
    stop: () => void;
    mcpSocketPath: string;
};

const SHELL_VARIABLES = ["GDK_DEBUG", "GDK_DISABLE", "GSK_DEBUG", "GSK_RENDERER", "GTK_DEBUG"];

const headlessArgs: { headless: BooleanArgDef; size: StringArgDef } = {
    headless: {
        type: "boolean",
        description: "Run on an isolated headless Wayland display",
    },
    size: {
        type: "string",
        description: "Headless display size as WIDTHxHEIGHT; requires --headless (default: 1024x768)",
    },
};

const assertHeadlessArgs = (args: { headless?: boolean | undefined; size?: string | undefined }): void => {
    if (args.size !== undefined && !args.headless) {
        throw new Error("--size requires --headless");
    }
};

const startHeadlessDevDisplay = async (size?: string): Promise<HeadlessDevDisplay> => {
    const mcpSocketPath = resolveMcpSocketPath();

    const fromShell = Object.fromEntries(
        SHELL_VARIABLES.flatMap((name) => {
            const value = process.env[name];

            return value === undefined ? [] : [[name, value]];
        }),
    );

    const stopDisplay = await startHeadlessDisplay(resolveHeadlessOptions({ ...(size !== undefined && { size }) }));
    Object.assign(process.env, fromShell);
    let isStopped = false;

    const stop = (): void => {
        if (isStopped) {
            return;
        }

        isStopped = true;
        process.removeListener("exit", stop);
        stopDisplay();
    };

    process.once("exit", stop);

    return { stop, mcpSocketPath };
};

export { assertHeadlessArgs, headlessArgs, startHeadlessDevDisplay };
