import * as Gio from "@gtkx/gi/gio";
import { readSetting, writeSetting } from "@gtkx/react/settings";
import schema from "../data/com.example.Notes.gschema.xml";

const scheme = readSetting(schema, "color-scheme");

writeSetting(schema, "color-scheme", scheme === "dark" ? "default" : "dark");
Gio.Settings.sync();
