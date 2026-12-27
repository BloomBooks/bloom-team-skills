// Runs in a Reviewable review page (see SKILL.md). Marks as reviewed, for the developer who is signed in, every file
// that is still open for them, except those in `keep`. With `dryRun` it only counts.
await (async () => {
// The "await" makes the javascript_tool wait for the answer.
    const dryRun = true;
    const keep = new Set([
        // Full paths, as the PR has them:
    ]);

    const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    // A review with many files shows none until somebody asks.
    const showAll = [...document.querySelectorAll("button, .button, a")].find(
        (e) => e.textContent.trim() === "Show all files",
    );
    if (showAll) showAll.click();
    for (let i = 0; i < 20 && !document.querySelector(".file-name"); i++) await pause(500);

    // A row of a folder holds its short name and then its full path: "tests/src/BloomE2E/tests/".
    const folderOf = (text) => {
        for (let i = 1; i < text.length; i++)
            if (text[i - 1] === "/" && text.slice(i).endsWith(text.slice(0, i))) return text.slice(i);
        return "";
    };
    const readRows = () => {
        let folder = "";
        const files = [];
        for (const row of document.querySelectorAll("table.files tbody tr")) {
            const name = row.querySelector(".file-name");
            if (name)
                files.push({
                    path: folder + name.textContent.trim(),
                    isMarked: !!row.querySelector("i.reviewed"),
                    button: row.querySelector(".review.toggle"),
                });
            else {
                const text = row.textContent.trim().split("⊥")[0].trim();
                if (text.endsWith("/")) folder = folderOf(text);
            }
        }
        return files;
    };

    const files = readRows();
    const paths = new Set(files.map((f) => f.path));
    const result = {
        files: files.length,
        alreadyMarked: files.filter((f) => f.isMarked).length,
        toMark: files.filter((f) => !f.isMarked && !keep.has(f.path)).length,
        keepNotInTheReview: [...keep].filter((p) => !paths.has(p)),
        keepAlreadyMarked: files.filter((f) => f.isMarked && keep.has(f.path)).map((f) => f.path),
    };
    window.markViewed = { ...result, clicked: 0, done: dryRun };
    if (dryRun) return JSON.stringify(result);
    if (result.keepNotInTheReview.length) return "Marked nothing: " + JSON.stringify(result);

    // Not awaited, since it can take minutes: about three files a second.
    const markAll = async () => {
        for (const { path, isMarked } of files) {
            if (isMarked || keep.has(path)) continue;
            // The page makes new rows as it goes, so find this one again.
            const now = readRows().find((f) => f.path === path);
            if (now && !now.isMarked) {
                now.button.click();
                window.markViewed.clicked++;
            }
            await pause(30);
        }
        await pause(1500);
        window.markViewed.stillOpen = readRows()
            .filter((f) => !f.isMarked)
            .map((f) => f.path);
    };
    markAll()
        .catch((e) => (window.markViewed.error = String(e)))
        .finally(() => (window.markViewed.done = true));
    return "Started: " + JSON.stringify(result);
})();
