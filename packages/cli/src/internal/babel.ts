import { parseSync } from "@babel/core";

const { stackTraceLimit } = Error;

parseSync("", { babelrc: false, configFile: false });
Error.stackTraceLimit = stackTraceLimit;

export { type NodePath, parseSync, transformAsync, traverse, types } from "@babel/core";
