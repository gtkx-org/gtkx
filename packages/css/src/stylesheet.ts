import { createLogger } from "@gtkx/utils";
import { createRuleLoader, type RuleLoader } from "./provider.js";

const log = createLogger("css");

class StyleSheet {
    private readonly priority: number;
    private readonly sections: string[][] = [];
    private readonly ownedSections: Map<string, string[]> = new Map();
    private sharedSection: string[] | null = null;
    private load: RuleLoader | null = null;
    private updateScheduled = false;

    constructor(priority: number) {
        this.priority = priority;
    }

    private scheduleUpdate(): void {
        if (this.updateScheduled) {
            return;
        }

        this.updateScheduled = true;

        queueMicrotask(() => {
            this.updateScheduled = false;
            this.load ??= createRuleLoader(log, "CSS", { priority: this.priority });
            this.load(this.sections.flat());
        });
    }

    private appendSection(): string[] {
        const section: string[] = [];
        this.sections.push(section);

        return section;
    }

    private sectionFor(owner: string | undefined): string[] {
        if (owner === undefined) {
            this.sharedSection ??= this.appendSection();

            return this.sharedSection;
        }

        let section = this.ownedSections.get(owner);

        if (section === undefined) {
            section = this.appendSection();
            this.ownedSections.set(owner, section);
            this.sharedSection = null;
        }

        return section;
    }

    insert(rule: string, owner?: string): void {
        this.sectionFor(owner).push(rule);
        this.scheduleUpdate();
    }

    clear(owner: string): void {
        const section = this.ownedSections.get(owner);

        if (section !== undefined) {
            section.length = 0;
            this.scheduleUpdate();
        }
    }
}

export { StyleSheet };
