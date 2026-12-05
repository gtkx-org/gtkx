const HASHBANG = /^#!.*\n?/;

const importStatement = (specifier: string): string => `import ${JSON.stringify(specifier)}; `;

const prependStatement = (code: string, statement: string): string => {
    const hashbang = HASHBANG.exec(code)?.[0] ?? "";

    return hashbang + statement + code.slice(hashbang.length);
};

export { importStatement, prependStatement };
