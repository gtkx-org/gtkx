import { formatChildProcessError, resolveExecutable } from "@gtkx/utils";
import { execFileSync, type ExecFileSyncOptions, spawn } from "node:child_process";
import { once } from "node:events";
import { text } from "node:stream/consumers";
import { stopBeforeExit } from "./exit-on-signal.js";

type ToolInvocation = {
    tool: string;
    args: string[];
    target?: string;
};

type CliToolInvocation = ToolInvocation & {
    options?: ExecFileSyncOptions;
};

type LongCliToolInvocation = ToolInvocation & {
    shouldStream?: boolean;
    options?: { cwd?: string; env?: NodeJS.ProcessEnv };
};

const failureMessage = (tool: string, target: string | undefined, error: unknown): string => {
    const details = formatChildProcessError(error);
    const suffix = details ? `:\n${details}` : "";
    const subject = target === undefined ? "" : ` for ${target}`;

    return `${tool} failed${subject}${suffix}`;
};

const runCliTool = ({ tool, args, target, options }: CliToolInvocation): void => {
    const executable = resolveExecutable(tool);

    try {
        execFileSync(executable, args, options);
    } catch (error) {
        throw new Error(failureMessage(tool, target, error), { cause: error });
    }
};

/**
 * Runs a tool that can take long without blocking the process, so that a signal can stop both. Resolves with what the
 * tool wrote to standard error, and stays pending when a signal stops the tool.
 */
const runLongCliTool = async ({
    tool,
    args,
    target,
    shouldStream,
    options,
}: LongCliToolInvocation): Promise<string> => {
    const child = spawn(resolveExecutable(tool), args, {
        ...options,
        stdio: shouldStream === true ? "inherit" : ["ignore", "pipe", "pipe"],
    });
    const release = stopBeforeExit((signal) => {
        child.removeAllListeners("close");
        child.kill(signal);

        return once(child, "close");
    });

    try {
        const [stdout, stderr] = await Promise.all([
            child.stdout === null ? "" : text(child.stdout),
            child.stderr === null ? "" : text(child.stderr),
            once(child, "close"),
        ]);

        if (child.exitCode !== 0) {
            throw new Error(failureMessage(tool, target, { stdout, stderr }));
        }

        return stderr;
    } finally {
        release();
    }
};

export { type LongCliToolInvocation, runCliTool, runLongCliTool };
