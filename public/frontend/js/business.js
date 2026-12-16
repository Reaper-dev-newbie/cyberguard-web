(() => {
  "use strict";

  const menuToggle = document.getElementById("menuToggle");
  const mainNav = document.getElementById("mainNav");

  if (menuToggle && mainNav) {
    menuToggle.addEventListener("click", () => {
      const isOpen = mainNav.classList.toggle("open");
      menuToggle.setAttribute("aria-expanded", String(isOpen));
      menuToggle.setAttribute("aria-label", isOpen ? "Close navigation" : "Open navigation");
      menuToggle.textContent = isOpen ? "×" : "☰";
    });

    mainNav.querySelectorAll("a").forEach(link => {
      link.addEventListener("click", () => {
        mainNav.classList.remove("open");
        menuToggle.setAttribute("aria-expanded", "false");
        menuToggle.setAttribute("aria-label", "Open navigation");
        menuToggle.textContent = "☰";
      });
    });
  }
})();

/* =====================================
   CYBERGUARD NAVIGATION
===================================== */

document.addEventListener("DOMContentLoaded", () => {
  const navigationLinks = document.querySelectorAll(
    '.site-header a[href^="#"]'
  );

  navigationLinks.forEach((link) => {
    link.addEventListener("click", (event) => {
      const targetId = link.getAttribute("href");
      const target = document.querySelector(targetId);

      if (!target) return;

      event.preventDefault();

      target.scrollIntoView({
        behavior: "smooth",
        block: "start"
      });
    });
  });
});

/* =====================================
   CYBERGUARD SESSION-AWARE DASHBOARD LINK
   Signed-in business users see a "Go to dashboard" action
   instead of the Login / Register links.
===================================== */

(() => {
  "use strict";

  const DASHBOARD_ROLES = ["business_owner", "business_admin", "employee"];

  function setDashboardTarget(target) {
    document.querySelectorAll("[data-cg-guest]").forEach((el) => {
      el.hidden = Boolean(target);
    });

    document.querySelectorAll("[data-cg-dashboard]").forEach((el) => {
      if (target) {
        el.setAttribute("href", target);
        el.hidden = false;
      } else {
        el.hidden = true;
      }
    });
  }

  async function resolveDashboardTarget() {
    if (!window.sb) return null;

    const { data, error } = await window.sb.auth.getSession();
    if (error || !data?.session?.user) return null;

    const { data: profile, error: profileError } = await window.sb
      .from("profiles")
      .select("role, is_active, business_id")
      .eq("id", data.session.user.id)
      .maybeSingle();

    if (profileError || !profile || !profile.is_active) return null;

    if (profile.role === "super_admin") return "superadmin.html";

    if (!DASHBOARD_ROLES.includes(profile.role) || !profile.business_id) {
      return null;
    }

    const { data: business, error: businessError } = await window.sb
      .from("businesses")
      .select("status")
      .eq("id", profile.business_id)
      .maybeSingle();

    if (
      businessError ||
      !business ||
      !["approved", "active"].includes(business.status)
    ) {
      return null;
    }

    return "customer-dashboard.html";
  }

  async function syncDashboardAction() {
    try {
      setDashboardTarget(await resolveDashboardTarget());
    } catch (error) {
      console.warn(
        "CyberGuard dashboard link check failed:",
        error?.message || error
      );
      setDashboardTarget(null);
    }
  }

  syncDashboardAction();

  // Re-check when the page is restored from the back/forward cache.
  window.addEventListener("pageshow", (event) => {
    if (event.persisted) syncDashboardAction();
  });
})();
