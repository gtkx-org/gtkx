import * as Gtk from "@gtkx/gi/gtk";
import { defineBehavior } from "@gtkx/react/config";

const emptyMediaFile = defineBehavior<Gtk.MediaFile>({ create: () => Gtk.MediaFile.new() });

export { emptyMediaFile };
