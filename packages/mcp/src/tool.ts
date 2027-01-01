import type { McpServer, ToolCallback } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { errorMessage } from "@gtkx/utils";
import { STDIO_DEFAULT_MAX_BUFFER_SIZE } from "@modelcontextprotocol/sdk/shared/stdio.js";
import { z } from "zod";
import { ProtocolError } from "./protocol/errors.js";

type ToolArgs<Shape extends Record<string, z.ZodType>> = { [K in keyof Shape]: z.output<Shape[K]> };
type ToolKind = "readOnly" | "action";

type Tool<Shape extends Record<string, z.ZodType> = Record<string, z.ZodType>> = {
    name: string;
    title: string;
    kind: ToolKind;
    description: string;
    inputSchema: Shape;
    isOpenWorld?: boolean;
    handler: (args: ToolArgs<Shape>) => Promise<CallToolResult>;
};

const READ_CHUNK_BYTES = 64 * 1024;
const MAX_RESULT_BYTES = STDIO_DEFAULT_MAX_BUFFER_SIZE - READ_CHUNK_BYTES;

const textContent = (text: string): CallToolResult => ({ content: [{ type: "text", text }] });

const textError = (text: string): CallToolResult => ({
    content: [{ type: "text", text }],
    isError: true,
});

const imageContent = (data: string, mimeType: string): CallToolResult => ({
    content: [{ type: "image", data, mimeType }],
});

const hasStringHint = (data: unknown): data is { hint: string } =>
    typeof data === "object" && data !== null && "hint" in data && typeof data.hint === "string";

const errorToResult = (error: unknown): CallToolResult => {
    if (error instanceof ProtocolError) {
        return textError(hasStringHint(error.data) ? `${error.message}\n${error.data.hint}` : error.message);
    }

    return textError(errorMessage(error));
};

const withinMessageSize = (result: CallToolResult): CallToolResult => {
    const size = Buffer.byteLength(JSON.stringify(result));

    return size <= MAX_RESULT_BYTES
        ? result
        : textError(
              `The answer takes ${String(size)} bytes, and MCP clients end the connection on a message above ` +
                  `${String(STDIO_DEFAULT_MAX_BUFFER_SIZE)}. Ask for less, with a lower \`maxTextLength\` or fewer ` +
                  "`properties`, or save a screenshot with `path` and set `returnImage` to false.",
          );
};

const runTool = async (
    handler: (args: ToolArgs<Record<string, z.ZodType>>) => Promise<CallToolResult>,
    args: ToolArgs<Record<string, z.ZodType>>,
): Promise<CallToolResult> => {
    try {
        return withinMessageSize(await handler(args));
    } catch (error) {
        return errorToResult(error);
    }
};

const defineTool = <Shape extends Record<string, z.ZodType>>(tool: Tool<Shape>): Tool => tool as Tool;

const registerTool = (server: McpServer, tool: Tool): void => {
    const inputSchema = z.strictObject(tool.inputSchema);

    const callback = ((args: ToolArgs<Record<string, z.ZodType>>) => runTool(tool.handler, args)) as ToolCallback<
        typeof inputSchema
    >;

    server.registerTool(
        tool.name,
        {
            description: tool.description,
            inputSchema,
            annotations: {
                title: tool.title,
                readOnlyHint: tool.kind === "readOnly",
                destructiveHint: tool.kind === "action",
                openWorldHint: tool.isOpenWorld === true,
            },
        },
        callback,
    );
};

export { textContent, textError, imageContent, defineTool, registerTool, type ToolArgs, type Tool };
