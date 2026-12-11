/**
 * The indentation of the first indented property in a JSON document's text, or `fallback` when no
 * property is indented, so a rewritten document keeps the layout its author or formatter chose.
 */
const getIndent = (text: string, fallback: string): string =>
    /^(?<indent>[ \t]+)"/m.exec(text)?.groups?.indent ?? fallback;

/**
 * @deprecated Since 2.5.0: use {@link getIndent}. It will be removed in 3.0.
 */
const indentOf: typeof getIndent = getIndent;

export { getIndent, indentOf };
