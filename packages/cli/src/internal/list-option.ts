import { parseArgs } from "node:util";

/**
 * Collects the comma-separated values of every occurrence of an option, of which citty keeps only the last.
 */
const getListOption = (rawArgs: string[], name: string): string[] | undefined => {
    const { tokens } = parseArgs({
        args: rawArgs,
        options: { [name]: { type: "string" } },
        allowPositionals: true,
        tokens: true,
        strict: false,
    });
    const passed = tokens.flatMap((token) =>
        token.kind === "option" && token.name === name ? [token.value ?? ""] : [],
    );

    return passed.length === 0
        ? undefined
        : passed
              .flatMap((value) => value.split(","))
              .map((value) => value.trim())
              .filter(Boolean);
};

export { getListOption };
