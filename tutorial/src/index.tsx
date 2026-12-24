import { createRoot } from "@gtkx/react";
import { StrictMode } from "react";
import { App } from "./app.js";

createRoot().render(
    <StrictMode>
        <App />
    </StrictMode>,
);
