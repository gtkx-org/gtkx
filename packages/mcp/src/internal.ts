export {
    invalidRequestError,
    isConnectionClosedError,
    methodNotFoundError,
    propertyNotFoundError,
    widgetNotFoundError,
} from "./protocol/errors.js";
export {
    DEFAULT_SUBTREE_DEPTH,
    DEFAULT_TEXT_LENGTH,
    MAX_SUBTREE_WIDGETS,
    type ParamsSchema,
    RECONNECT_DELAY_MS,
    type SerializedProperty,
    type SerializedObject,
    type SerializedWidget,
    type ServerInitiatedMethod,
    type ServerRequestParams,
    ServerRequestParamsSchemas,
} from "./protocol/schemas.js";
export { resolveMcpSocketPath } from "./socket-path.js";
export { ProtocolConnection } from "./transport.js";
export type { JSONRPCRequest, Result } from "@modelcontextprotocol/sdk/types.js";
