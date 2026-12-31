import type { CSSObject } from "@emotion/serialize";
import { serializeStyles } from "@emotion/serialize";
import { serializeRule, terminateDeclarations } from "./serialize-rule.js";

const serializeDeclarations = (style: object): string =>
    terminateDeclarations(serializeStyles([style as CSSObject]).styles);

const scopedRule = (className: string, declarations: string): string =>
    declarations.length === 0 ? "" : serializeRule(`.${className}{${declarations}}`);

export { scopedRule, serializeDeclarations };
