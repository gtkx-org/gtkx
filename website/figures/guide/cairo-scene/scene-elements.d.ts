import type { Attributes } from "react";
import type { RectProps } from "./renderer.js";

declare module "react" {
    namespace JSX {
        interface IntrinsicElements {
            "scene-rect": RectProps & Attributes;
        }
    }
}
