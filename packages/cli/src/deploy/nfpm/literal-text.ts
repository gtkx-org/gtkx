const DOLLAR_VARIABLE = "GTKX_DOLLAR";
const literalTextEnv: Record<string, string> = { [DOLLAR_VARIABLE]: "$" };

const literalText = (text: string): string => text.replaceAll("$", () => `\${${DOLLAR_VARIABLE}}`);

export { literalText, literalTextEnv };
