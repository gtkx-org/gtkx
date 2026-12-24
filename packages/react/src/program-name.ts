import { setPrgname } from "@gtkx/gi/glib";
import { getProgramName } from "@gtkx/utils";
import { translationDomain } from "virtual:gtkx-config";

setPrgname(getProgramName(translationDomain));
