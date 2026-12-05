import { defineElements } from "@gtkx/react/config";
import { plotLabels } from "./plot.js";

export default defineElements({ GtkxE2ePlot: { behaviors: [plotLabels] } });
