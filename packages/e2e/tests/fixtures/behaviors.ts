import { defineElements } from "@gtkx/react/config";
import { plotLabels } from "./plot.js";
import { shelfChildren } from "./shelf.js";

export default defineElements({ GtkxE2ePlot: { behaviors: [plotLabels] }, GtkxE2eShelf: { behaviors: [shelfChildren] } });
