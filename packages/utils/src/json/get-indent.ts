const getIndent = (text: string, fallback: string): string =>
    /^(?<indent>[ \t]+)"/m.exec(text)?.groups?.indent ?? fallback;

const indentOf: typeof getIndent = getIndent;

export { getIndent, indentOf };
