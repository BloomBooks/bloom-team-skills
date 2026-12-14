// What the service adds to the head of each page that it serves, besides the token: when one of the
// page's own scripts fails to load (a syntax error, such as the conflict markers of a merge that is
// under way, or a script file that could not be fetched), the page says so and reloads itself a few
// seconds later, instead of staying black until someone reloads it by hand. An error after the page
// has loaded is the page's own business and reloads nothing.

// Runs in the page, so it uses nothing from outside itself.
export function reloadWhenScriptBreaks(win, delay) {
  let reloading = false;
  win.addEventListener("error", e => {
    const doc = win.document;
    if (doc.readyState === "complete" || reloading) return;
    const broken = e.error?.name === "SyntaxError" ? e.message || "a syntax error" : e.target?.tagName === "SCRIPT" ? "couldn't load " + (e.target.src || "a script") : "";
    if (!broken) return;
    reloading = true;
    const show = () => {
      const note = doc.createElement("div");
      note.textContent = `This page's script did not load (${broken}), so the page will reload in ${Math.round(delay / 1000)} s.`;
      note.style.cssText = "position:fixed;top:0;left:0;right:0;z-index:99999;padding:8px 12px;background:#8a1c1c;color:#fff;font:14px sans-serif";
      doc.body.append(note);
    };
    if (doc.body) show(); else doc.addEventListener("DOMContentLoaded", show);
    win.setTimeout(() => win.location.reload(), delay);
  }, true);
}

// The script element that goes first in the page's head.
export const headScript = (token, assets) =>
  `<script>window.DASHBOARD_TOKEN=${JSON.stringify(token)};window.DASHBOARD_ASSETS=${assets};(${reloadWhenScriptBreaks})(window,5000);</script>`;
