// Shows the database-connected modules inside the customer dashboard design.
document.addEventListener("DOMContentLoaded", () => {
  const tabs = { risk: "Risks", checklist: "Controls", activity: "Activity Monitoring",
    incidents: "Incidents", awareness: "Awareness Center", reports: "Reports" };
  const frames = [];

  async function loadStats() {
    const h = document.querySelectorAll("#page-overview .stat-card h2");
    const p = document.querySelectorAll("#page-overview .stat-card .stat-description");
    const res = await Promise.all([
      window.sb.from("risks").select("level"),
      window.sb.from("incidents").select("status"),
      window.sb.from("security_controls").select("status"),
      window.sb.from("activity_logs").select("id", { count: "exact", head: true })
    ]);
    if (res.some(r => r.error)) return;
    const [risks, incidents, controls, logs] = res;
    const top = ["critical", "high", "moderate", "low"].find(l => risks.data.some(r => r.level === l));
    const done = controls.data.filter(c => c.status === "completed").length;
    const values = [top ? top[0].toUpperCase() + top.slice(1) : "None",
      incidents.data.filter(i => !["resolved", "closed"].includes(i.status)).length,
      done + "/" + controls.data.length, logs.count || 0];
    const notes = [risks.data.length + " risks recorded", "Not yet resolved", "Controls completed", "Activity records"];
    values.forEach((v, i) => { if (h[i]) h[i].textContent = v; if (p[i]) p[i].textContent = notes[i]; });
    const bar = document.querySelector("#page-overview .progress div");
    if (bar) bar.style.width = (controls.data.length ? done / controls.data.length * 100 : 0) + "%";
  }

  function show() {
    const page = document.querySelector(".page.active")?.id.replace("page-", "");
    if (page === "overview") return loadStats();
    if (!tabs[page]) return;
    const box = document.getElementById("page-" + page);
    let frame = box.querySelector("iframe");
    if (!frame) {
      frame = document.createElement("iframe");
      frame.title = tabs[page];
      frame.style.cssText = "width:100%;border:0;min-height:600px";
      box.appendChild(frame);
      frames.push(frame);
    }
    frame.src = "/dashboard?embed=1&tab=" + encodeURIComponent(tabs[page]);
  }

  document.querySelectorAll(".page").forEach(s =>
    new MutationObserver(() => { if (s.classList.contains("active") && !s.dataset.open) { s.dataset.open = "1"; show(); }
      else if (!s.classList.contains("active")) delete s.dataset.open; })
      .observe(s, { attributes: true, attributeFilter: ["class"] }));

  // Fit frames to content, and sign out after 15 idle minutes.
  let last = Date.now();
  const touch = () => { last = Date.now(); };
  const watch = doc => ["click", "keydown", "mousemove", "touchstart"].forEach(e => doc.addEventListener(e, touch));
  watch(document);
  setInterval(async () => {
    frames.forEach(f => {
      const d = f.contentDocument;
      if (!d?.body) return;
      if (!d.cgWatched) { d.cgWatched = true; watch(d); }
      f.style.height = Math.max(600, d.body.scrollHeight + 20) + "px";
    });
    if (Date.now() - last > 15 * 60 * 1000) { await window.sb.auth.signOut(); location.replace("login.html"); }
  }, 1000);

  // Quick action buttons jump to the matching sidebar page.
  document.addEventListener("click", e => {
    const btn = e.target.closest("[data-go]");
    if (!btn) return;
    const link = document.querySelector('.nav-link[data-page="' + btn.dataset.go + '"]');
    if (link) link.click();
  });

  const wait = setInterval(async () => {
    const { data } = await window.sb.auth.getSession();
    if (data.session) { clearInterval(wait); show(); }
  }, 500);
});
