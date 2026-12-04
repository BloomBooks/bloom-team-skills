// The team's commits and pull requests name the person (or the Greenhouse's bot) who made them, and
// carry no "Co-Authored-By: Claude" line or Claude Code's line in a pull request's description.
// Claude Code adds those unless its `attribution` setting says otherwise.

export const NO_ATTRIBUTION = { commit: "", pr: "", sessionUrl: false };

/** `settings` (the parsed ~/.claude/settings.json) with Claude's attribution turned off, or null
 * when nothing needs to change: it is already off, or the developer set `attribution` themselves,
 * which is theirs to keep. */
export function withoutClaudeAttribution(settings) {
    if (settings.attribution !== undefined) return null;
    return { ...settings, attribution: { ...NO_ATTRIBUTION } };
}
