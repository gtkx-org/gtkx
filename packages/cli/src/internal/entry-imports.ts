import type { MagicString, SourceMap } from "magic-string";

type EditedCode = {
    code: string;
    map: SourceMap;
};

const HASHBANG = /^#!.*\n?/;

const importStatement = (specifier: string): string => `import ${JSON.stringify(specifier)}; `;

const prependStatement = (code: MagicString, statement: string): MagicString =>
    code.appendLeft(HASHBANG.exec(code.original)?.[0].length ?? 0, statement);

const editedCode = (code: MagicString): EditedCode => ({
    code: code.toString(),
    map: code.generateMap({ hires: "boundary" }),
});

export { type EditedCode, editedCode, importStatement, prependStatement };
