
/* =====================================================
   CYBERGUARD CUSTOMER DASHBOARD
   Authentication, Business Profile, Notifications,
   Navigation, Mobile Sidebar, and Logout
===================================================== */

document.addEventListener("DOMContentLoaded", async () => {
    "use strict";

    // =================================================
    // ELEMENTS
    // =================================================

    const $ = selector => document.querySelector(selector);

    const sidebar = $("#sidebar");
    const mobileMenu = $("#mobileMenu");

    const welcomeName = $("#welcomeName");
    const sidebarUser = $("#sidebarUser");
    const businessName = $("#businessName");
    const sidebarBusiness = $("#sidebarBusiness");
    const profileBusiness = $("#profileBusiness");
    const profileBusinessMeta = $("#profileBusinessMeta");
    const profileBusinessType = $("#profileBusinessType");
    const profileEmail = $("#profileEmail");
    const profileContact = $("#profileContact");
    const profileAddress = $("#profileAddress");
    const profileAccess = $("#profileAccess");
    const profileStatus = $("#profileStatus");
    const profileStatusText = $("#profileStatusText");
    const accountStatus = $("#accountStatus");
    const accountStatusText = $("#accountStatusText");
    const topAvatar = $("#topAvatar");
    const userAvatar = $("#userAvatar");

    const pageTitle = $("#pageTitle");
    const currentDate = $("#currentDate");

    const modal = $("#modalBackdrop");
    const modalTitle = $("#modalTitle");
    const modalMessage = $("#modalMessage");

    const toast = $("#toast");
    const logoutBtn = $("#logoutBtn");
    const notificationBtn = $("#notificationBtn");

    const notificationList = $("#notificationList");
    const notificationSummary = $("#notificationSummary");
    const sidebarNotificationCount = $("#sidebarNotificationCount");

    const refreshNotificationsBtn = $("#refreshNotifications");
    const markAllNotificationsBtn = $("#markAllNotificationsRead");

    // =================================================
    // STATE
    // =================================================

    let currentUser = null;
    let currentProfile = null;
    let currentBusiness = null;

    let toastTimer = null;
    let notificationLoading = false;

    // =================================================
    // DISPLAY HELPERS
    // =================================================

    const BUSINESS_STATUS_LABELS = {
        approved: "Account Active",
        active: "Account Active",
        pending: "Pending Approval",
        rejected: "Registration Rejected",
        suspended: "Account Suspended"
    };

    const BUSINESS_STATUSES = [
        "approved",
        "active",
        "pending",
        "rejected",
        "suspended"
    ];

    function formatRole(role) {
        return String(role || "")
            .replaceAll("_", " ")
            .replace(/\b\w/g, letter => letter.toUpperCase());
    }

    function formatStatus(status) {
        const value = String(status || "unknown").toLowerCase();
        return BUSINESS_STATUS_LABELS[value] ||
            "Status: " + value.replaceAll("_", " ");
    }

    function applyStatusBadge(badge, label, status) {
        if (!badge) return;

        const value = String(status || "unknown").toLowerCase();
        const known = BUSINESS_STATUSES.includes(value);

        badge.classList.remove(...BUSINESS_STATUSES, "unknown");
        badge.classList.add(known ? value : "unknown");
        badge.dataset.status = value;
        badge.title = "Business status: " + value;

        if (label) {
            label.textContent = formatStatus(value);
        }
    }

    function getInitials(name) {
        const parts = String(name || "").trim().split(/\s+/).filter(Boolean);

        if (!parts.length) return "BO";

        const first = parts[0][0] || "";
        const last = parts.length > 1 ? parts[parts.length - 1][0] : "";

        return (first + last).toUpperCase().slice(0, 2) || "BO";
    }

    // =================================================
    // TOAST
    // =================================================

    function showToast(message) {
        if (!toast) {
            console.log(message);
            return;
        }

        toast.textContent = message;
        toast.classList.add("show");

        clearTimeout(toastTimer);

        toastTimer = setTimeout(() => {
            toast.classList.remove("show");
        }, 3000);
    }

    // =================================================
    // MODAL
    // =================================================

    function showModal(title, message) {
        if (!modal || !modalTitle || !modalMessage) {
            alert(`${title}\n\n${message}`);
            return;
        }

        modalTitle.textContent = title;
        modalMessage.textContent = message;

        modal.classList.add("show");
    }

    function closeModal() {
        modal?.classList.remove("show");
    }

    $("#modalClose")?.addEventListener("click", closeModal);
    $("#modalOk")?.addEventListener("click", closeModal);

    modal?.addEventListener("click", event => {
        if (event.target === modal) {
            closeModal();
        }
    });

    document.addEventListener("keydown", event => {
        if (event.key === "Escape") {
            closeModal();
        }
    });

    // =================================================
    // DATE
    // =================================================

    if (currentDate) {
        currentDate.textContent = new Intl.DateTimeFormat("en-PH", {
            weekday: "short",
            year: "numeric",
            month: "short",
            day: "numeric"
        }).format(new Date());
    }

    // =================================================
    // SUPABASE CONNECTION
    // =================================================

    if (
        !window.sb ||
        !window.sb.auth ||
        typeof window.sb.from !== "function"
    ) {
        showModal(
            "Supabase Connection Error",
            "Hindi makita ang Supabase client. Tingnan ang js/supabase-config.js at siguraduhing tama ang script order sa HTML."
        );

        return;
    }

    // =================================================
    // AUTHENTICATION AND CUSTOMER PROFILE
    // =================================================

    async function loadCustomerProfile() {
        try {
            const {
                data: authData,
                error: authError
            } = await window.sb.auth.getUser();

            if (authError) {
                throw authError;
            }

            if (!authData?.user) {
                window.location.replace("login.html");
                return false;
            }

            currentUser = authData.user;

            // Load the logged-in customer's profile.
            const {
                data: profile,
                error: profileError
            } = await window.sb
                .from("profiles")
                .select("id, full_name, role, business_id, is_active")
                .eq("id", currentUser.id)
                .maybeSingle();

            if (profileError) {
                throw profileError;
            }

            if (!profile) {
                throw new Error(
                    "Walang customer profile para sa naka-login na account."
                );
            }

            currentProfile = profile;

            // Check account status.
            if (profile.is_active !== true) {
                await window.sb.auth.signOut({
                    scope: "local"
                });

                window.location.replace("login.html");
                return false;
            }

            // Check business association.
            if (!profile.business_id) {
                throw new Error(
                    "Walang business_id ang customer profile. Kailangang i-link ang customer account sa registered business."
                );
            }

            // Load the registered business.
            const {
                data: business,
                error: businessError
            } = await window.sb
                .from("businesses")
                .select(`
                    id,
                    name,
                    business_type,
                    address,
                    email,
                    contact_number,
                    status
                `)
                .eq("id", profile.business_id)
                .maybeSingle();

            if (businessError) {
                throw businessError;
            }

            if (!business) {
                throw new Error(
                    "Hindi makita ang registered business. Suriin ang business_id at SELECT RLS policy ng businesses table."
                );
            }

            currentBusiness = business;

            // Display customer name.
            const ownerName = profile.full_name || "Business Owner";

            // Display actual registered business name.
            const registeredName = business.name || "Business Name Not Set";

            if (welcomeName) {
                welcomeName.textContent = ownerName;
            }

            if (sidebarUser) {
                sidebarUser.textContent = ownerName;
            }

            if (businessName) {
                businessName.textContent = registeredName;
            }

            if (sidebarBusiness) {
                sidebarBusiness.textContent = registeredName;
            }

            if (profileBusiness) {
                profileBusiness.textContent = registeredName;
            }

            const avatarInitials = getInitials(ownerName);

            if (topAvatar) {
                topAvatar.textContent = avatarInitials;
            }

            if (userAvatar) {
                userAvatar.textContent = avatarInitials;
            }

            // Business account status (overview banner + profile panel).
            const businessStatus = String(
                business.status || "unknown"
            ).toLowerCase();

            applyStatusBadge(
                accountStatus,
                accountStatusText,
                businessStatus
            );

            applyStatusBadge(
                profileStatus,
                profileStatusText,
                businessStatus
            );

            // Registered business details on the profile page.
            const roleLabel = formatRole(profile.role) || "Business Owner";

            if (profileBusinessMeta) {
                profileBusinessMeta.textContent =
                    business.business_type
                        ? `${roleLabel} · ${business.business_type}`
                        : "Customer / Business Owner Account";
            }

            if (profileBusinessType) {
                profileBusinessType.textContent =
                    business.business_type || "—";
            }

            if (profileEmail) {
                profileEmail.textContent = business.email || "—";
            }

            if (profileContact) {
                profileContact.textContent =
                    business.contact_number || "—";
            }

            if (profileAddress) {
                profileAddress.textContent = business.address || "—";
            }

            if (profileAccess) {
                profileAccess.textContent =
                    profile.role === "employee"
                        ? "Assigned Business"
                        : "Own Business Only";
            }

            // Display customer role in the profile panel.
            const roleElement = $("#profileRole");

            if (roleElement) {
                roleElement.textContent = roleLabel;
            }

            // Share the loaded customer data with the other dashboard scripts
            // (for example customer-security.js).
            window.CG_CUSTOMER = {
                user: currentUser,
                profile: currentProfile,
                business: currentBusiness
            };

            document.dispatchEvent(
                new CustomEvent("cg:customer-ready", {
                    detail: window.CG_CUSTOMER
                })
            );

            console.log("Customer profile loaded:", currentProfile);
            console.log("Registered business loaded:", currentBusiness);

            return true;

        } catch (error) {
            console.error("Customer profile error:", error);

            showModal(
                "Unable to Load Business Profile",
                error.message ||
                "Hindi ma-load ang customer at business information."
            );

            return false;
        }
    }

    // =================================================
    // NAVIGATION
    // =================================================

    const pageNames = {
        reports: "Reports",
        overview: "Dashboard",
        risk: "Risk Assessment",
        checklist: "Control Checklist",
        activity: "Activity Monitoring",
        incidents: "Incident Management",
        awareness: "Awareness Center",
        notifications: "Notifications",
        messages: "Messages",
        profile: "Business Profile"
    };

    const pages = document.querySelectorAll(".page");

    const navigationLinks = document.querySelectorAll("[data-page]");

    function openPage(page) {
        if (!Object.prototype.hasOwnProperty.call(pageNames, page)) {
            page = "overview";
        }

        pages.forEach(section => {
            section.classList.remove("active");
        });

        const selectedPage = document.getElementById(
            "page-" + page
        );

        if (selectedPage) {
            selectedPage.classList.add("active");
        } else {
            page = "overview";

            document.getElementById("page-overview")
                ?.classList.add("active");
        }

        navigationLinks.forEach(link => {
            link.classList.toggle(
                "active",
                link.dataset.page === page
            );
        });

        if (pageTitle) {
            pageTitle.textContent = pageNames[page];
        }

        sidebar?.classList.remove("open");

        history.replaceState(null, "", "#" + page);

        if (page === "notifications" && currentUser) {
            loadNotifications();
        }

        window.scrollTo({
            top: 0,
            behavior: "smooth"
        });
    }

    navigationLinks.forEach(link => {
        link.addEventListener("click", event => {
            event.preventDefault();

            openPage(link.dataset.page);
        });
    });

    document.querySelectorAll("[data-go]").forEach(button => {
        button.addEventListener("click", () => {
            openPage(button.dataset.go);
        });
    });

    // =================================================
    // MOBILE SIDEBAR
    // =================================================

    mobileMenu?.addEventListener("click", () => {
        sidebar?.classList.toggle("open");
    });

    document.addEventListener("click", event => {
        if (
            window.innerWidth <= 900 &&
            sidebar &&
            mobileMenu &&
            sidebar.classList.contains("open") &&
            !sidebar.contains(event.target) &&
            !mobileMenu.contains(event.target)
        ) {
            sidebar.classList.remove("open");
        }
    });

    // =================================================
    // NOTIFICATIONS
    // Table:
    // id, business_id, user_id, title, body,
    // is_read, created_at
    // =================================================

    function updateNotificationCount(count) {
        const unreadCount = Number(count) || 0;

        if (sidebarNotificationCount) {
            sidebarNotificationCount.textContent = unreadCount;

            sidebarNotificationCount.hidden =
                unreadCount === 0;
        }

        const topIndicator = notificationBtn?.querySelector("i");

        if (topIndicator) {
            topIndicator.style.display =
                unreadCount > 0 ? "block" : "none";
        }

        notificationBtn?.setAttribute(
            "aria-label",
            `Notifications: ${unreadCount} unread`
        );
    }

    // =================================================
    // DATE FORMAT
    // =================================================

    function formatDate(value) {
        if (!value) {
            return "";
        }

        const date = new Date(value);

        if (Number.isNaN(date.getTime())) {
            return "";
        }

        return date.toLocaleString("en-PH", {
            dateStyle: "medium",
            timeStyle: "short"
        });
    }

    // =================================================
    // RENDER NOTIFICATIONS
    // =================================================

    function renderNotifications(items) {
        if (!notificationList) {
            return;
        }

        if (!items || items.length === 0) {
            notificationList.innerHTML = `
                <div class="notification-empty">
                    <div class="notification-empty-icon">♧</div>
                    <h3>No notifications yet</h3>
                    <p>
                        Wala ka pang natatanggap na message
                        mula sa CyberGuard Super Admin.
                    </p>
                </div>
            `;

            if (notificationSummary) {
                notificationSummary.textContent =
                    "No notifications available.";
            }

            return;
        }

        const unreadCount = items.filter(
            item => !item.is_read
        ).length;

        if (notificationSummary) {
            notificationSummary.textContent =
                `${items.length} notifications · ${unreadCount} unread`;
        }

        notificationList.replaceChildren();

        items.forEach(item => {
            const card = document.createElement("article");

            card.className = "notification-card";

            if (!item.is_read) {
                card.classList.add("unread");
            }

            const content = document.createElement("div");

            content.className = "notification-card-content";

            const heading = document.createElement("h3");

            heading.textContent =
                item.title || "CyberGuard Notification";

            const body = document.createElement("p");

            body.textContent =
                item.body || "No additional details.";

            const date = document.createElement("small");

            date.textContent = formatDate(item.created_at);

            const status = document.createElement("span");

            status.className = item.is_read
                ? "notification-status read"
                : "notification-status unread-status";

            status.textContent = item.is_read
                ? "Read"
                : "New";

            content.append(
                heading,
                body,
                date
            );

            card.append(
                content,
                status
            );

            // Mark individual notification as read.
            if (!item.is_read) {
                const readButton = document.createElement("button");

                readButton.type = "button";

                readButton.className =
                    "notification-read-button";

                readButton.textContent = "Mark as read";

                readButton.addEventListener("click", () => {
                    markAsRead(item.id);
                });

                card.append(readButton);
            }

            notificationList.append(card);
        });
    }

    // =================================================
    // LOAD NOTIFICATIONS
    // =================================================

    async function loadNotifications() {
        if (!currentUser || notificationLoading) {
            return;
        }

        notificationLoading = true;

        if (notificationList) {
            notificationList.innerHTML = `
                <div class="notification-empty">
                    Loading notifications...
                </div>
            `;
        }

        try {
            const {
                data,
                error
            } = await window.sb
                .from("notifications")
                .select(`
                    id,
                    title,
                    body,
                    is_read,
                    created_at
                `)
                .eq("user_id", currentUser.id)
                .order("created_at", {
                    ascending: false
                })
                .limit(50);

            if (error) {
                throw error;
            }

            const items = data || [];

            const unreadCount = items.filter(
                item => !item.is_read
            ).length;

            updateNotificationCount(unreadCount);

            renderNotifications(items);

            console.log("Notifications loaded:", items);

        } catch (error) {
            console.error("Notification loading error:", error);

            if (notificationList) {
                notificationList.replaceChildren();

                const errorContainer =
                    document.createElement("div");

                errorContainer.className = "notification-error";

                const heading = document.createElement("h3");

                heading.textContent =
                    "Unable to load notifications";

                const message = document.createElement("p");

                message.textContent = error.message ||
                    "May error sa pag-load ng notifications.";

                const help = document.createElement("p");

                help.textContent =
                    "Check the notifications table and its SELECT RLS policy.";

                errorContainer.append(
                    heading,
                    message,
                    help
                );

                notificationList.append(errorContainer);
            }

            if (notificationSummary) {
                notificationSummary.textContent =
                    "Could not load notifications.";
            }

        } finally {
            notificationLoading = false;
        }
    }

    // =================================================
    // MARK AS READ
    // =================================================

    async function markAsRead(notificationId) {
        if (!currentUser || !notificationId) {
            return;
        }

        try {
            const {
                error
            } = await window.sb
                .from("notifications")
                .update({
                    is_read: true
                })
                .eq("id", notificationId)
                .eq("user_id", currentUser.id)
                .eq("is_read", false);

            if (error) {
                throw error;
            }

            showToast("Notification marked as read.");

            await loadNotifications();

        } catch (error) {
            console.error("Mark as read error:", error);

            showModal(
                "Update Failed",
                error.message ||
                "Hindi ma-update ang notification."
            );
        }
    }

    // =================================================
    // MARK ALL AS READ
    // =================================================

    async function markAllAsRead() {
        if (!currentUser) {
            return;
        }

        if (markAllNotificationsBtn) {
            markAllNotificationsBtn.disabled = true;
        }

        try {
            const {
                error
            } = await window.sb
                .from("notifications")
                .update({
                    is_read: true
                })
                .eq("user_id", currentUser.id)
                .eq("is_read", false);

            if (error) {
                throw error;
            }

            showToast(
                "All notifications marked as read."
            );

            await loadNotifications();

        } catch (error) {
            console.error("Mark all as read error:", error);

            showModal(
                "Update Failed",
                error.message ||
                "Hindi ma-update ang notifications."
            );

        } finally {
            if (markAllNotificationsBtn) {
                markAllNotificationsBtn.disabled = false;
            }
        }
    }

    // =================================================
    // NOTIFICATION BUTTONS
    // =================================================

    notificationBtn?.addEventListener("click", () => {
        openPage("notifications");
    });

    refreshNotificationsBtn?.addEventListener(
        "click",
        loadNotifications
    );

    markAllNotificationsBtn?.addEventListener(
        "click",
        markAllAsRead
    );

    // =================================================
    // PREVIEW: ADD RISK
    // =================================================

    $("#addRiskBtn")?.addEventListener("click", () => {
        showModal(
            "Add Business Risk",
            "Ang Add Risk feature ay hindi pa nakakabit sa database."
        );
    });

    // =================================================
    // PREVIEW: REPORT INCIDENT
    // =================================================

    $("#reportIncidentBtn")?.addEventListener("click", () => {
        showModal(
            "Report Security Incident",
            "Ang Incident Report feature ay hindi pa nakakabit sa database."
        );
    });

    // =================================================
    // CHECKLIST PREVIEW
    // =================================================

    document
        .querySelectorAll(".check-row input[type='checkbox']")
        .forEach(checkbox => {

            checkbox.addEventListener("change", () => {
                const name = checkbox
                    .closest(".check-row")
                    ?.querySelector("strong")
                    ?.textContent || "Checklist";

                showToast(
                    `${name}: ${
                        checkbox.checked
                            ? "Completed"
                            : "Incomplete"
                    } (Preview only)`
                );
            });

        });

    // =================================================
    // LOGOUT
    // =================================================

    logoutBtn?.addEventListener("click", async () => {
        if (logoutBtn.disabled) {
            return;
        }

        const originalText = logoutBtn.innerHTML;

        logoutBtn.disabled = true;

        logoutBtn.textContent = "Logging out...";

        try {
            const {
                error
            } = await window.sb.auth.signOut({
                scope: "local"
            });

            if (error) {
                throw error;
            }

            window.location.replace("business.html");

        } catch (error) {
            console.error("Logout error:", error);

            showModal(
                "Logout Failed",
                error.message ||
                "Hindi makapag-logout."
            );

            logoutBtn.disabled = false;

            logoutBtn.innerHTML = originalText;
        }
    });

    // =================================================
    // INITIALIZATION
    // =================================================

    const loaded = await loadCustomerProfile();

    if (!loaded) {
        return;
    }

    // Load notifications after successful authentication.
    await loadNotifications();

    // Open requested page after authentication.
    const initialPage = location.hash.replace("#", "");

    openPage(
        Object.prototype.hasOwnProperty.call(
            pageNames,
            initialPage
        )
            ? initialPage
            : "overview"
    );

    console.log(
        "CyberGuard Customer Dashboard initialized successfully."
    );

});
