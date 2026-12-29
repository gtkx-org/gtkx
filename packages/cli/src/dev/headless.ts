import { resolveMcpSocketPath } from "@gtkx/mcp/internal";
import { resolveHeadlessOptions, startHeadlessDisplay } from "@gtkx/vitest/headless";

type HeadlessDevDisplay = {
    stop: () => void;
    mcpSocketPath: string;
};

const SHELL_VARIABLES = ["GDK_DEBUG", "GDK_DISABLE", "GSK_DEBUG", "GSK_RENDERER", "GTK_DEBUG"];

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

export { startHeadlessDevDisplay };
