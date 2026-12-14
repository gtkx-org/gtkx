import { defineElements } from "@gtkx/react/config";
import { bookLeaves } from "./declared-props.js";
import { flowBoxSelection } from "./flow-box-selection.js";
import { plotLabels } from "./plot.js";
import { reelShots, shotTiming } from "./reel.js";
import { shelfChildren } from "./shelf.js";

export default defineElements({
    GtkFlowBox: { behaviors: [flowBoxSelection] },
    GtkxE2eBook: { behaviors: [bookLeaves] },
    GtkxE2ePlot: { behaviors: [plotLabels] },
    GtkxE2eReel: { behaviors: [reelShots] },
    GtkxE2eShelf: { behaviors: [shelfChildren] },
    GtkxE2eShot: { behaviors: [shotTiming] },
});
