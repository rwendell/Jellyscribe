/*
 * Jellyscribe client script, injected into Jellyfin's web client (by SidebarScriptStartupFilter, or
 * by the File Transformation plugin). It adds the Jellyscribe entry points (the sidebar on 10.11,
 * the avatar menu on Jellyfin 12) and an in-app page at #/jellyscribe that shows the user dashboard
 * (userPage.html) inside Jellyfin's page container without reloading, the same way Jellyfin
 * Enhanced's Bookmarks works. Anything that stops the page mounting falls back to the dashboard's
 * configuration page, which is what the link opened before. Static content: no user data here.
 */
(function () {
    "use strict";
    if (window.__jellyscribeClient) return;
    window.__jellyscribeClient = true;

    var ROUTE = "#/jellyscribe";
    var PAGE_ID = "jellyscribe-app-page";
    var SLOT_CLASS = "jellyscribe-app-content";
    var DASHBOARD_ID = "letterboxdUserPage";
    var ADMIN_DASHBOARD_ID = "letterboxdSyncConfigPage";
    var state = { visible: false, previous: null, watcher: null, mounting: 0, previousTitle: "", tabs: null };

    // Any server base URL (e.g. /jellyfin) in front of /web/. Only a plain path prefix is accepted,
    // so an odd pathname can never turn a navigation into one to another host.
    function basePath() {
        var path = window.location.pathname;
        var webAt = path.lastIndexOf("/web/");
        var base = webAt > 0 ? path.substring(0, webAt) : "";
        return /^(\/[A-Za-z0-9._~-]+)*$/.test(base) ? base : "";
    }

    function openConfigPage() {
        window.location.assign(window.location.origin + basePath() + "/web/configurationpage?name=letterboxduser");
    }

    // Exactly our route (optionally with a query), never another route that merely starts with it.
    function onRoute() {
        var hash = window.location.hash || "";
        return hash === ROUTE || hash.indexOf(ROUTE + "?") === 0;
    }

    function signedIn() {
        try { return !!(window.ApiClient && window.ApiClient.accessToken()); } catch (e) { return false; }
    }

    function fire(el, name, detail) {
        el.dispatchEvent(new CustomEvent(name, { bubbles: true, detail: detail || {} }));
    }

    function pageElement() {
        var page = document.getElementById(PAGE_ID);
        if (page) return page;
        var host = document.querySelector(".mainAnimatedPages");
        if (!host) return null;
        page = document.createElement("div");
        page.id = PAGE_ID;
        // The classes Jellyfin 10.11 gives its own tab-less pages (e.g. user preferences): they set
        // the top padding under the header and keep the body's libraryDocument styling.
        page.className = "page type-interior libraryPage noSecondaryNavPage mainAnimatedPage hide";
        page.setAttribute("data-title", "Jellyscribe");
        page.setAttribute("data-url", ROUTE);
        page.setAttribute("data-type", "custom");
        page.setAttribute("data-backbutton", "true");
        var content = document.createElement("div");
        content.setAttribute("data-role", "content");
        var slot = document.createElement("div");
        slot.className = "content-primary " + SLOT_CLASS;
        content.appendChild(slot);
        page.appendChild(content);
        host.appendChild(page);
        if (!document.getElementById(PAGE_ID + "-style")) {
            // The dashboard draws its own full-bleed layout: drop Jellyfin's content gutters and
            // bottom padding; the top is sized to the real header in fitUnderHeader().
            var style = document.createElement("style");
            style.id = PAGE_ID + "-style";
            style.textContent = "#" + PAGE_ID + " { padding-bottom: 0 !important; }" +
                " #" + PAGE_ID + " ." + SLOT_CLASS + " { padding: 0 !important; margin: 0 !important; max-width: none !important; }";
            document.head.appendChild(style);
        }
        return page;
    }

    // libraryPage's top padding reserves room for a tab row this page doesn't have, which left a
    // dark band under the header. Pad by the header actually on screen (Jellyfin 10.11's skin
    // header, or Jellyfin 12's toolbar) instead.
    function fitUnderHeader() {
        var page = document.getElementById(PAGE_ID);
        if (!page || !state.visible) return;
        var bottom = 0;
        Array.prototype.forEach.call(document.querySelectorAll(".skinHeader, .MuiAppBar-root"), function (h) {
            var rect = h.getBoundingClientRect();
            if (rect.height > 0 && getComputedStyle(h).display !== "none") bottom = Math.max(bottom, rect.bottom);
        });
        // Only the part of the header that overlaps the page: Jellyfin 12 already places its pages
        // below the toolbar, 10.11 starts them at the top of the window.
        var overlap = Math.max(0, Math.round(bottom - page.getBoundingClientRect().top));
        if (bottom > 0) page.style.setProperty("padding-top", overlap + "px", "important");
    }

    // A dashboard already in the document outside our page (a configuration-page view Jellyfin is
    // caching): the user dashboard, or the admin settings page, which uses the same element ids.
    // Mounting beside either would leave two copies of every id in the document, so open the
    // configuration page instead, the way the link worked before the in-app page.
    function dashboardElsewhere() {
        return [DASHBOARD_ID, ADMIN_DASHBOARD_ID].some(function (id) {
            var existing = document.getElementById(id);
            return !!existing && !existing.closest("#" + PAGE_ID);
        });
    }

    function dashboardUrl() {
        if (window.ApiClient && window.ApiClient.getUrl)
            return window.ApiClient.getUrl("web/ConfigurationPage", { name: "letterboxduser" });
        return basePath() + "/web/ConfigurationPage?name=letterboxduser";
    }

    // Fetch userPage.html as Jellyfin serves it for the configuration page, and mount its dashboard
    // into our page. Scripts inserted as markup never run, so its inline script is re-created.
    function mount(page) {
        var token = ++state.mounting;
        var headers = {};
        try { headers.Authorization = 'MediaBrowser Token="' + window.ApiClient.accessToken() + '"'; } catch (e) { }
        return fetch(dashboardUrl(), { headers: headers, credentials: "same-origin" })
            .then(function (r) {
                if (!r.ok) throw new Error("HTTP " + r.status);
                return r.text();
            })
            .then(function (html) {
                if (token !== state.mounting || !state.visible) return; // left (or re-opened) meanwhile
                var root = new DOMParser().parseFromString(html, "text/html").getElementById(DASHBOARD_ID);
                if (!root) throw new Error("dashboard markup missing");
                var code = [];
                Array.prototype.forEach.call(root.querySelectorAll("script"), function (s) {
                    code.push(s.textContent);
                    s.parentNode.removeChild(s);
                });
                // Our page element is the Jellyfin page; the dashboard is just its content here.
                root.removeAttribute("data-role");
                root.classList.remove("page", "type-interior");
                var slot = page.querySelector("." + SLOT_CLASS);
                slot.innerHTML = "";
                slot.appendChild(document.importNode(root, true));
                code.forEach(function (text) {
                    var s = document.createElement("script");
                    s.textContent = text;
                    slot.appendChild(s);
                });
            });
    }

    function show() {
        if (state.visible) return;
        if (dashboardElsewhere()) { openConfigPage(); return; }
        var page = pageElement();
        if (!page) { openConfigPage(); return; }

        state.visible = true;
        if (!onRoute())
            history.pushState({ page: "jellyscribe" }, "Jellyscribe", window.location.pathname + window.location.search + ROUTE);

        var active = document.querySelector(".mainAnimatedPage:not(.hide):not(#" + PAGE_ID + ")");
        if (active) {
            state.previous = active;
            active.classList.add("hide");
            fire(active, "viewhide", { type: "interior" });
        }
        hideHeaderTabs();
        page.classList.remove("hide");
        fire(page, "viewshow", { type: "custom", isRestored: false, options: {} });
        fire(page, "pageshow");
        fitUnderHeader();
        setTimeout(fitUnderHeader, 400); // after the header settles from hiding the tabs
        // Never remember our own title (or the router's "Page not found") as the one to restore.
        if (document.title !== "Jellyscribe" && document.title !== "Page not found") state.previousTitle = document.title;
        settleTitle();
        startWatcher();

        var attempt = state.mounting + 1; // the token mount() is about to take
        mount(page).catch(function (err) {
            // Left (or re-opened) while the fetch was in flight: that failure is no longer ours to act on.
            if (attempt !== state.mounting || !state.visible) return;
            if (window.console) console.warn("[Jellyscribe] in-app page failed, opening the settings page instead:", err && err.message);
            state.visible = false;
            openConfigPage();
        });
    }

    function hide() {
        if (!state.visible) return;
        state.visible = false;
        state.mounting++;
        stopWatcher();

        var page = document.getElementById(PAGE_ID);
        if (page) {
            page.classList.add("hide");
            var slot = page.querySelector("." + SLOT_CLASS);
            if (slot) slot.innerHTML = ""; // unmount: never leave a hidden copy behind
            try { delete window.WSU; } catch (e) { window.WSU = undefined; } // and drop the data it held
            fire(page, "viewhide", { type: "custom" });
        }
        restoreHeaderTabs();
        var shownByJellyfin = document.querySelector(".mainAnimatedPage:not(.hide):not(#" + PAGE_ID + ")");
        if (state.previous && !shownByJellyfin) {
            state.previous.classList.remove("hide");
            fire(state.previous, "viewshow", { type: "interior", isRestored: true });
        }
        settleTitle();
        state.previous = null;
    }

    // Jellyfin sets the tab title from its own page events, sometimes after ours (its "Page not
    // found" for our route, or Jellyfin 12 keeping the last title), so assert the right one again
    // once the page has settled.
    function settleTitle() {
        var apply = function () {
            if (state.visible) document.title = "Jellyscribe";
            else if (document.title === "Jellyscribe" || document.title === "Page not found") document.title = state.previousTitle || "Jellyfin";
        };
        apply();
        setTimeout(apply, 400);
        setTimeout(apply, 1500);
    }

    // A tab-less page: hide the previous page's header tabs (Home / Favorites) the way Jellyfin does
    // for its own, and put back exactly what was there when ours is left.
    function hideHeaderTabs() {
        var tabs = document.querySelector(".headerTabs");
        state.tabs = {
            el: tabs,
            wasHidden: !tabs || tabs.classList.contains("hide"),
            bodyHadTabs: document.body.classList.contains("withSectionTabs"),
        };
        if (tabs) tabs.classList.add("hide");
        document.body.classList.remove("withSectionTabs");
        document.body.classList.add("libraryDocument");
    }

    function restoreHeaderTabs() {
        var saved = state.tabs;
        state.tabs = null;
        if (!saved) return;
        if (saved.el && !saved.wasHidden) saved.el.classList.remove("hide");
        if (saved.bodyHadTabs) document.body.classList.add("withSectionTabs");
    }

    // Jellyfin's router navigates with pushState, which fires no event, so poll while shown.
    function startWatcher() {
        stopWatcher();
        state.watcher = setInterval(function () { if (!onRoute()) hide(); }, 300);
    }

    function stopWatcher() {
        if (state.watcher) { clearInterval(state.watcher); state.watcher = null; }
    }

    // Show once Jellyfin's page container exists and the user is signed in (a deep link or refresh
    // at #/jellyscribe arrives before either).
    function showWhenReady() {
        var tries = 0;
        (function attempt() {
            if (!onRoute() || state.visible) return;
            if (signedIn() && document.querySelector(".mainAnimatedPages")) { show(); return; }
            if (++tries < 100) setTimeout(attempt, 200);
        })();
    }

    // Capture phase on window, so this runs before Jellyfin's router: our route is handled here and
    // the event stopped (the router would otherwise render its "Page not found" for it); any other
    // route passes through untouched after our page is hidden.
    function interceptNavigation(e) {
        if (onRoute()) {
            e.stopImmediatePropagation();
            showWhenReady();
        } else {
            hide();
        }
    }

    window.addEventListener("resize", fitUnderHeader);
    window.addEventListener("hashchange", interceptNavigation, true);
    window.addEventListener("popstate", interceptNavigation, true);

    // Another page shown while ours is up. Real navigation changes the location first, so if the
    // location is still ours this is the router reacting to our route (its "Page not found", e.g.
    // on a cold load at #/jellyscribe): keep ours and hide that one. Otherwise the user left.
    document.addEventListener("viewshow", function (e) {
        var target = e.target;
        if (!state.visible || !target || target.id === PAGE_ID || !target.classList || !target.classList.contains("mainAnimatedPage"))
            return;
        if (onRoute()) { target.classList.add("hide"); settleTitle(); }
        else hide();
    }, true);

    function openFromEntry(e) {
        e.preventDefault();
        show();
    }

    // Jellyfin 10.11 (and the legacy drawer): before Settings in the sidebar.
    function addSidebarLink() {
        if (document.getElementById("lb-nav-link")) return;
        var settingsLink = document.querySelector(".btnSettings");
        if (!settingsLink) return;
        var link = document.createElement("a");
        link.id = "lb-nav-link";
        link.setAttribute("is", "emby-linkbutton");
        link.className = "navMenuOption lnkMediaFolder";
        link.href = "#";
        link.innerHTML = '<span class="material-icons navMenuOptionIcon movie_filter" aria-hidden="true"></span><span class="navMenuOptionText">Jellyscribe</span>';
        link.addEventListener("click", openFromEntry);
        settingsLink.parentElement.insertBefore(link, settingsLink);
    }

    // Jellyfin 12's layout has no drawer: add an item to the avatar menu, cloned from its Settings
    // item so it carries the menu's own styling.
    function addUserMenuLink() {
        if (document.getElementById("lb-user-menu-link")) return;
        var settingsItem = document.querySelector('#app-user-menu a[href="#/mypreferencesmenu"]');
        if (!settingsItem) return;
        var item = settingsItem.cloneNode(true);
        item.id = "lb-user-menu-link";
        item.href = "#";
        var icon = item.querySelector("svg");
        if (icon) {
            var replacement = document.createElement("span");
            replacement.className = "material-icons";
            replacement.setAttribute("aria-hidden", "true");
            replacement.textContent = "movie_filter";
            icon.parentNode.replaceChild(replacement, icon);
        }
        var text = item.querySelector(".MuiListItemText-primary");
        if (text) text.textContent = "Jellyscribe";
        item.addEventListener("click", function (e) {
            e.stopPropagation();
            var menu = document.getElementById("app-user-menu");
            var backdrop = menu && menu.querySelector(":scope > .MuiBackdrop-root");
            if (backdrop) backdrop.click(); // closes the popover; this is not a real MenuItem
            openFromEntry(e);
        });
        settingsItem.parentNode.insertBefore(item, settingsItem.nextSibling);
    }

    function addEntryPoints() {
        addSidebarLink();
        addUserMenuLink();
    }

    // The avatar menu is a popover rendered into <body> on open; watch only body's direct children.
    if (window.MutationObserver) {
        new MutationObserver(addUserMenuLink).observe(document.body || document.documentElement, { childList: true });
    }
    setInterval(addEntryPoints, 2000);
    if (document.readyState === "complete") {
        setTimeout(addEntryPoints, 500);
    } else {
        window.addEventListener("load", function () { setTimeout(addEntryPoints, 500); });
    }
    /* ===== Post-playback rating prompt =====
       The server's GET RatingPrompt answers with the most recent movie this user played and has
       not rated. Polling replaces a playbackManager hook: Jellyfin's web client does not expose
       that event bus to an injected plain script. The dialog saves the rating into Jellyfin and
       lets the normal rating sync write Letterboxd, so there is no second write path. */
    var PROMPT_ID = "jellyscribe-rating-prompt";
    var PROMPT_DISMISS = "jellyscribeRatingPrompt:";
    var promptState = { dialog: null, item: null, rating: 0, showing: false, checkedAt: 0, dismissed: {} };

    function promptUrl() {
        try {
            return window.ApiClient && window.ApiClient.getUrl
                ? window.ApiClient.getUrl("Jellyfin.Plugin.LetterboxdSync/RatingPrompt")
                : "";
        } catch (e) { return ""; }
    }

    function promptHeaders(extra) {
        var h = extra || {};
        try { h.Authorization = 'MediaBrowser Token="' + window.ApiClient.accessToken() + '"'; } catch (e) { }
        return h;
    }

    function promptDismissed(id) {
        if (promptState.dismissed[id]) return true;
        try { return parseInt(localStorage.getItem(PROMPT_DISMISS + id) || "0", 10) > Date.now(); }
        catch (e) { return false; }
    }

    function promptDismiss(id) {
        promptState.dismissed[id] = true;
        try { localStorage.setItem(PROMPT_DISMISS + id, String(Date.now() + 86400000)); } catch (e) { }
    }

    function buildPrompt() {
        if (promptState.dialog && !promptState.dialog.isConnected) promptState.dialog = null;
        if (promptState.dialog) return promptState.dialog;
        var dialog = document.createElement("dialog");
        dialog.id = PROMPT_ID;
        dialog.setAttribute("aria-labelledby", PROMPT_ID + "-title");
        var stars = "";
        for (var i = 1; i <= 5; i++)
            stars += '<span class="jsp-star" data-val="' + i + '">★<span class="on">★</span></span>';
        dialog.innerHTML =
            '<style>' +
            '#' + PROMPT_ID + '{border:0;padding:0;background:transparent;max-width:none;max-height:none;color:#edeff5;}' +
            '#' + PROMPT_ID + '::backdrop{background:rgba(0,0,0,.65);}' +
            '#' + PROMPT_ID + ' .jsp-card{background:#1c1f27;border:1px solid rgba(255,255,255,.14);border-radius:14px;box-shadow:0 24px 70px -20px rgba(0,0,0,.9);width:min(360px,calc(100vw - 32px));padding:20px;font-family:system-ui,-apple-system,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;box-sizing:border-box;}' +
            '#' + PROMPT_ID + ' .jsp-title{font-size:17px;line-height:1.35;margin:0 0 4px;font-weight:600;}' +
            '#' + PROMPT_ID + ' .jsp-sub{color:#9aa1b5;font-size:12.5px;margin:0 0 14px;}' +
            '#' + PROMPT_ID + ' .jsp-stars{display:flex;gap:6px;font-size:34px;line-height:1;cursor:pointer;user-select:none;outline:none;border-radius:6px;width:max-content;}' +
            '#' + PROMPT_ID + ' .jsp-stars:focus-visible{box-shadow:0 0 0 2px #e8b84b;}' +
            '#' + PROMPT_ID + ' .jsp-star{color:#5d6474;position:relative;display:inline-block;}' +
            '#' + PROMPT_ID + ' .jsp-star .on{position:absolute;left:0;top:0;width:0;overflow:hidden;color:#e8b84b;pointer-events:none;}' +
            '#' + PROMPT_ID + ' .jsp-star.full .on{width:100%;}' +
            '#' + PROMPT_ID + ' .jsp-star.half .on{width:50%;}' +
            '#' + PROMPT_ID + ' .jsp-val{color:#9aa1b5;font-size:12.5px;margin:8px 0 16px;min-height:18px;}' +
            '#' + PROMPT_ID + ' .jsp-actions{display:flex;justify-content:flex-end;gap:8px;}' +
            '#' + PROMPT_ID + ' button{font:inherit;border-radius:8px;border:1px solid rgba(255,255,255,.16);background:#2b3040;color:#edeff5;padding:8px 13px;cursor:pointer;}' +
            '#' + PROMPT_ID + ' button.primary{background:#e8b84b;border-color:#e8b84b;color:#1a1408;font-weight:600;}' +
            '#' + PROMPT_ID + ' button:disabled{opacity:.5;cursor:default;}' +
            '#' + PROMPT_ID + ' .jsp-status{color:#9aa1b5;font-size:12.5px;margin-top:10px;min-height:18px;}' +
            '</style>' +
            '<div class="jsp-card">' +
            '<h2 class="jsp-title" id="' + PROMPT_ID + '-title">How was this film?</h2>' +
            '<p class="jsp-sub"></p>' +
            '<div class="jsp-stars focusable" role="slider" tabindex="0" aria-label="Rating" aria-valuemin="0" aria-valuemax="5" aria-valuenow="0" aria-valuetext="No rating">' + stars + '</div>' +
            '<div class="jsp-val">No rating</div>' +
            '<div class="jsp-actions"><button type="button" class="jsp-skip">Not now</button><button type="button" class="jsp-save primary" disabled>Save rating</button></div>' +
            '<div class="jsp-status" role="status"></div>' +
            '</div>';
        document.body.appendChild(dialog);

        var starsEl = dialog.querySelector(".jsp-stars");
        var save = dialog.querySelector(".jsp-save");
        var skip = dialog.querySelector(".jsp-skip");
        var status = dialog.querySelector(".jsp-status");

        function paint(value) {
            promptState.rating = value || 0;
            var nodes = dialog.querySelectorAll(".jsp-star");
            for (var n = 0; n < nodes.length; n++) {
                var starVal = parseFloat(nodes[n].getAttribute("data-val"));
                nodes[n].classList.toggle("full", !!value && value >= starVal);
                nodes[n].classList.toggle("half", !!value && value === starVal - 0.5);
            }
            starsEl.setAttribute("aria-valuenow", value || 0);
            starsEl.setAttribute("aria-valuetext", value ? value + " out of 5 stars" : "No rating");
            dialog.querySelector(".jsp-val").textContent = value ? value.toFixed(1).replace(".0", "") + " / 5" : "No rating";
            save.disabled = !value;
        }
        dialog._paint = paint;

        starsEl.addEventListener("click", function (e) {
            var star = e.target.closest(".jsp-star");
            if (!star) return;
            var value = parseFloat(star.getAttribute("data-val"));
            if (e.offsetX < star.offsetWidth / 2) value -= 0.5;
            paint(value);
        });
        starsEl.addEventListener("keydown", function (e) {
            var value = promptState.rating;
            // ArrowDown is deliberately not handled: on a TV remote it moves focus to Save.
            var step = { ArrowRight: 0.5, ArrowUp: 0.5, ArrowLeft: -0.5, PageUp: 1, PageDown: -1 }[e.key];
            if (e.key === "Home") value = 0;
            else if (e.key === "End") value = 5;
            else if (step) value = Math.min(5, Math.max(0, value + step));
            else return;
            e.preventDefault();
            e.stopPropagation();
            paint(value);
        });
        skip.addEventListener("click", function () {
            if (promptState.item) promptDismiss(promptState.item.id);
            closePrompt();
        });
        save.addEventListener("click", function () {
            var item = promptState.item, rating = promptState.rating;
            if (!item || !rating) return;
            save.disabled = true;
            skip.disabled = true;
            status.textContent = "Saving…";
            fetch(promptUrl(), {
                method: "POST",
                headers: promptHeaders({ "Content-Type": "application/json" }),
                body: JSON.stringify({ itemId: item.id, rating: rating })
            }).then(function (r) {
                if (!r.ok) throw new Error("HTTP " + r.status);
                return r.json();
            }).then(function () {
                status.textContent = "Saved — syncing to Letterboxd…";
                setTimeout(closePrompt, 1400);
            }).catch(function () {
                save.disabled = false;
                skip.disabled = false;
                status.textContent = "Could not save; try again.";
            });
        });
        dialog.addEventListener("close", function () {
            promptState.showing = false;
            promptState.item = null;
            promptState.rating = 0;
            save.disabled = false;
            skip.disabled = false;
            status.textContent = "";
            paint(0);
        });
        // Escape and backdrop close count as "not now".
        dialog.addEventListener("cancel", function () {
            if (promptState.item) promptDismiss(promptState.item.id);
        });
        promptState.dialog = dialog;
        return dialog;
    }

    function showPrompt(item) {
        var dialog = buildPrompt();
        if (promptState.showing) return;
        promptState.item = item;
        promptState.showing = true;
        promptState.rating = 0;
        dialog.querySelector(".jsp-title").textContent = "How was " + (item.title || "this film") + "?";
        dialog.querySelector(".jsp-sub").textContent = (item.year ? "Rated " + item.year + " · " : "") + "← → to rate · ↓ for buttons";
        dialog.querySelector(".jsp-status").textContent = "";
        dialog.querySelector(".jsp-skip").disabled = false;
        if (dialog._paint) dialog._paint(0);
        if (!dialog.open) {
            if (typeof dialog.showModal === "function") dialog.showModal(); else dialog.setAttribute("open", "");
        }
        try { dialog.querySelector(".jsp-stars").focus(); } catch (e) { }
    }

    function closePrompt() {
        var dialog = promptState.dialog;
        if (!dialog) return;
        if (typeof dialog.close === "function") dialog.close(); else { dialog.removeAttribute("open"); promptState.showing = false; }
    }

    function playbackActive() {
        var video = document.querySelector("video");
        return !!video && !video.paused && !video.ended && video.readyState > 2;
    }

    function checkPrompt() {
        if (promptState.showing || document.hidden || playbackActive()) return;
        if (Date.now() - promptState.checkedAt < 10000) return;
        promptState.checkedAt = Date.now();
        var url = promptUrl();
        if (!url) return;
        try { if (!window.ApiClient || !window.ApiClient.accessToken()) return; } catch (e) { return; }
        fetch(url, { headers: promptHeaders() })
            .then(function (r) { return r.ok ? r.json() : null; })
            .then(function (d) {
                if (!d || !d.enabled || !d.item || !d.item.id || promptDismissed(d.item.id)) return;
                showPrompt(d.item);
            })
            .catch(function () { });
    }

    setInterval(checkPrompt, 30000);
    window.addEventListener("focus", checkPrompt);
    document.addEventListener("visibilitychange", function () { if (!document.hidden) checkPrompt(); });
    if (document.readyState === "complete") setTimeout(checkPrompt, 3000);
    else window.addEventListener("load", function () { setTimeout(checkPrompt, 3000); });

    if (onRoute()) showWhenReady();
})();
