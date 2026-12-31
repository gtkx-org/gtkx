import { readFileSync } from "node:fs";
import { createRequire, type LoadFnOutput, setSourceMapsSupport } from "node:module";
import { extname } from "node:path";

const JSX_EXTENSIONS: ReadonlySet<string> = new Set([".jsx", ".tsx"]);
const require = createRequire(import.meta.url);

const isJsxFile = (path: string): boolean => JSX_EXTENSIONS.has(extname(path));

const loadJsxFile = (path: string): LoadFnOutput => {
    const { transformSync } = require("oxc-transform") as typeof import("oxc-transform");

    const { code, errors, map } = transformSync(path, readFileSync(path, "utf8"), {
        sourceType: "module",
        sourcemap: true,
    });

    if (errors.length > 0) {
        throw new SyntaxError(errors.map(({ codeframe, message }) => codeframe ?? message).join("\n"));
    }

    setSourceMapsSupport(true);
    const sourceMap = Buffer.from(JSON.stringify(map)).toString("base64");

    return {
        format: "module",
        source: `${code}//# sourceMappingURL=data:application/json;base64,${sourceMap}`,
        shortCircuit: true,
    };
};

export { isJsxFile, loadJsxFile };
