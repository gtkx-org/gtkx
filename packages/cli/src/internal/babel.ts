import { parseSync } from "@babel/core";

// Babel raises Error.stackTraceLimit for the whole process on its first call, which makes every stack that the
// application or React DevTools reads slower. This call comes before any other and puts the limit back.
const { stackTraceLimit } = Error;
parseSync("", { babelrc: false, configFile: false });
Error.stackTraceLimit = stackTraceLimit;

export { type NodePath, parseSync, transformAsync, traverse, types } from "@babel/core";
