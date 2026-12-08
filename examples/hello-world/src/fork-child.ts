import { pathGetBasename } from "@gtkx/gi/glib";

process.send?.(pathGetBasename("/photos/beach.png"));
