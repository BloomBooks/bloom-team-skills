// The Charts tab. board.html loads this file, after Chart.js (vendor/chart.umd.min.js), the first
// time the tab shows. Each chart below is one definition: its card's title and tip, the name of its
// data on the service (GET /charts/<name>, server/charts.mjs), and how it draws that data. start()
// puts every card on the tab with a skeleton and has them all read their data at once, so that each
// draws itself as soon as its own data arrives.
(() => {
  const token = () => window.DASHBOARD_TOKEN;
  const css = name => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  // A "#rrggbb" color from dashboard.css, see-through by `share`. Chart.js reads no color-mix().
  const alpha = (hex, share) => {
    const v = parseInt(hex.replace("#", ""), 16);
    return `rgba(${v >> 16}, ${(v >> 8) & 255}, ${v & 255}, ${share})`;
  };
  const n = x => x.toLocaleString();
  const monthName = (month, opts = { month: "long", year: "numeric" }) => {
    const [y, m] = month.split("-").map(Number);
    return new Date(y, m - 1, 1).toLocaleDateString([], opts);
  };

  // The options that every chart shares: the dashboard's dark colors, a legend under the chart, and
  // a tooltip for the whole column under the pointer.
  function baseOptions() {
    const muted = css("--muted"), line = css("--line");
    Chart.defaults.font.family = css("--font-body");
    Chart.defaults.color = muted;
    return {
      responsive: true, maintainAspectRatio: false, animation: { duration: 300 },
      interaction: { mode: "index", intersect: false },
      plugins: {
        legend: { position: "bottom", labels: { boxWidth: 10, boxHeight: 10, padding: 14 } },
        tooltip: { backgroundColor: "#1c222b", borderColor: line, borderWidth: 1, titleColor: css("--fg"), bodyColor: css("--fg"), footerColor: muted, padding: 10 },
      },
      scales: {
        x: { grid: { display: false }, border: { color: line }, ticks: { autoSkip: false, maxRotation: 0 } },
        y: { beginAtZero: true, grid: { color: line }, border: { display: false }, ticks: { precision: 0 } },
      },
    };
  }

  // ---- the charts ------------------------------------------------------------------------------

  // How many of the PRs that the open-PR chart counts now are at each place their YouTrack card is:
  // a board's Ready For Code Review column shows only some of them, and this line says where the rest are.
  function openNowLine(groups) {
    const count = groups.reduce((a, g) => a + g.count, 0);
    if (!count) return null;
    const part = g => g.state === "Names no card" ? `${n(g.count)} name no card`
      : g.state === "Card not found" ? `${n(g.count)} name a card YouTrack doesn't find` : `${n(g.count)} ${g.state}`;
    return el("p", { class: "open-now" }, `Of the ${n(count)} open now, by where their card is: ${groups.map(part).join(", ")}.`);
  }

  const openPrs = {
    name: "open-prs",
    title: "Open PRs over time",
    tip: "How many PRs that are not drafts were open in BloomBooks' repositories every 6 hours over the last two weeks, from GitHub. GitHub says only whether a PR is a draft now, so a PR that was a draft at first and is ready for review now counts for all the time it was open. A Greenhouse worker's PR is one whose title starts with its bee. Bots' PRs (Dependabot and the like) are hidden until you click them in the legend. The line under the chart counts the PRs open now by the State of the YouTrack card each one names in its title or branch, so you can see why a board's Ready For Code Review column shows fewer.",
    draw({ points, openNow }) {
      const last = points.at(-1), first = points[0];
      const total = p => p.people + p.worker;
      const midnight = at => { const d = new Date(at); return d.getHours() === 0 && d.getMinutes() === 0; };
      const series = [
        ["By people", "people", css("--accent"), false],
        ["By Greenhouse workers", "worker", css("--agent"), false],
        ["By bots", "bot", css("--muted"), true],
      ];
      const options = baseOptions();
      options.scales.y.stacked = true;
      // Each day is named at its midnight.
      options.scales.x.ticks.callback = (_, i) => midnight(points[i].at) ? new Date(points[i].at).toLocaleDateString([], { month: "short", day: "numeric" }) : "";
      options.plugins.tooltip.callbacks = {
        title: items => new Date(points[items[0].dataIndex].at).toLocaleString([], { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }),
        footer: items => `${n(items.reduce((s, i) => s + i.parsed.y, 0))} open in all shown`,
      };
      return {
        more: openNowLine(openNow || []),
        sub: `${n(total(last))} open now (${n(last.people)} by people, ${n(last.worker)} by Greenhouse workers), against ${n(total(first))} two weeks ago. Bots have ${n(last.bot)} more open.`,
        config: {
          type: "line",
          data: {
            labels: points.map(p => p.at),
            datasets: series.map(([label, key, color, hidden], k) => ({
              label, data: points.map(p => p[key]), hidden,
              borderColor: color, backgroundColor: alpha(color, 0.35), fill: k === 0 ? "origin" : "-1",
              stepped: "after", pointRadius: 0, pointHoverRadius: 3, borderWidth: 1.5,
            })),
          },
          options,
        },
      };
    },
  };

  const mergedPrs = {
    name: "merged-prs",
    title: "PRs merged",
    tip: "How many PRs were merged in BloomBooks' repositories in each month of the last five years, bots' PRs included, from GitHub's search. The current month is lighter because it is not over.",
    draw({ months }) {
      const sum = list => list.reduce((a, m) => a + m.merged, 0);
      const color = css("--done");
      const options = baseOptions();
      options.plugins.legend.display = false;
      options.scales.x.ticks.callback = (_, i) => months[i].month.endsWith("-01") ? months[i].month.slice(0, 4) : "";
      options.plugins.tooltip.callbacks = { title: items => monthName(months[items[0].dataIndex].month) + (items[0].dataIndex === months.length - 1 ? " (so far)" : "") };
      return {
        sub: `${n(sum(months.slice(-13, -1)))} merged in the last 12 full months, against ${n(sum(months.slice(-25, -13)))} in the 12 before. ${n(months.at(-1).merged)} so far in ${monthName(months.at(-1).month, { month: "long" })}.`,
        config: {
          data: {
            labels: months.map(m => m.month),
            datasets: [
              { type: "bar", label: "Merged that month", data: months.map(m => m.merged), backgroundColor: months.map((_, i) => i === months.length - 1 ? alpha(color, 0.35) : alpha(color, 0.8)), borderRadius: 2, categoryPercentage: 0.9, barPercentage: 0.9, order: 1 },
            ],
          },
          options,
        },
      };
    },
  };

  const reportsByVersion = {
    name: "reports-by-version",
    title: "Reports by users per version",
    tip: "Reports that Bloom's problem report dialog sent to YouTrack's BL project (reporter auto_report_creator) from people outside the team, counted by the Bloom version that sent each one and split by whether it was a release or a beta, from the version line in the report (an internal release or beta counts as one). The team's own reports are left out: those whose Reporter Email is one of the team's addresses in server/charts.mjs, or an address that has ever sent a report from a build made from source. So are reports from alphas and from BloomFAL, the harvester's reports (which the same reporter files in BH), and reports that name no version, such as Team Collection sync problems and Freeze Doctor reports. Bloom 3 names no channel, so the chart starts at 4.0. A version's count grows for as long as people use it, so the newest is lighter: it has had the least time.",
    draw({ versions }) {
      const last = versions.length - 1;
      const total = v => v.release + v.beta;
      const most = versions.reduce((a, v) => (total(v) > total(a) ? v : a), versions[0]);
      const options = baseOptions();
      options.scales.x.stacked = true;
      options.scales.y.stacked = true;
      options.plugins.tooltip.callbacks = {
        title: items => `Bloom ${versions[items[0].dataIndex].version}${items[0].dataIndex === last ? " (so far)" : ""}`,
        footer: items => `${n(items.reduce((s, i) => s + i.parsed.y, 0))} reports`,
      };
      const bars = (label, key, color) => ({
        label, data: versions.map(v => v[key]), borderRadius: 2, categoryPercentage: 0.85, barPercentage: 0.9,
        backgroundColor: versions.map((_, i) => alpha(color, i === last ? 0.35 : 0.85)),
      });
      return {
        sub: `The most came from Bloom ${most.version}: ${n(most.release)} from its release and ${n(most.beta)} from its betas. Bloom ${versions[last].version} has ${n(versions[last].release)} from its release and ${n(versions[last].beta)} from its betas so far.`,
        config: {
          type: "bar",
          data: { labels: versions.map(v => v.version), datasets: [bars("Release", "release", css("--you")), bars("Beta", "beta", css("--accent"))] },
          options,
        },
      };
    },
  };

  const CHARTS = [openPrs, mergedPrs, reportsByVersion];

  // ---- a chart's card --------------------------------------------------------------------------

  const INFO_ICON = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><path d="M12 16v-4M12 8h.01"/></svg>';
  // The bars of the skeleton, as shares of the box's height.
  const SKELETON = [0.35, 0.5, 0.42, 0.62, 0.55, 0.7, 0.48, 0.66, 0.8, 0.58, 0.74, 0.9, 0.68, 0.82];

  /** Puts a card for chart `def` in `container` and returns its read(), which shows the skeleton,
   * reads the chart's data and draws it, or says why it could not. */
  function mount(container, def) {
    const info = el("span", { class: "info", tabindex: "0", role: "button", "aria-label": "About this chart" });
    info.innerHTML = INFO_ICON;
    info.append(el("span", { class: "tip", role: "tooltip" }, def.tip));
    const sub = el("p", { class: "chart-sub" });
    const box = el("div", { class: "chart-box" });
    // Under the chart, whatever else a chart's draw() returns as `more`, such as a list.
    const more = el("div", { class: "chart-more" });
    container.append(el("section", { class: "group chart", "data-chart": def.name }, el("h2", {}, def.title, info), sub, box, more));
    let chart = null;
    return async function read() {
      chart?.destroy();
      chart = null;
      more.replaceChildren();
      sub.replaceChildren(el("span", { class: "skeleton-text" }));
      box.setAttribute("aria-busy", "true");
      box.replaceChildren(el("div", { class: "chart-skeleton", "aria-label": "Reading the data for this chart" },
        ...SKELETON.map(h => el("i", { style: `height:${h * 100}%` }))));
      try {
        const r = await fetch("/charts/" + def.name, { headers: { "x-dashboard-token": token() } });
        const data = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(data.error || `the dashboard service answered ${r.status}`);
        const { sub: text, config, more: below } = def.draw(data);
        const canvas = el("canvas", { role: "img", "aria-label": `${def.title}. ${text}` });
        sub.textContent = text;
        box.replaceChildren(canvas);
        chart = new Chart(canvas, config);
        if (below) more.replaceChildren(below);
      } catch (e) {
        sub.replaceChildren();
        const again = el("button", { type: "button", class: "refresh" }, "Try again");
        again.addEventListener("click", read);
        box.replaceChildren(el("p", { class: "unreadable", role: "status" }, `Couldn't read this chart: ${e.message === "Failed to fetch" ? "the dashboard service isn't answering" : e.message}. `, again));
      } finally {
        box.removeAttribute("aria-busy");
      }
    };
  }

  window.dashboardCharts = {
    charts: CHARTS,
    start(container) {
      const again = el("button", { type: "button", class: "refresh", title: "Read every chart's data from GitHub and YouTrack again" }, "Refresh Charts");
      container.replaceChildren(el("div", { class: "charts-head" }, again));
      const reads = CHARTS.map(def => mount(container, def));
      const readAll = async () => {
        again.disabled = true;
        await Promise.all(reads.map(read => read()));
        again.disabled = false;
      };
      again.addEventListener("click", readAll);
      readAll();
    },
  };
})();
