import { Toc, TocEntry } from "../gst.js";

const owners: WeakMap<TocEntry, Toc | TocEntry> = new WeakMap();
const tocMethods: Pick<Toc, "appendEntry" | "getEntries"> = Toc.prototype;
const entryMethods: Pick<TocEntry, "appendSubEntry" | "getParent" | "getSubEntries"> = TocEntry.prototype;
const { appendEntry, getEntries } = tocMethods;
const { appendSubEntry, getParent, getSubEntries } = entryMethods;

const ownerFor = (entry: TocEntry): Toc | TocEntry => owners.get(entry) ?? entry;

const keepOwner = <T extends TocEntry | null>(entry: T, owner: Toc | TocEntry): T => {
    if (entry !== null) {
        owners.set(entry, owner);
    }

    return entry;
};

/* TODO: An entry does not keep its table of contents or its parent, and returns them after they are freed. Keep what an
 * entry was read from, and what that joins later, as long as the entry. Remove once every GStreamer release that GTKX
 * supports keeps them or clears the pointers to them.
 * https://github.com/gtkx-org/gtkx/issues/4250
 */
tocMethods.appendEntry = function (this: Toc, entry) {
    appendEntry.call(this, entry);
    keepOwner(entry, this);
};

tocMethods.getEntries = function (this: Toc) {
    return getEntries.call(this).map((entry) => keepOwner(entry, this));
};

entryMethods.appendSubEntry = function (this: TocEntry, subentry) {
    appendSubEntry.call(this, subentry);
    keepOwner(subentry, ownerFor(this));
};

entryMethods.getParent = function (this: TocEntry) {
    return keepOwner(getParent.call(this), ownerFor(this));
};

entryMethods.getSubEntries = function (this: TocEntry) {
    return getSubEntries.call(this).map((entry) => keepOwner(entry, ownerFor(this)));
};
