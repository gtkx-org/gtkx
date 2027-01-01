import { callbackFailure } from "./callback-error.js";
import { setHandle } from "./registry.js";

type AsyncOperation = { returnSuccess: () => void; returnError: (error: never) => void };

const completeFromPromise =
    <T extends AsyncOperation>(
        name: string,
        callback: (operation: T) => Promise<void>,
    ): ((operation: T) => Promise<void>) =>
    async (operation) => {
        try {
            await callback(operation);
        } catch (error) {
            const { nativeError, onStored } = callbackFailure(name, error);
            const failure = {};
            setHandle(failure, nativeError);
            operation.returnError(failure as never);
            onStored?.();

            return;
        }

        operation.returnSuccess();
    };

export { completeFromPromise };
