import { defineElements } from "@gtkx/react/config";
import { attachedLid, crateLid, openCrateLid } from "./crate.js";
import { bookLeaves, leafOwners } from "./declared-props.js";
import { flowBoxSelection } from "./flow-box-selection.js";
import { emptyMediaFile } from "./media-file.js";
import { plotLabels } from "./plot.js";
import { reelShots, shotTiming } from "./reel.js";
import { shelfChildren } from "./shelf.js";

export default defineElements({
    GtkFlowBox: { behaviors: [flowBoxSelection] },
    GtkMediaFile: { behaviors: [emptyMediaFile] },
    GtkxE2eBook: { behaviors: [bookLeaves] },
    GtkxE2eLeaf: { behaviors: [leafOwners] },
    GtkxE2eCrate: { behaviors: [crateLid] },
    GtkxE2eOpenCrate: { behaviors: [openCrateLid, attachedLid] },
    GtkxE2ePlot: { behaviors: [plotLabels] },
    GtkxE2eReel: { behaviors: [reelShots] },
    GtkxE2eShelf: { behaviors: [shelfChildren] },
    GtkxE2eShot: { behaviors: [shotTiming] },
});
