(async function () {
    if (!location.hostname.endsWith("reddit.com")) {
        return;
    }

    const STORAGE_KEYS = {
        settings: "gambleitRedditSettings",
        state: "gambleitRedditState",
    };

    const DEFAULT_SETTINGS = {
        enabled: true,
        minInterval: 3,
        maxInterval: 5,
        requireWinToContinue: false,
        lockoutEnabled: false,
        lockoutDurationMinutes: 60,
    };

    const DEFAULT_STATE = {
        chips: 1200,
        postsConsumed: 0,
        interruptions: 0,
        currentStreak: 0,
        highestStreak: 0,
        attentionDebt: 0,
        houseEdge: 88,
        nextInterruptionCountdown: null,
        siteLockedUntil: null,
        siteLockReason: "",
    };
    const POST_INTERVAL_MAX = 100;
    const LOCKOUT_DURATION_MAX_MINUTES = 1440;
    const LOCK_RECOVERY_CHIPS = DEFAULT_STATE.chips;
    const ROULETTE_SPIN_DURATION = 3200;
    const SCRATCH_CARD_BET = 140;
    const SCRATCH_TILE_COUNT = 9;
    const SCRATCH_MATCH_TARGET = 3;
    const SCRATCH_COVERAGE_THRESHOLD = 0.42;
    const SCRATCH_BRUSH_RADIUS = 18;
    const SCRATCH_SAMPLE_INTERVAL = 3;

    const SLOT_ASSET_EXTENSIONS = ["png", "jpg", "jpeg", "webp"];
    const slotSymbols = [
        buildSlotSymbol("up", "UP"),
        buildSlotSymbol("gold", "GOLD"),
        buildSlotSymbol("mod", "MOD"),
        buildSlotSymbol("silver", "SILVER"),
        buildSlotSymbol("snoo", "SNOO"),
        buildSlotSymbol("down", "DOWN"),
    ];
    const slotSymbolById = new Map(
        slotSymbols.map((symbol) => [symbol.id, symbol]),
    );
    const rouletteSegments = [
        { color: "red", label: "14" },
        { color: "black", label: "9" },
        { color: "red", label: "2" },
        { color: "black", label: "13" },
        { color: "green", label: "0" },
        { color: "red", label: "6" },
        { color: "black", label: "11" },
        { color: "red", label: "4" },
        { color: "black", label: "15" },
        { color: "green", label: "00" },
        { color: "red", label: "8" },
        { color: "black", label: "1" },
        { color: "red", label: "10" },
        { color: "black", label: "3" },
        { color: "red", label: "12" },
    ];
    const cardRanks = [
        "A",
        "2",
        "3",
        "4",
        "5",
        "6",
        "7",
        "8",
        "9",
        "10",
        "J",
        "Q",
        "K",
    ];
    const cardSuits = ["&hearts;", "&diams;", "&clubs;", "&spades;"];
    const selectors = [
        "shreddit-post",
        "article[data-testid='post-container']",
        "faceplate-tracker[noun='post']",
    ];

    let settings = DEFAULT_SETTINGS;
    let state = DEFAULT_STATE;
    let ui = null;
    let saveTimer = null;
    let toastTimer = null;
    let currentUrl = location.href;
    let mutationObserver = null;
    let routeTimer = null;
    let themeObserver = null;
    let themeTimer = null;
    let audioReady = false;
    let audioContext = null;
    let currentGame = null;
    let rouletteChoice = null;
    let currentBlackjack = null;
    let currentScratch = null;
    let overlayOpen = false;
    let currentTheme = "light";
    let lockReleaseTimer = null;
    const observedPosts = new WeakSet();
    const seenPostIds = new Set();

    const postObserver = new IntersectionObserver(handlePostVisibility, {
        root: null,
        threshold: 0.62,
    });

    await bootstrap();

    async function bootstrap() {
        const stored = await storageGet({
            [STORAGE_KEYS.settings]: DEFAULT_SETTINGS,
            [STORAGE_KEYS.state]: DEFAULT_STATE,
        });

        settings = normalizeSettings(stored[STORAGE_KEYS.settings]);
        state = normalizeState(stored[STORAGE_KEYS.state]);
        if (!Number.isFinite(state.nextInterruptionCountdown)) {
            state.nextInterruptionCountdown = randomInterval();
        }

        buildUi();
        applyTheme(detectTheme());
        updateUi();
        bindEvents();
        syncSiteLockState();
        scanPosts();
        installObservers();
        queueStateSave();
    }

    function buildUi() {
        const host = document.createElement("div");
        host.id = "gambleit-extension-root";
        document.documentElement.appendChild(host);

        const shadowRoot = host.attachShadow({ mode: "open" });
        const stylesheet = document.createElement("link");
        stylesheet.rel = "stylesheet";
        stylesheet.href = chrome.runtime.getURL("content.css");

        const shell = document.createElement("div");
        shell.className = "gs-shell";
        shell.innerHTML = `
      <button class="gs-launcher" id="gsLauncher" type="button">
        <span class="gs-launcher-title">
          <span>Gamebleit</span>
          <span class="gs-launcher-dot"></span>
        </span>
        <span class="gs-launcher-meta" id="gsLauncherMeta"></span>
      </button>

      <div class="gs-toast" id="gsToast" aria-live="polite"></div>

      <div class="gs-overlay gs-hidden" id="gsOverlay" aria-hidden="true">
        <section class="gs-modal">
          <div class="gs-modal-head">
            <div>
              <p class="gs-label">Reddit Engagement Checkpoint</p>
              <h2 id="gsOverlayTitle">Gamebleit Has Intervened</h2>
            </div>
            <div class="gs-chipbox">
              <span>Karma Chips</span>
              <strong id="gsOverlayChips">1200</strong>
            </div>
          </div>

          <p class="gs-copy" id="gsOverlayCopy"></p>

          <div class="gs-status-bar">
            <span class="gs-stats-pill" id="gsPostsPill"></span>
            <span class="gs-stats-pill" id="gsStreakPill"></span>
            <span class="gs-stats-pill" id="gsHousePill"></span>
          </div>

          <section class="gs-game-shell" id="gsGameMount"></section>

          <div class="gs-modal-footer">
            <p id="gsOverlayStatus">The thread is locked until you play.</p>
            <button class="gs-primary gs-hidden" id="gsContinueButton" type="button" disabled>Return To Reddit</button>
          </div>
        </section>
      </div>
    `;

        shadowRoot.appendChild(stylesheet);
        shadowRoot.appendChild(shell);

        ui = {
            host,
            shadowRoot,
            launcher: shadowRoot.getElementById("gsLauncher"),
            launcherMeta: shadowRoot.getElementById("gsLauncherMeta"),
            toast: shadowRoot.getElementById("gsToast"),
            overlay: shadowRoot.getElementById("gsOverlay"),
            modal: shadowRoot.querySelector(".gs-modal"),
            overlayTitle: shadowRoot.getElementById("gsOverlayTitle"),
            overlayCopy: shadowRoot.getElementById("gsOverlayCopy"),
            overlayStatus: shadowRoot.getElementById("gsOverlayStatus"),
            overlayChips: shadowRoot.getElementById("gsOverlayChips"),
            postsPill: shadowRoot.getElementById("gsPostsPill"),
            streakPill: shadowRoot.getElementById("gsStreakPill"),
            housePill: shadowRoot.getElementById("gsHousePill"),
            gameMount: shadowRoot.getElementById("gsGameMount"),
            continueButton: shadowRoot.getElementById("gsContinueButton"),
        };
    }

    function bindEvents() {
        ui.launcher.addEventListener("click", handleLauncherClick);
        ui.continueButton.addEventListener("click", closeOverlay);
        ui.gameMount.addEventListener("click", handleGameAction);
        ui.gameMount.addEventListener("pointerdown", handleGamePointerDown);
        ui.gameMount.addEventListener("pointermove", handleGamePointerMove);
        ui.gameMount.addEventListener("pointerup", handleGamePointerUp);
        ui.gameMount.addEventListener("pointercancel", handleGamePointerUp);
        ui.gameMount.addEventListener("error", handleGameAssetError, true);

        document.addEventListener(
            "pointerdown",
            () => {
                if (!audioReady) {
                    initAudio();
                }
            },
            { once: true },
        );

        chrome.storage.onChanged.addListener(handleStorageChange);
    }

    function handleGameAssetError(event) {
        const image = event.target;
        if (
            !(image instanceof HTMLImageElement) ||
            !image.classList.contains("gs-slot-symbol-image")
        ) {
            return;
        }

        const symbolId =
            image.dataset.symbolId ||
            image.closest(".gs-slot-symbol")?.dataset.symbolId ||
            "";
        const symbol = getSlotSymbol(symbolId);
        const currentAttempt = Number.parseInt(
            image.dataset.assetAttempt || "0",
            10,
        );
        const nextAttempt = currentAttempt + 1;

        if (
            symbol?.assetCandidates &&
            nextAttempt < symbol.assetCandidates.length
        ) {
            image.dataset.assetAttempt = String(nextAttempt);
            image.src = symbol.assetCandidates[nextAttempt];
            return;
        }

        image.style.display = "none";
        image.closest(".gs-slot-symbol")?.classList.add("image-missing");
    }

    function installObservers() {
        mutationObserver = new MutationObserver(() => {
            if (routeTimer) {
                window.clearTimeout(routeTimer);
            }

            routeTimer = window.setTimeout(scanPosts, 120);
            scheduleThemeRefresh();
            observeThemeTargets();
        });

        mutationObserver.observe(document.documentElement, {
            childList: true,
            subtree: true,
        });

        themeObserver = new MutationObserver(scheduleThemeRefresh);
        observeThemeTargets();

        window.addEventListener("popstate", handleRouteCheck, {
            passive: true,
        });
        window.addEventListener("scroll", maybeScanAgain, { passive: true });
        window
            .matchMedia("(prefers-color-scheme: dark)")
            .addEventListener("change", scheduleThemeRefresh);
        window.setInterval(handleRouteCheck, 500);
    }

    function handleLauncherClick() {
        const nextUp = isSiteLocked()
            ? `Reddit is locked until ${formatUnlockTime(state.siteLockedUntil)}.`
            : settings.enabled
              ? `Next interruption in ${state.nextInterruptionCountdown} post${state.nextInterruptionCountdown === 1 ? "" : "s"}.`
              : "Gambleit is paused.";
        showToast(
            `Gamebleit status: ${formatNumber(state.chips)} chips, ${formatNumber(state.postsConsumed)} posts seen. ${nextUp}`,
        );
    }

    function handleRouteCheck() {
        if (location.href === currentUrl) {
            return;
        }

        currentUrl = location.href;
        scheduleThemeRefresh();
        observeThemeTargets();
        scanPosts();
        window.setTimeout(scanPosts, 450);
        window.setTimeout(scanPosts, 1400);
    }

    function maybeScanAgain() {
        if (
            document.documentElement.scrollHeight -
                (window.innerHeight + window.scrollY) <
            1200
        ) {
            scanPosts();
        }
    }

    function scanPosts() {
        if (!settings.enabled || isSiteLocked()) {
            return;
        }

        scheduleThemeRefresh();
        observeThemeTargets();

        const posts = getPostElements();
        posts.forEach((post) => {
            if (!observedPosts.has(post)) {
                observedPosts.add(post);
                postObserver.observe(post);
            }
        });
    }

    function getPostElements() {
        const found = selectors.flatMap((selector) => [
            ...document.querySelectorAll(selector),
        ]);
        const unique = [];
        const seen = new Set();

        found.forEach((element) => {
            if (!(element instanceof HTMLElement)) {
                return;
            }

            if (element.closest("#gambleit-extension-root")) {
                return;
            }

            const key = derivePostId(element);
            if (!key || seen.has(key)) {
                return;
            }

            seen.add(key);
            unique.push(element);
        });

        return unique;
    }

    function derivePostId(element) {
        const direct = [
            element.getAttribute("id"),
            element.getAttribute("post-id"),
            element.getAttribute("thingid"),
            element.getAttribute("data-post-id"),
            element.getAttribute("permalink"),
        ].find(Boolean);

        if (direct) {
            return direct;
        }

        const postLink = element.querySelector("a[href*='/comments/']");
        if (postLink instanceof HTMLAnchorElement) {
            return postLink.href;
        }

        const heading = element.querySelector("h3");
        if (heading?.textContent) {
            return heading.textContent.trim();
        }

        return null;
    }

    function deriveCommunity(element) {
        const explicit = [
            element.getAttribute("subreddit-prefixed-name"),
            element.getAttribute("subreddit-name"),
        ].find(Boolean);

        if (explicit) {
            return explicit.startsWith("r/") ? explicit : `r/${explicit}`;
        }

        const subredditAnchor = element.querySelector("a[href^='/r/']");
        if (subredditAnchor?.textContent) {
            const text = subredditAnchor.textContent.trim();
            if (text.startsWith("r/")) {
                return text;
            }
        }

        const match = location.pathname.match(/^\/r\/([^/]+)/);
        if (match) {
            return `r/${match[1]}`;
        }

        return "r/all";
    }

    function handlePostVisibility(entries) {
        if (!settings.enabled || overlayOpen || isSiteLocked()) {
            return;
        }

        entries.forEach((entry) => {
            if (!entry.isIntersecting) {
                return;
            }

            const element = entry.target;
            const postId = derivePostId(element);
            if (!postId || seenPostIds.has(postId)) {
                return;
            }

            seenPostIds.add(postId);
            state.postsConsumed += 1;
            state.currentStreak += 1;
            state.highestStreak = Math.max(
                state.highestStreak,
                state.currentStreak,
            );
            state.nextInterruptionCountdown -= 1;
            state.houseEdge = Math.min(99, 88 + state.interruptions * 2);
            updateUi();
            queueStateSave();

            if (state.nextInterruptionCountdown <= 0 && !overlayOpen) {
                window.setTimeout(() => {
                    if (!overlayOpen) {
                        triggerInterruption(deriveCommunity(element));
                    }
                }, 250);
            }
        });
    }

    function triggerInterruption(community) {
        if (!settings.enabled || isSiteLocked()) {
            syncSiteLockState();
            return;
        }

        overlayOpen = true;
        state.interruptions += 1;
        state.currentStreak = 0;
        state.houseEdge = Math.min(99, 88 + state.interruptions * 2);

        const factories = [
            buildSlotsGame,
            buildRouletteGame,
            buildBlackjackGame,
            buildScratchGame,
        ];
        currentGame = factories[(state.interruptions - 1) % factories.length]();

        ui.overlay.classList.remove("gs-hidden");
        ui.overlay.setAttribute("aria-hidden", "false");
        setContinueButtonState({
            visible:
                settings.requireWinToContinue && currentGame.kind !== "lockout",
            enabled: false,
        });
        ui.overlayTitle.textContent = currentGame.title;
        ui.overlayCopy.textContent = `This ${community} thread is temporarily hidden behind a Gamebleit engagement checkpoint. Play ${currentGame.title.toLowerCase()} to keep scrolling.`;
        ui.overlayStatus.textContent = currentGame.status;
        ui.gameMount.innerHTML = currentGame.render();
        initializeCurrentGameUi();
        ui.modal.scrollTop = 0;

        document.documentElement.style.overflow = "hidden";
        document.body.style.overflow = "hidden";

        appendLog(
            `Gamebleit interrupted ${community} with ${currentGame.title}.`,
        );
        updateUi();
        queueStateSave();
        playTone(280, 0.12, "sawtooth", 0.045);
    }

    function closeOverlay() {
        if (!currentGame || currentGame.locked) {
            return;
        }

        overlayOpen = false;
        currentGame = null;
        rouletteChoice = null;
        currentBlackjack = null;
        currentScratch = null;
        state.nextInterruptionCountdown = randomInterval();

        ui.overlay.classList.add("gs-hidden");
        ui.overlay.setAttribute("aria-hidden", "true");
        ui.overlayStatus.textContent = "The thread is locked until you play.";
        ui.gameMount.innerHTML = "";
        ui.modal.scrollTop = 0;
        setContinueButtonState({ visible: false, enabled: false });

        document.documentElement.style.overflow = "";
        document.body.style.overflow = "";

        updateUi();
        queueStateSave();
    }

    function isSiteLocked() {
        return (
            Number.isFinite(state.siteLockedUntil) &&
            state.siteLockedUntil > Date.now()
        );
    }

    function syncSiteLockState() {
        clearLockReleaseTimer();

        if (!Number.isFinite(state.siteLockedUntil)) {
            state.siteLockedUntil = null;
        }

        if (!state.siteLockedUntil) {
            if (currentGame?.kind === "lockout") {
                hideOverlayShell();
            }
            updateUi();
            return;
        }

        if (!settings.lockoutEnabled) {
            releaseSiteLock(
                "Token lockout disabled. Reddit reopened for testing.",
            );
            return;
        }

        if (state.siteLockedUntil <= Date.now()) {
            releaseSiteLock(
                "Cooldown complete. Gamebleit begrudgingly restored your chips.",
            );
            return;
        }

        if (!settings.enabled) {
            hideOverlayShell();
            updateUi();
            return;
        }

        showSiteLock();
        scheduleSiteLockRelease();
        updateUi();
    }

    function engageSiteLock(reason) {
        if (!settings.lockoutEnabled) {
            return false;
        }

        const durationMs = settings.lockoutDurationMinutes * 60 * 1000;
        state.chips = 0;
        state.currentStreak = 0;
        state.siteLockedUntil = Date.now() + durationMs;
        state.siteLockReason = reason;
        state.nextInterruptionCountdown = randomInterval();

        showSiteLock();
        scheduleSiteLockRelease();
        updateUi();
        queueStateSave();
        playTone(160, 0.18, "sawtooth", 0.05);
        return true;
    }

    function releaseSiteLock(message) {
        const wasLocked = Boolean(state.siteLockedUntil);
        clearLockReleaseTimer();
        state.siteLockedUntil = null;
        state.siteLockReason = "";
        state.nextInterruptionCountdown = randomInterval();
        state.chips = Math.max(state.chips, LOCK_RECOVERY_CHIPS);

        if (currentGame?.kind === "lockout" || overlayOpen) {
            hideOverlayShell();
        }

        if (wasLocked && message) {
            showToast(message);
        }

        updateUi();
        queueStateSave();
        scanPosts();
    }

    function showSiteLock() {
        overlayOpen = true;
        currentGame = {
            kind: "lockout",
            locked: true,
            title: "Gamebleit Timeout",
        };
        rouletteChoice = null;
        currentBlackjack = null;
        currentScratch = null;

        ui.overlay.classList.remove("gs-hidden");
        ui.overlay.setAttribute("aria-hidden", "false");
        setContinueButtonState({ visible: false, enabled: false });
        ui.overlayTitle.textContent = "Karma Bankruptcy";
        ui.overlayCopy.textContent = `You ran out of karma chips. Reddit is locked until ${formatUnlockTime(state.siteLockedUntil)}.`;
        ui.overlayStatus.textContent =
            "Gamebleit imposed a cooldown. The thread can wait.";
        ui.gameMount.innerHTML = renderSiteLockMarkup();
        ui.modal.scrollTop = 0;

        document.documentElement.style.overflow = "hidden";
        document.body.style.overflow = "hidden";
    }

    function renderSiteLockMarkup() {
        const unlockTime = formatUnlockTime(state.siteLockedUntil);
        const reason =
            state.siteLockReason ||
            "You tried to keep gambling after the chips were gone.";

        return `
      <div class="gs-lockout-shell">
        <div class="gs-game-head">
          <div>
            <h3 class="gs-game-title">Reddit is cooling off.</h3>
            <p class="gs-game-subtitle">${reason}</p>
          </div>
          <div class="gs-mini-scoreboard">
            <span class="gs-mini-chip">Unlocks at ${unlockTime}</span>
            <span class="gs-mini-chip">Recovery stack: ${formatNumber(LOCK_RECOVERY_CHIPS)} chips</span>
          </div>
        </div>

        <div class="gs-lockout-card">
          <p class="gs-lockout-kicker">Site Lock Active</p>
          <p class="gs-lockout-message">Gamebleit will reopen Reddit after the timeout and reload your bankroll.</p>
          <p class="gs-game-note">Disable this behavior anytime from the extension popup while we test.</p>
        </div>
      </div>
    `;
    }

    function scheduleSiteLockRelease() {
        clearLockReleaseTimer();

        if (!isSiteLocked()) {
            return;
        }

        lockReleaseTimer = window.setTimeout(
            () => {
                releaseSiteLock(
                    "Cooldown complete. Gamebleit begrudgingly restored your chips.",
                );
            },
            Math.max(0, state.siteLockedUntil - Date.now()),
        );
    }

    function clearLockReleaseTimer() {
        if (!lockReleaseTimer) {
            return;
        }

        window.clearTimeout(lockReleaseTimer);
        lockReleaseTimer = null;
    }

    function hideOverlayShell() {
        overlayOpen = false;
        currentGame = null;
        rouletteChoice = null;
        currentBlackjack = null;
        currentScratch = null;
        ui.overlay.classList.add("gs-hidden");
        ui.overlay.setAttribute("aria-hidden", "true");
        setContinueButtonState({ visible: false, enabled: false });
        ui.overlayStatus.textContent = "The thread is locked until you play.";
        ui.gameMount.innerHTML = "";
        ui.modal.scrollTop = 0;
        document.documentElement.style.overflow = "";
        document.body.style.overflow = "";
    }

    function initializeCurrentGameUi() {
        if (currentGame?.kind !== "scratch" || !currentScratch) {
            return;
        }

        window.requestAnimationFrame(() => {
            setupScratchCanvases();
        });
    }

    function setContinueButtonState({ visible, enabled }) {
        if (!ui?.continueButton) {
            return;
        }

        ui.continueButton.classList.toggle("gs-hidden", !visible);
        ui.continueButton.disabled = !enabled;
        ui.continueButton.setAttribute(
            "aria-disabled",
            enabled ? "false" : "true",
        );
    }

    function handleGameAction(event) {
        const button = event.target.closest("button[data-action]");
        if (!button || !currentGame) {
            return;
        }

        const action = button.dataset.action;

        if (currentGame.kind === "slots") {
            handleSlotsAction(action);
            return;
        }

        if (currentGame.kind === "roulette") {
            handleRouletteAction(action, button);
            return;
        }

        if (currentGame.kind === "scratch") {
            handleScratchAction(action);
            return;
        }

        if (currentGame.kind === "blackjack") {
            handleBlackjackAction(action);
        }
    }

    function handleGamePointerDown(event) {
        if (
            currentGame?.kind !== "scratch" ||
            !currentGame.locked ||
            !currentScratch ||
            currentScratch.resolved ||
            currentScratch.mustReplay
        ) {
            return;
        }

        const coating = event.target.closest(".gs-scratch-coating");
        if (!(coating instanceof HTMLCanvasElement)) {
            return;
        }

        const cardIndex = Number.parseInt(coating.dataset.cardIndex || "-1", 10);
        const card = currentScratch.cards[cardIndex];
        if (!card || card.revealed || !card.ctx) {
            return;
        }

        if (!currentScratch.betApplied) {
            if (!ensureChips(currentScratch.bet)) {
                return;
            }
            adjustChips(-currentScratch.bet);
            currentScratch.betApplied = true;
            ui.overlayStatus.textContent =
                "Scratch in progress. The coating is theatrical and not protective.";
        }

        event.preventDefault();
        card.activePointerId = event.pointerId;
        card.lastPoint = null;
        coating.setPointerCapture?.(event.pointerId);
        scratchAtPointer(coating, card, event, true);
    }

    function handleGamePointerMove(event) {
        if (
            currentGame?.kind !== "scratch" ||
            !currentGame.locked ||
            !currentScratch ||
            currentScratch.resolved ||
            currentScratch.mustReplay
        ) {
            return;
        }

        const coating = event.target.closest(".gs-scratch-coating");
        if (!(coating instanceof HTMLCanvasElement)) {
            return;
        }

        const cardIndex = Number.parseInt(coating.dataset.cardIndex || "-1", 10);
        const card = currentScratch.cards[cardIndex];
        if (
            !card ||
            card.revealed ||
            card.activePointerId !== event.pointerId ||
            !card.ctx
        ) {
            return;
        }

        event.preventDefault();
        scratchAtPointer(coating, card, event);
    }

    function handleGamePointerUp(event) {
        if (currentGame?.kind !== "scratch" || !currentScratch) {
            return;
        }

        const coating = event.target.closest(".gs-scratch-coating");
        if (!(coating instanceof HTMLCanvasElement)) {
            return;
        }

        const cardIndex = Number.parseInt(coating.dataset.cardIndex || "-1", 10);
        const card = currentScratch.cards[cardIndex];
        if (!card || card.activePointerId !== event.pointerId) {
            return;
        }

        event.preventDefault();
        card.activePointerId = null;
        card.lastPoint = null;
        coating.releasePointerCapture?.(event.pointerId);
        maybeRevealScratchCard(cardIndex, true);
    }

    function buildSlotsGame() {
        return {
            kind: "slots",
            title: "Karma Slot Gate",
            status: "Spin once to reopen the thread. Gamebleit marked this as a quality filter.",
            locked: true,
            waitingForWin: false,
            bet: 120,
            render() {
                return `
          <div class="gs-game-head">
            <div>
              <h3 class="gs-game-title">Three reels. Same comment section.</h3>
              <p class="gs-game-subtitle">Apparently this is what community building means now.</p>
            </div>
            <div class="gs-mini-scoreboard">
              <span class="gs-mini-chip">Mandatory bet: ${formatNumber(this.bet)}</span>
              <span class="gs-mini-chip">Payouts in fake karma only</span>
            </div>
          </div>

          <div class="gs-slot-reels">
            <div class="gs-reel" data-reel-index="0">${renderSlotSymbolMarkup(null)}</div>
            <div class="gs-reel" data-reel-index="1">${renderSlotSymbolMarkup(null)}</div>
            <div class="gs-reel" data-reel-index="2">${renderSlotSymbolMarkup(null)}</div>
          </div>

          <p class="gs-game-note" id="gsSlotsNote">Spin to prove you deserve the next terrible opinion.</p>

          <div class="gs-game-actions">
            <button class="gs-primary" type="button" data-action="slots-spin">Spin To Unlock</button>
          </div>
        `;
            },
        };
    }

    function handleSlotsAction(action) {
        if (action !== "slots-spin" || !currentGame?.locked) {
            return;
        }

        if (!ensureChips(currentGame.bet)) {
            return;
        }
        adjustChips(-currentGame.bet);
        ui.overlayStatus.textContent =
            "Reels spinning. Comment quality unchanged.";

        const reels = [...ui.shadowRoot.querySelectorAll(".gs-reel")];
        reels.forEach((reel) => reel.classList.add("spinning"));
        playSlotsSpinSound();

        const outcome = rollSlotsOutcome();
        const frameTimer = window.setInterval(() => {
            reels.forEach((reel) => {
                setReelSymbol(reel, pickRandomSlotSymbol());
            });
        }, 100);

        window.setTimeout(() => {
            window.clearInterval(frameTimer);
            reels.forEach((reel, index) => {
                reel.classList.remove("spinning");
                setReelSymbol(reel, outcome.reels[index]);
            });

            adjustChips(outcome.delta);
            const qualifiesForUnlock = settings.requireWinToContinue
                ? outcome.qualifiesForUnlock !== false && outcome.won
                : outcome.won;
            const attemptMessage =
                !qualifiesForUnlock && settings.requireWinToContinue
                    ? outcome.retryMessage ||
                      "No match. Gamebleit requires a winning line before Reddit reopens."
                    : outcome.message;
            const attemptDetail =
                !qualifiesForUnlock && settings.requireWinToContinue
                    ? outcome.retryDetail ||
                      "No match. The thread stays locked until you hit a winning line."
                    : outcome.detail;
            const note = ui.shadowRoot.getElementById("gsSlotsNote");
            if (note) {
                note.textContent = attemptDetail;
            }
            if (!qualifiesForUnlock && settings.requireWinToContinue) {
                handleNonWinningAttempt(
                    attemptMessage,
                    outcome.retryTone || (outcome.won ? "neutral" : "lose"),
                    "Spin again and land a real winning line to get back to Reddit.",
                );
                return;
            }

            resolveCurrentGame(attemptMessage, outcome.won ? "win" : "lose");
        }, 1400);
    }

    function rollSlotsOutcome() {
        const roll = Math.random();

        if (roll < 0.04) {
            return {
                reels: [
                    getSlotSymbol("silver"),
                    getSlotSymbol("silver"),
                    getSlotSymbol("silver"),
                ],
                delta: 720,
                won: true,
                qualifiesForUnlock: true,
                message:
                    "Jackpot. Gamebleit showered you with premium-grade fake silver.",
                detail: "You hit the all-silver line and immediately learned the wrong lesson.",
            };
        }

        if (roll < 0.2) {
            return {
                reels: [
                    getSlotSymbol("gold"),
                    getSlotSymbol("gold"),
                    getSlotSymbol("up"),
                ],
                delta: 160,
                won: true,
                qualifiesForUnlock: true,
                message:
                    "Small win. Enough chips to keep you confidently online.",
                detail: "You won just enough to believe the system might love you back.",
            };
        }

        if (roll < 0.38) {
            return {
                reels: [
                    getSlotSymbol("mod"),
                    getSlotSymbol("mod"),
                    getSlotSymbol("down"),
                ],
                delta: 60,
                won: true,
                qualifiesForUnlock: false,
                message:
                    "Tiny payout. A suspiciously effective amount of encouragement.",
                detail: "Gamebleit rewarded you for compliance and would like you to internalize that.",
                retryMessage:
                    "Tiny payout. Chips awarded, but Gamebleit still wants a real winning line.",
                retryDetail:
                    "That combo pays out a little, but it does not unlock Reddit while Win To Continue is enabled.",
                retryTone: "neutral",
            };
        }

        return {
            reels: sampleLooseSlots(),
            delta: 0,
            won: false,
            qualifiesForUnlock: false,
            message:
                "No match. The thread unlocks anyway because friction was the real product.",
            detail: "Losing still keeps you here, which feels like the entire thesis.",
            retryMessage:
                "No match. Gamebleit requires a winning line before Reddit reopens.",
            retryDetail:
                "No match. The thread stays locked until you hit a winning line.",
            retryTone: "lose",
        };
    }

    function sampleLooseSlots() {
        while (true) {
            const reels = [
                pickRandomSlotSymbol(),
                pickRandomSlotSymbol(),
                pickRandomSlotSymbol(),
            ];

            if (new Set(reels.map((symbol) => symbol.id)).size === 3) {
                return reels;
            }
        }
    }

    function pickRandomSlotSymbol() {
        return slotSymbols[randomInt(0, slotSymbols.length - 1)];
    }

    function buildSlotSymbol(symbolId, label) {
        const assetCandidates = SLOT_ASSET_EXTENSIONS.map((extension) =>
            chrome.runtime.getURL(`assets/slots/${symbolId}.${extension}`),
        );

        return {
            id: symbolId,
            label,
            assetUrl: assetCandidates[0],
            assetCandidates,
        };
    }

    function getSlotSymbol(symbolId) {
        return slotSymbolById.get(symbolId) || slotSymbols[0];
    }

    function setReelSymbol(reel, symbol) {
        reel.innerHTML = renderSlotSymbolMarkup(symbol);
        reel.dataset.symbolId = symbol?.id || "";
    }

    function renderSlotSymbolMarkup(symbol) {
        if (!symbol) {
            return `<span class="gs-reel-placeholder">?</span>`;
        }

        return `
      <div class="gs-slot-symbol" data-symbol-id="${symbol.id}">
        <img class="gs-slot-symbol-image" src="${symbol.assetUrl}" alt="${symbol.label}" data-symbol-id="${symbol.id}" data-asset-attempt="0">
        <span class="gs-slot-symbol-label">${symbol.label}</span>
      </div>
    `;
    }

    function resetScratchRound() {
        const outcome = rollScratchOutcome();

        currentScratch = {
            bet: SCRATCH_CARD_BET,
            betApplied: false,
            resolved: false,
            mustReplay: false,
            resultTone: null,
            resultMessage: "",
            outcome,
            cards: outcome.cards.map((symbol, index) => ({
                index,
                symbol,
                revealed: false,
                coverage: 0,
                ctx: null,
                canvas: null,
                brushRadius: 0,
                sampleTick: 0,
                activePointerId: null,
                lastPoint: null,
            })),
        };
    }

    function buildScratchGame() {
        resetScratchRound();

        return {
            kind: "scratch",
            title: "Scratch Card Probation",
            status: "Scratch the 3x3 ticket and uncover three matching symbols before the thread reopens.",
            locked: true,
            waitingForWin: false,
            render() {
                return renderScratchGame();
            },
        };
    }

    function renderScratchGame() {
        const requiresReplay =
            currentScratch.mustReplay && settings.requireWinToContinue;
        const noteText = currentScratch.resultMessage
            ? requiresReplay
                ? `${currentScratch.resultMessage} Scratch a fresh ticket to try again.`
                : currentScratch.resultMessage
            : currentScratch.betApplied
              ? `Keep scratching until you hit ${SCRATCH_MATCH_TARGET} matching symbols or clear the ticket.`
              : `Scratch the 3x3 ticket. Match ${SCRATCH_MATCH_TARGET} identical symbols anywhere to win.`;
        const showCoating = !currentScratch.resolved && !requiresReplay;
        const actionMarkup = requiresReplay
            ? `
          <div class="gs-game-actions">
            <button class="gs-primary" type="button" data-action="scratch-refresh">Print Another Ticket</button>
          </div>
        `
            : "";

        return `
      <div class="gs-game-head">
        <div>
          <h3 class="gs-game-title">Scratch the whole 3x3 ticket for a triplet.</h3>
          <p class="gs-game-subtitle">Nine silver-coated tiles, one deeply unserious quality checkpoint.</p>
        </div>
        <div class="gs-mini-scoreboard">
          <span class="gs-mini-chip">Mandatory bet: ${formatNumber(currentScratch.bet)}</span>
          <span class="gs-mini-chip">Match ${SCRATCH_MATCH_TARGET} symbols anywhere in the grid</span>
        </div>
      </div>

      <div class="gs-scratch-board">
        ${currentScratch.cards
            .map(
                (card) => `
          <div class="gs-scratch-cell ${!showCoating || card.revealed ? "revealed" : ""}" data-card-index="${card.index}">
            <div class="gs-scratch-prize">
              ${renderSlotSymbolMarkup(card.symbol)}
            </div>
            ${
                showCoating
                    ? `<canvas class="gs-scratch-coating" data-card-index="${card.index}" aria-label="Scratch tile ${card.index + 1}"></canvas>`
                    : ""
            }
            <span class="gs-scratch-tag">Tile ${card.index + 1}</span>
          </div>
        `,
            )
            .join("")}
      </div>

      <p class="gs-game-note" id="gsScratchNote">${noteText}</p>

      ${actionMarkup}
    `;
    }

    function handleScratchAction(action) {
        if (action !== "scratch-refresh" || !currentScratch?.mustReplay) {
            return;
        }

        resetScratchRound();
        ui.gameMount.innerHTML = renderScratchGame();
        initializeCurrentGameUi();
        ui.overlayStatus.textContent =
            "Fresh 3x3 ticket printed. Try scraping something the algorithm respects.";
    }

    function setupScratchCanvases() {
        if (
            currentGame?.kind !== "scratch" ||
            !currentScratch ||
            currentScratch.mustReplay
        ) {
            return;
        }

        const ratio = Math.max(1, window.devicePixelRatio || 1);
        [...ui.shadowRoot.querySelectorAll(".gs-scratch-coating")].forEach(
            (coating) => {
                const cardIndex = Number.parseInt(
                    coating.dataset.cardIndex || "-1",
                    10,
                );
                const card = currentScratch.cards[cardIndex];
                if (!card) {
                    return;
                }

                const bounds = coating.getBoundingClientRect();
                const width = Math.max(1, Math.round(bounds.width * ratio));
                const height = Math.max(1, Math.round(bounds.height * ratio));
                coating.width = width;
                coating.height = height;

                const ctx = coating.getContext("2d");
                if (!ctx) {
                    return;
                }

                card.canvas = coating;
                card.ctx = ctx;
                card.coverage = 0;
                card.sampleTick = 0;
                card.activePointerId = null;
                card.lastPoint = null;
                card.brushRadius = Math.max(
                    14,
                    Math.round(SCRATCH_BRUSH_RADIUS * ratio),
                );
                paintScratchCoating(card);
            },
        );
    }

    function paintScratchCoating(card) {
        if (!card?.ctx || !card.canvas) {
            return;
        }

        const { ctx, canvas } = card;
        const gradient = ctx.createLinearGradient(0, 0, canvas.width, canvas.height);
        gradient.addColorStop(0, "#f3f4f6");
        gradient.addColorStop(0.42, "#d6dae0");
        gradient.addColorStop(1, "#aeb7c2");

        ctx.clearRect(0, 0, canvas.width, canvas.height);
        ctx.fillStyle = gradient;
        ctx.fillRect(0, 0, canvas.width, canvas.height);

        ctx.globalAlpha = 0.26;
        ctx.fillStyle = "#ffffff";
        for (
            let stripeX = -canvas.height;
            stripeX < canvas.width + canvas.height;
            stripeX += 34
        ) {
            ctx.save();
            ctx.translate(stripeX, 0);
            ctx.rotate(-0.52);
            ctx.fillRect(0, 0, 12, canvas.height * 1.9);
            ctx.restore();
        }

        ctx.globalAlpha = 0.82;
        ctx.fillStyle = "rgba(77, 86, 99, 0.88)";
        ctx.font = `${Math.max(14, Math.round(canvas.width * 0.085))}px "IBM Plex Sans", "Segoe UI", Arial, sans-serif`;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText("SCRATCH", canvas.width / 2, canvas.height / 2);
        ctx.globalAlpha = 1;
    }

    function scratchAtPointer(coating, card, event, forceSample = false) {
        if (!card?.ctx) {
            return;
        }

        const point = getScratchPoint(coating, event);
        if (!point) {
            return;
        }

        const { ctx } = card;
        ctx.save();
        ctx.globalCompositeOperation = "destination-out";
        ctx.fillStyle = "rgba(0, 0, 0, 1)";
        ctx.strokeStyle = "rgba(0, 0, 0, 1)";
        ctx.lineCap = "round";
        ctx.lineJoin = "round";
        ctx.lineWidth = card.brushRadius * 2.1;

        if (card.lastPoint) {
            ctx.beginPath();
            ctx.moveTo(card.lastPoint.x, card.lastPoint.y);
            ctx.lineTo(point.x, point.y);
            ctx.stroke();
        }

        ctx.beginPath();
        ctx.arc(point.x, point.y, card.brushRadius, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();

        card.lastPoint = point;
        maybeRevealScratchCard(card.index, forceSample);
    }

    function getScratchPoint(coating, event) {
        const bounds = coating.getBoundingClientRect();
        if (!bounds.width || !bounds.height) {
            return null;
        }

        return {
            x: ((event.clientX - bounds.left) / bounds.width) * coating.width,
            y: ((event.clientY - bounds.top) / bounds.height) * coating.height,
        };
    }

    function maybeRevealScratchCard(cardIndex, force = false) {
        const card = currentScratch?.cards?.[cardIndex];
        if (!card || card.revealed || !card.ctx || !card.canvas) {
            return;
        }

        card.sampleTick += 1;
        if (!force && card.sampleTick % SCRATCH_SAMPLE_INTERVAL !== 0) {
            return;
        }

        const pixels = card.ctx.getImageData(
            0,
            0,
            card.canvas.width,
            card.canvas.height,
        ).data;
        let clearedPixels = 0;

        for (let index = 3; index < pixels.length; index += 4) {
            if (pixels[index] < 24) {
                clearedPixels += 1;
            }
        }

        card.coverage = clearedPixels / (pixels.length / 4);
        if (card.coverage >= SCRATCH_COVERAGE_THRESHOLD) {
            revealScratchCard(cardIndex);
        }
    }

    function revealScratchCard(cardIndex) {
        const card = currentScratch?.cards?.[cardIndex];
        if (!card || card.revealed) {
            return;
        }

        card.revealed = true;
        card.coverage = 1;
        card.activePointerId = null;
        card.lastPoint = null;
        card.ctx?.clearRect(0, 0, card.canvas?.width || 0, card.canvas?.height || 0);
        card.canvas?.classList.add("cleared");

        ui.shadowRoot
            .querySelector(`.gs-scratch-cell[data-card-index="${cardIndex}"]`)
            ?.classList.add("revealed");

        const revealedCount = currentScratch.cards.filter(
            (entry) => entry.revealed,
        ).length;
        const revealedMatch = findScratchMatch(currentScratch.cards, true);
        const note = ui.shadowRoot.getElementById("gsScratchNote");

        playTone(330 + revealedCount * 70, 0.05, "triangle", 0.022);

        if (revealedMatch) {
            currentScratch.resolved = true;
            resolveScratchRound();
            return;
        }

        if (revealedCount < currentScratch.cards.length) {
            if (note) {
                const bestProgress = getScratchBestProgress(currentScratch.cards);
                note.textContent = bestProgress
                    ? `${revealedCount} of ${currentScratch.cards.length} tiles cleared. Best so far: ${bestProgress.count}/${SCRATCH_MATCH_TARGET} ${bestProgress.symbol.label}.`
                    : `${revealedCount} of ${currentScratch.cards.length} tiles cleared. Keep digging for a triplet.`;
            }
            return;
        }

        currentScratch.resolved = true;
        resolveScratchRound();
    }

    function resolveScratchRound() {
        if (!currentScratch?.outcome) {
            return;
        }

        const outcome = currentScratch.outcome;
        adjustChips(outcome.delta);

        currentScratch.resultTone = outcome.tone;
        currentScratch.mustReplay =
            settings.requireWinToContinue && !outcome.qualifiesForUnlock;
        currentScratch.resultMessage = currentScratch.mustReplay
            ? outcome.retryDetail || outcome.detail
            : outcome.detail;
        ui.gameMount.innerHTML = renderScratchGame();

        if (currentScratch.mustReplay) {
            handleNonWinningAttempt(
                outcome.retryMessage || outcome.message,
                outcome.tone,
                "Scratch a winning ticket to get back to Reddit.",
            );
            return;
        }

        resolveCurrentGame(outcome.message, outcome.tone);
    }

    function rollScratchOutcome() {
        const roll = Math.random();

        if (roll < 0.05) {
            return {
                cards: sampleScratchTripletBoard("silver"),
                delta: 760,
                tone: "win",
                qualifiesForUnlock: true,
                message:
                    "Three silvers found. Gamebleit mistakes reflective surfaces for skill.",
                detail:
                    "A silver triplet showed up on the ticket, which Gamebleit considers elite discernment.",
            };
        }

        if (roll < 0.22) {
            return {
                cards: sampleScratchTripletBoard("gold"),
                delta: 360,
                tone: "win",
                qualifiesForUnlock: true,
                message:
                    "Three gold symbols. Enough fake prestige to reopen the thread.",
                detail:
                    "You found a gold triplet and immediately received the wrong amount of confidence.",
            };
        }

        if (roll < 0.56) {
            return {
                cards: sampleScratchNoTripletBoard(),
                delta: 90,
                tone: "neutral",
                qualifiesForUnlock: false,
                message:
                    "Pairs everywhere, triplets nowhere. Gamebleit paid consolation chips and withheld dignity.",
                detail:
                    "The ticket flirted with a match but never delivered the full three-symbol miracle.",
                retryMessage:
                    "Close, but not close enough. The ticket paid a little and still wants a real triplet.",
                retryDetail:
                    "Near misses still do not count as parole while Win To Continue is enabled.",
            };
        }

        return {
            cards: sampleScratchNoTripletBoard(),
            delta: 0,
            tone: "lose",
            qualifiesForUnlock: false,
            message:
                "No triplet. The coating hid disappointment and little else.",
            detail:
                "Nine tiles later, the ticket still failed to produce three of the same symbol.",
            retryMessage:
                "No triplet. Scratch a winning ticket before Reddit reopens.",
            retryDetail:
                "Still no triplet. The thread stays locked until you scratch something useful.",
        };
    }

    function sampleScratchTripletBoard(symbolId) {
        const tripletSymbol = getSlotSymbol(symbolId);
        const fillerPool = shuffleScratchSymbols(
            slotSymbols.filter((symbol) => symbol.id !== symbolId),
        );
        const duplicateFiller = fillerPool[0];

        return shuffleScratchSymbols([
            tripletSymbol,
            tripletSymbol,
            tripletSymbol,
            duplicateFiller,
            duplicateFiller,
            ...fillerPool.slice(1),
        ]).slice(0, SCRATCH_TILE_COUNT);
    }

    function sampleScratchNoTripletBoard() {
        const shuffledSymbols = shuffleScratchSymbols(slotSymbols);

        return shuffleScratchSymbols([
            shuffledSymbols[0],
            shuffledSymbols[0],
            shuffledSymbols[1],
            shuffledSymbols[1],
            shuffledSymbols[2],
            shuffledSymbols[2],
            shuffledSymbols[3],
            shuffledSymbols[4],
            shuffledSymbols[5],
        ]).slice(0, SCRATCH_TILE_COUNT);
    }

    function findScratchMatch(cards, revealedOnly = false) {
        for (const entry of summarizeScratchSymbols(cards, revealedOnly).values()) {
            if (entry.count >= SCRATCH_MATCH_TARGET) {
                return entry;
            }
        }

        return null;
    }

    function getScratchBestProgress(cards) {
        const progress = [...summarizeScratchSymbols(cards, true).values()].sort(
            (left, right) =>
                right.count - left.count ||
                left.symbol.label.localeCompare(right.symbol.label),
        );

        return progress[0] || null;
    }

    function summarizeScratchSymbols(cards, revealedOnly = false) {
        const summary = new Map();

        cards.forEach((card) => {
            if (!card?.symbol || (revealedOnly && !card.revealed)) {
                return;
            }

            const existing = summary.get(card.symbol.id) || {
                symbol: card.symbol,
                count: 0,
            };
            existing.count += 1;
            summary.set(card.symbol.id, existing);
        });

        return summary;
    }

    function shuffleScratchSymbols(cards) {
        const shuffled = [...cards];

        for (let index = shuffled.length - 1; index > 0; index -= 1) {
            const swapIndex = randomInt(0, index);
            [shuffled[index], shuffled[swapIndex]] = [
                shuffled[swapIndex],
                shuffled[index],
            ];
        }

        return shuffled;
    }

    function buildRouletteGame() {
        rouletteChoice = null;

        return {
            kind: "roulette",
            title: "Award Roulette",
            status: "Pick a color, spin once, and call it engagement.",
            locked: true,
            waitingForWin: false,
            bet: 150,
            spinning: false,
            render() {
                return `
          <div class="gs-game-head">
            <div>
              <h3 class="gs-game-title">Bet on the next mood swing in the thread.</h3>
              <p class="gs-game-subtitle">Red is outrage, black is cynicism, green is venture capital energy.</p>
            </div>
            <div class="gs-mini-scoreboard">
              <span class="gs-mini-chip">Mandatory bet: ${formatNumber(this.bet)}</span>
              <span class="gs-mini-chip">Green pays more because bad ideas often do</span>
            </div>
          </div>

          <div class="gs-roulette-choices">
            <button class="gs-choice" type="button" data-action="roulette-choose" data-choice="red">Bet Red</button>
            <button class="gs-choice" type="button" data-action="roulette-choose" data-choice="black">Bet Black</button>
            <button class="gs-choice" type="button" data-action="roulette-choose" data-choice="green">Bet Green</button>
          </div>

          <div class="gs-roulette-wheel-wrap" aria-hidden="true">
            <div class="gs-roulette-pointer"></div>
            <div class="gs-roulette-wheel" id="gsRouletteWheel"></div>
          </div>

          <p class="gs-game-note" id="gsRouletteNote">Choose a color before the thread lets you back into the pile-on.</p>

          <div class="gs-game-actions">
            <button class="gs-primary" type="button" data-action="roulette-spin">Spin The Wheel</button>
          </div>
        `;
            },
        };
    }

    function handleRouletteAction(action, button) {
        if (action === "roulette-choose") {
            rouletteChoice = button.dataset.choice || null;
            [...ui.shadowRoot.querySelectorAll(".gs-choice")].forEach(
                (choiceButton) => {
                    choiceButton.classList.toggle(
                        "active",
                        choiceButton.dataset.choice === rouletteChoice,
                    );
                },
            );

            const note = ui.shadowRoot.getElementById("gsRouletteNote");
            if (note && rouletteChoice) {
                note.textContent = `Locked in: ${rouletteChoice}. Gamebleit respects irrational confidence.`;
            }
            return;
        }

        if (
            action !== "roulette-spin" ||
            !currentGame?.locked ||
            currentGame.spinning
        ) {
            return;
        }

        if (!rouletteChoice) {
            showToast(
                "Pick a color first. Even cursed moderation needs ceremony.",
            );
            return;
        }

        if (!ensureChips(currentGame.bet)) {
            return;
        }
        adjustChips(-currentGame.bet);

        const resultIndex = weightedRouletteIndex();
        const result = rouletteSegments[resultIndex];
        const turns = 6 + randomInt(0, 2);
        const degreesPerSegment = 360 / rouletteSegments.length;
        const offset =
            360 - resultIndex * degreesPerSegment - degreesPerSegment / 2;
        const wheel = ui.shadowRoot.getElementById("gsRouletteWheel");

        if (wheel) {
            currentGame.spinning = true;
            spinRouletteWheel(wheel, turns * 360 + offset);
        }

        ui.overlayStatus.textContent =
            "Wheel spinning. Thread culture recalibrating.";
        playRouletteRollSound();

        window.setTimeout(() => {
            const note = ui.shadowRoot.getElementById("gsRouletteNote");
            let delta = 0;
            let message = `The wheel landed on ${result.label} ${result.color}.`;
            let tone = "lose";

            if (rouletteChoice === result.color) {
                delta = result.color === "green" ? 700 : 300;
                tone = "win";
                message += " Gamebleit reluctantly paid out.";
            } else {
                message +=
                    " Your chips have been converted into platform learning.";
            }

            adjustChips(delta);
            if (note) {
                note.textContent = `${message} You bet ${rouletteChoice}.`;
            }
            currentGame.spinning = false;
            if (tone !== "win" && settings.requireWinToContinue) {
                handleNonWinningAttempt(
                    message,
                    tone,
                    "That spin was a brick. Win a round of roulette to return to Reddit.",
                );
                return;
            }
            resolveCurrentGame(message, tone);
        }, ROULETTE_SPIN_DURATION + 100);
    }

    function weightedRouletteIndex() {
        const roll = Math.random();

        if (roll < 0.18) {
            return 4;
        }

        if (roll < 0.29) {
            return 9;
        }

        return randomInt(0, rouletteSegments.length - 1);
    }

    function spinRouletteWheel(wheel, targetDegrees) {
        const animeApi = window.anime;

        if (animeApi?.remove && animeApi?.animate) {
            animeApi.remove(wheel);
            wheel.style.transition = "none";
            wheel.style.transform = "rotate(0deg)";
            void wheel.offsetWidth;

            animeApi.animate(wheel, {
                rotate: ["0deg", `${targetDegrees}deg`],
                duration: ROULETTE_SPIN_DURATION,
                ease: "out(4)",
            });
            return;
        }

        wheel.style.transition = "none";
        wheel.style.transform = "rotate(0deg)";
        void wheel.offsetWidth;

        window.requestAnimationFrame(() => {
            wheel.style.transition = `transform ${ROULETTE_SPIN_DURATION}ms cubic-bezier(0.11, 0.72, 0.08, 1)`;
            wheel.style.transform = `rotate(${targetDegrees}deg)`;
        });
    }

    function resetBlackjackRound() {
        currentBlackjack = {
            playerCards: [drawCard(), drawCard()],
            dealerCards: [drawCard(), drawCard()],
            resolved: false,
            bet: 180,
            betApplied: false,
            resultTone: null,
            resultMessage: "",
            mustReplay: false,
        };
    }

    function buildBlackjackGame() {
        resetBlackjackRound();

        return {
            kind: "blackjack",
            title: "Thread Lock Appeal",
            status: "Beat the dealer or do not. Gamebleit simply wants a hand played before you re-enter the thread.",
            locked: true,
            waitingForWin: false,
            render() {
                return renderBlackjack();
            },
        };
    }

    function renderBlackjack() {
        const playerValue = scoreHand(currentBlackjack.playerCards);
        const dealerValue = currentBlackjack.resolved
            ? scoreHand(currentBlackjack.dealerCards)
            : scoreHand([currentBlackjack.dealerCards[0]]);
        const requiresReplay =
            currentBlackjack.mustReplay && settings.requireWinToContinue;
        const noteText = currentBlackjack.resultMessage
            ? requiresReplay
                ? `${currentBlackjack.resultMessage} Win a hand to return to Reddit.`
                : currentBlackjack.resultMessage
            : currentBlackjack.resolved
              ? "Hand resolved. The thread is waiting with all the same bad takes."
              : "Hit if you trust chaos. Stand if you trust slightly slower chaos.";
        const actionMarkup = requiresReplay
            ? `<button class="gs-primary" type="button" data-action="blackjack-redeal">Deal Another Hand</button>`
            : `
          <button class="gs-button" type="button" data-action="blackjack-hit" ${currentBlackjack.resolved ? "disabled" : ""}>Hit</button>
          <button class="gs-primary" type="button" data-action="blackjack-stand" ${currentBlackjack.resolved ? "disabled" : ""}>Stand</button>
        `;

        return `
      <div class="gs-game-head">
        <div>
          <h3 class="gs-game-title">Appeal your thread lock with a card game.</h3>
          <p class="gs-game-subtitle">Still somehow clearer than most subreddit rule pages.</p>
        </div>
        <div class="gs-mini-scoreboard">
          <span class="gs-mini-chip">Mandatory bet: ${formatNumber(currentBlackjack.bet)}</span>
          <span class="gs-mini-chip">Dealer stands on 17</span>
        </div>
      </div>

      <div class="gs-blackjack-hands">
        <div class="gs-hand-block">
          <p class="gs-hand-label">Gamebleit ${currentBlackjack.resolved ? `(${dealerValue})` : `(${dealerValue} showing)`}</p>
          <div class="gs-cards-row">${renderHand(currentBlackjack.dealerCards, !currentBlackjack.resolved)}</div>
        </div>
        <div class="gs-hand-block">
          <p class="gs-hand-label">You (${playerValue})</p>
          <div class="gs-cards-row">${renderHand(currentBlackjack.playerCards, false)}</div>
        </div>
      </div>

      <p class="gs-game-note" id="gsBlackjackNote">${noteText}</p>

      <div class="gs-game-actions">
        ${actionMarkup}
      </div>
    `;
    }

    function handleBlackjackAction(action) {
        if (!currentBlackjack || !currentGame?.locked) {
            return;
        }

        if (action === "blackjack-redeal") {
            if (!currentBlackjack.mustReplay) {
                return;
            }

            resetBlackjackRound();
            ui.gameMount.innerHTML = renderBlackjack();
            ui.overlayStatus.textContent =
                "New hand dealt. Win to return to Reddit.";
            return;
        }

        if (currentBlackjack.resolved) {
            return;
        }

        if (!currentBlackjack.betApplied) {
            if (!ensureChips(currentBlackjack.bet)) {
                return;
            }
            adjustChips(-currentBlackjack.bet);
            currentBlackjack.betApplied = true;
        }

        if (action === "blackjack-hit") {
            currentBlackjack.playerCards.push(drawCard());

            if (scoreHand(currentBlackjack.playerCards) > 21) {
                currentBlackjack.resolved = true;
                ui.gameMount.innerHTML = renderBlackjack();
                resolveBlackjackHand();
                return;
            }

            ui.gameMount.innerHTML = renderBlackjack();
            return;
        }

        if (action === "blackjack-stand") {
            currentBlackjack.resolved = true;
            while (scoreHand(currentBlackjack.dealerCards) < 17) {
                currentBlackjack.dealerCards.push(drawCard());
            }
            ui.gameMount.innerHTML = renderBlackjack();
            resolveBlackjackHand();
        }
    }

    function resolveBlackjackHand() {
        const playerScore = scoreHand(currentBlackjack.playerCards);
        const dealerScore = scoreHand(currentBlackjack.dealerCards);
        let delta = 0;
        let tone = "lose";
        let message = "";

        if (playerScore > 21) {
            message = settings.requireWinToContinue
                ? `Bust at ${playerScore}. Gamebleit denied your appeal.`
                : `Bust at ${playerScore}. Gamebleit denied your appeal and reopened the thread anyway.`;
        } else if (dealerScore > 21 || playerScore > dealerScore) {
            delta = 360;
            tone = "win";
            message = `Appeal granted. You win ${formatNumber(delta)} chips with ${playerScore} against ${dealerScore}.`;
        } else if (playerScore === dealerScore) {
            delta = 180;
            tone = "neutral";
            message = settings.requireWinToContinue
                ? `Push at ${playerScore}. Gamebleit refunded your bet, but still wants a winning hand.`
                : `Push at ${playerScore}. Gamebleit refunded your bet for optics.`;
        } else {
            message = `Gamebleit wins ${dealerScore} to ${playerScore}. The thread remains spiritually compromised.`;
        }

        adjustChips(delta);

        currentBlackjack.resultTone = tone;
        currentBlackjack.resultMessage = message;
        currentBlackjack.mustReplay =
            settings.requireWinToContinue && tone !== "win";

        if (currentBlackjack.mustReplay) {
            ui.gameMount.innerHTML = renderBlackjack();
            handleNonWinningAttempt(
                message,
                tone,
                "Blackjack still owns the thread. Win a hand to get back to Reddit.",
            );
            return;
        }

        const note = ui.shadowRoot.getElementById("gsBlackjackNote");
        if (note) {
            note.textContent = message;
        }

        resolveCurrentGame(message, tone);
    }

    function resolveCurrentGame(message, tone) {
        if (!currentGame) {
            return;
        }

        currentGame.locked = false;
        disableResolvedGameControls();
        ui.overlayStatus.textContent = message;
        setContinueButtonState({ visible: true, enabled: true });
        updateUi();
        queueStateSave();
        revealContinueButton();

        if (tone === "win") {
            playTone(620, 0.12, "triangle", 0.045);
            window.setTimeout(() => playTone(820, 0.16, "triangle", 0.035), 90);
        } else if (tone === "neutral") {
            playTone(480, 0.1, "triangle", 0.03);
        } else {
            playTone(220, 0.14, "sawtooth", 0.04);
        }
    }

    function disableResolvedGameControls() {
        if (!ui?.gameMount) {
            return;
        }

        [...ui.gameMount.querySelectorAll("button[data-action]")].forEach(
            (control) => {
                control.disabled = true;
            },
        );
    }

    function revealContinueButton() {
        if (!ui?.continueButton || !ui?.modal) {
            return;
        }

        window.requestAnimationFrame(() => {
            ui.modal.scrollTo({
                top: ui.modal.scrollHeight,
                behavior: "smooth",
            });
            ui.continueButton.scrollIntoView({
                behavior: "smooth",
                block: "nearest",
                inline: "nearest",
            });
        });
    }

    function updateUi() {
        if (!ui) {
            return;
        }

        applyTheme(currentTheme);
        ui.overlayChips.textContent = formatNumber(state.chips);
        ui.postsPill.textContent = `${formatNumber(state.postsConsumed)} posts seen`;
        ui.streakPill.textContent = `Best streak: ${formatNumber(state.highestStreak)}`;
        ui.housePill.textContent = `House edge: ${state.houseEdge}%`;

        if (settings.enabled) {
            ui.launcher.querySelector(".gs-launcher-dot").style.background =
                "#46a758";
            ui.launcherMeta.textContent = `${formatNumber(state.chips)} chips • next in ${state.nextInterruptionCountdown} post${state.nextInterruptionCountdown === 1 ? "" : "s"}`;
        } else {
            ui.launcher.querySelector(".gs-launcher-dot").style.background =
                "#c8ccd0";
            ui.launcherMeta.textContent = "Paused from the extension popup.";
        }

        if (settings.enabled) {
            ui.launcherMeta.textContent = `${formatNumber(state.chips)} chips | next in ${state.nextInterruptionCountdown} post${state.nextInterruptionCountdown === 1 ? "" : "s"}`;
        }
    }

    function adjustChips(delta) {
        state.chips += delta;
        if (state.chips < 0) {
            state.chips = 0;
        }

        updateUi();
        queueStateSave();
    }

    function ensureChips(required) {
        if (state.chips >= required) {
            return;
        }

        const bailout = 900;
        state.chips += bailout;
        state.attentionDebt += bailout;
        appendLog(
            `Gamebleit issued a ${formatNumber(bailout)} karma-credit bailout.`,
        );
        showToast(
            "Gamebleit extended a karma-credit bailout. Disturbingly generous.",
        );
        updateUi();
        queueStateSave();
    }

    function appendLog(message) {
        showToast(message);
    }

    function showToast(message) {
        ui.toast.textContent = message;
        ui.toast.classList.add("visible");

        if (toastTimer) {
            window.clearTimeout(toastTimer);
        }

        toastTimer = window.setTimeout(() => {
            ui.toast.classList.remove("visible");
        }, 2600);
    }

    function handleStorageChange(changes, areaName) {
        if (areaName !== "local") {
            return;
        }

        if (changes[STORAGE_KEYS.settings]?.newValue) {
            settings = normalizeSettings(
                changes[STORAGE_KEYS.settings].newValue,
            );

            if (!settings.enabled && overlayOpen) {
                currentGame = null;
                overlayOpen = false;
                ui.overlay.classList.add("gs-hidden");
                document.documentElement.style.overflow = "";
                document.body.style.overflow = "";
            }

            if (!Number.isFinite(state.nextInterruptionCountdown)) {
                state.nextInterruptionCountdown = randomInterval();
            }

            scheduleThemeRefresh();
            observeThemeTargets();
            updateUi();
            scanPosts();
        }

        if (changes[STORAGE_KEYS.state]?.newValue) {
            state = normalizeState(changes[STORAGE_KEYS.state].newValue);
            if (!Number.isFinite(state.nextInterruptionCountdown)) {
                state.nextInterruptionCountdown = randomInterval();
            }
            scheduleThemeRefresh();
            updateUi();
        }
    }

    function observeThemeTargets() {
        if (!themeObserver) {
            return;
        }

        themeObserver.disconnect();
        [
            document.documentElement,
            document.body,
            document.querySelector("shreddit-app"),
        ]
            .filter(Boolean)
            .forEach((element) => {
                themeObserver.observe(element, {
                    attributes: true,
                    attributeFilter: ["class", "style", "data-theme", "theme"],
                });
            });
    }

    function scheduleThemeRefresh() {
        if (themeTimer) {
            window.clearTimeout(themeTimer);
        }

        themeTimer = window.setTimeout(() => {
            applyTheme(detectTheme());
        }, 60);
    }

    function detectTheme() {
        const attrTheme = findThemeAttribute();
        if (attrTheme) {
            return attrTheme;
        }

        const classTheme = findThemeClass();
        if (classTheme) {
            return classTheme;
        }

        const computedTheme = detectThemeFromComputedStyles();
        if (computedTheme) {
            return computedTheme;
        }

        return window.matchMedia("(prefers-color-scheme: dark)").matches
            ? "dark"
            : "light";
    }

    function applyTheme(theme) {
        if (!ui) {
            return;
        }

        currentTheme = theme === "dark" ? "dark" : "light";
        ui.shadowRoot
            .querySelector(".gs-shell")
            ?.setAttribute("data-theme", currentTheme);
    }

    function findThemeAttribute() {
        const candidates = [
            document.documentElement,
            document.body,
            document.querySelector("shreddit-app"),
        ].filter(Boolean);

        for (const element of candidates) {
            const value = [
                element.getAttribute("data-theme"),
                element.getAttribute("theme"),
                element.getAttribute("color-mode"),
                element.dataset?.theme,
            ].find(Boolean);

            if (!value) {
                continue;
            }

            const normalized = String(value).toLowerCase();
            if (normalized.includes("dark") || normalized.includes("night")) {
                return "dark";
            }

            if (normalized.includes("light")) {
                return "light";
            }
        }

        return null;
    }

    function findThemeClass() {
        const candidates = [
            document.documentElement,
            document.body,
            document.querySelector("shreddit-app"),
        ].filter(Boolean);

        for (const element of candidates) {
            const tokens = [...(element.classList || [])].map((token) =>
                token.toLowerCase(),
            );
            if (
                tokens.some(
                    (token) =>
                        token.includes("dark") || token.includes("night"),
                )
            ) {
                return "dark";
            }

            if (tokens.some((token) => token.includes("light"))) {
                return "light";
            }
        }

        return null;
    }

    function detectThemeFromComputedStyles() {
        const candidates = [
            document.querySelector("shreddit-app"),
            document.body,
            document.documentElement,
        ].filter(Boolean);

        for (const element of candidates) {
            const styles = window.getComputedStyle(element);
            const colorScheme = styles.colorScheme;

            if (colorScheme === "dark") {
                return "dark";
            }

            if (colorScheme === "light") {
                return "light";
            }

            const rgb = parseRgb(styles.backgroundColor);
            if (!rgb) {
                continue;
            }

            return getRelativeLuminance(rgb.r, rgb.g, rgb.b) < 0.36
                ? "dark"
                : "light";
        }

        return null;
    }

    function parseRgb(colorValue) {
        if (!colorValue) {
            return null;
        }

        const match = colorValue.match(
            /rgba?\(([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/i,
        );
        if (!match) {
            return null;
        }

        return {
            r: Number(match[1]),
            g: Number(match[2]),
            b: Number(match[3]),
        };
    }

    function getRelativeLuminance(r, g, b) {
        const channels = [r, g, b].map((value) => {
            const normalized = value / 255;
            return normalized <= 0.03928
                ? normalized / 12.92
                : ((normalized + 0.055) / 1.055) ** 2.4;
        });

        return (
            channels[0] * 0.2126 + channels[1] * 0.7152 + channels[2] * 0.0722
        );
    }

    function normalizeSettings(nextSettings) {
        const merged = { ...DEFAULT_SETTINGS, ...(nextSettings || {}) };
        const minInterval = clampInteger(
            merged.minInterval,
            1,
            10,
            DEFAULT_SETTINGS.minInterval,
        );
        const maxInterval = clampInteger(
            merged.maxInterval,
            1,
            10,
            DEFAULT_SETTINGS.maxInterval,
        );

        return {
            enabled: Boolean(merged.enabled),
            minInterval: Math.min(minInterval, maxInterval),
            maxInterval: Math.max(minInterval, maxInterval),
        };
    }

    function normalizeState(nextState) {
        return {
            ...DEFAULT_STATE,
            ...(nextState || {}),
        };
    }

    function resolveCurrentGame(message, tone) {
        if (!currentGame) {
            return;
        }

        if (settings.lockoutEnabled && state.chips <= 0) {
            engageSiteLock(
                "Your bankroll hit zero. Reddit is locked for a cooldown.",
            );
            return;
        }

        currentGame.locked = false;
        currentGame.waitingForWin = false;
        disableResolvedGameControls();
        ui.overlayStatus.textContent = message;
        setContinueButtonState({ visible: true, enabled: true });
        updateUi();
        queueStateSave();
        revealContinueButton();
        playOutcomeTone(tone);
    }

    function handleNonWinningAttempt(message, tone, retryMessage) {
        if (settings.lockoutEnabled && state.chips <= 0) {
            engageSiteLock(
                "You ran out of chips before earning a winning result.",
            );
            return;
        }

        currentGame.locked = true;
        currentGame.waitingForWin = true;
        setContinueButtonState({ visible: true, enabled: false });
        ui.overlayStatus.textContent = `${message} ${retryMessage}`;
        updateUi();
        queueStateSave();
        playOutcomeTone(tone);
        showToast(retryMessage);
    }

    function playOutcomeTone(tone) {
        if (tone === "win") {
            playWinSound();
        } else if (tone === "neutral") {
            playNeutralSound();
        } else {
            playLossSound();
        }
    }

    function playSlotsSpinSound() {
        playSequence([
            {
                at: 0.0,
                frequency: 320,
                duration: 0.04,
                type: "square",
                gain: 0.018,
            },
            {
                at: 0.08,
                frequency: 390,
                duration: 0.04,
                type: "square",
                gain: 0.02,
            },
            {
                at: 0.16,
                frequency: 455,
                duration: 0.04,
                type: "square",
                gain: 0.022,
            },
            {
                at: 0.26,
                frequency: 520,
                duration: 0.05,
                type: "triangle",
                gain: 0.024,
            },
            {
                at: 0.38,
                frequency: 610,
                duration: 0.05,
                type: "triangle",
                gain: 0.022,
            },
            {
                at: 0.52,
                frequency: 520,
                duration: 0.05,
                type: "square",
                gain: 0.02,
            },
            {
                at: 0.68,
                frequency: 455,
                duration: 0.05,
                type: "square",
                gain: 0.018,
            },
        ]);
    }

    function playRouletteRollSound() {
        playSequence([
            {
                at: 0.0,
                frequency: 250,
                duration: 0.028,
                type: "triangle",
                gain: 0.015,
            },
            {
                at: 0.12,
                frequency: 285,
                duration: 0.028,
                type: "triangle",
                gain: 0.015,
            },
            {
                at: 0.24,
                frequency: 320,
                duration: 0.028,
                type: "triangle",
                gain: 0.016,
            },
            {
                at: 0.38,
                frequency: 355,
                duration: 0.028,
                type: "triangle",
                gain: 0.016,
            },
            {
                at: 0.54,
                frequency: 390,
                duration: 0.03,
                type: "triangle",
                gain: 0.017,
            },
            {
                at: 0.74,
                frequency: 430,
                duration: 0.03,
                type: "square",
                gain: 0.017,
            },
            {
                at: 0.98,
                frequency: 470,
                duration: 0.03,
                type: "square",
                gain: 0.018,
            },
            {
                at: 1.28,
                frequency: 510,
                duration: 0.034,
                type: "square",
                gain: 0.018,
            },
            {
                at: 1.64,
                frequency: 550,
                duration: 0.034,
                type: "square",
                gain: 0.019,
            },
            {
                at: 2.05,
                frequency: 590,
                duration: 0.038,
                type: "square",
                gain: 0.019,
            },
            {
                at: 2.48,
                frequency: 520,
                duration: 0.042,
                type: "triangle",
                gain: 0.018,
            },
            {
                at: 2.88,
                frequency: 430,
                duration: 0.05,
                type: "triangle",
                gain: 0.016,
            },
        ]);
    }

    function playWinSound() {
        playSequence([
            {
                at: 0.0,
                frequency: 420,
                duration: 0.09,
                type: "triangle",
                gain: 0.024,
            },
            {
                at: 0.09,
                frequency: 560,
                duration: 0.09,
                type: "triangle",
                gain: 0.026,
            },
            {
                at: 0.18,
                frequency: 700,
                duration: 0.11,
                type: "triangle",
                gain: 0.028,
            },
            {
                at: 0.31,
                frequency: 920,
                duration: 0.16,
                type: "sine",
                gain: 0.03,
            },
        ]);
    }

    function playNeutralSound() {
        playSequence([
            {
                at: 0.0,
                frequency: 420,
                duration: 0.08,
                type: "triangle",
                gain: 0.02,
            },
            {
                at: 0.12,
                frequency: 500,
                duration: 0.08,
                type: "triangle",
                gain: 0.018,
            },
        ]);
    }

    function playLossSound() {
        playSequence([
            {
                at: 0.0,
                frequency: 320,
                duration: 0.09,
                type: "sawtooth",
                gain: 0.022,
            },
            {
                at: 0.1,
                frequency: 240,
                duration: 0.11,
                type: "sawtooth",
                gain: 0.026,
            },
            {
                at: 0.23,
                frequency: 160,
                duration: 0.16,
                type: "triangle",
                gain: 0.022,
            },
        ]);
    }

    function playSequence(steps) {
        if (!audioReady || !audioContext) {
            return;
        }

        steps.forEach((step) => {
            window.setTimeout(
                () => {
                    playTone(
                        step.frequency,
                        step.duration,
                        step.type,
                        step.gain,
                    );
                },
                Math.round(step.at * 1000),
            );
        });
    }

    function updateUi() {
        if (!ui) {
            return;
        }

        applyTheme(currentTheme);
        ui.overlayChips.textContent = formatNumber(state.chips);
        ui.postsPill.textContent = `${formatNumber(state.postsConsumed)} posts seen`;
        ui.streakPill.textContent = `Best streak: ${formatNumber(state.highestStreak)}`;
        ui.housePill.textContent = `House edge: ${state.houseEdge}%`;

        if (!settings.enabled) {
            ui.launcher.querySelector(".gs-launcher-dot").style.background =
                "#c8ccd0";
            ui.launcherMeta.textContent = "Paused from the extension popup.";
            return;
        }

        if (isSiteLocked()) {
            ui.launcher.querySelector(".gs-launcher-dot").style.background =
                "#ff4500";
            ui.launcherMeta.textContent = `Reddit locked until ${formatUnlockTime(state.siteLockedUntil)}`;
            return;
        }

        ui.launcher.querySelector(".gs-launcher-dot").style.background =
            "#46a758";
        ui.launcherMeta.textContent = `${formatNumber(state.chips)} chips | next in ${state.nextInterruptionCountdown} post${state.nextInterruptionCountdown === 1 ? "" : "s"}`;
    }

    function ensureChips(required) {
        if (state.chips >= required) {
            return true;
        }

        if (
            engageSiteLock(
                "You ran out of karma chips and the site is now in cooldown.",
            )
        ) {
            return false;
        }

        const bailout = 900;
        state.chips += bailout;
        state.attentionDebt += bailout;
        appendLog(
            `Gamebleit issued a ${formatNumber(bailout)} karma-credit bailout.`,
        );
        showToast(
            "Gamebleit extended a karma-credit bailout. Disturbingly generous.",
        );
        updateUi();
        queueStateSave();
        return true;
    }

    function handleStorageChange(changes, areaName) {
        if (areaName !== "local") {
            return;
        }

        if (changes[STORAGE_KEYS.settings]?.newValue) {
            settings = normalizeSettings(
                changes[STORAGE_KEYS.settings].newValue,
            );

            if (
                !settings.enabled &&
                overlayOpen &&
                currentGame?.kind !== "lockout"
            ) {
                hideOverlayShell();
            }

            if (
                !settings.requireWinToContinue &&
                overlayOpen &&
                currentGame?.waitingForWin
            ) {
                currentGame.locked = false;
                currentGame.waitingForWin = false;
                if (currentBlackjack?.mustReplay) {
                    currentBlackjack.mustReplay = false;
                    ui.gameMount.innerHTML = renderBlackjack();
                }
                if (currentScratch?.mustReplay) {
                    currentScratch.mustReplay = false;
                    ui.gameMount.innerHTML = renderScratchGame();
                }
                disableResolvedGameControls();
                ui.overlayStatus.textContent =
                    "Win requirement disabled. You can return to Reddit.";
                setContinueButtonState({ visible: true, enabled: true });
                revealContinueButton();
            }

            if (!Number.isFinite(state.nextInterruptionCountdown)) {
                state.nextInterruptionCountdown = randomInterval();
            }

            scheduleThemeRefresh();
            observeThemeTargets();
            syncSiteLockState();
            updateUi();
            scanPosts();
        }

        if (changes[STORAGE_KEYS.state]?.newValue) {
            state = normalizeState(changes[STORAGE_KEYS.state].newValue);
            if (!Number.isFinite(state.nextInterruptionCountdown)) {
                state.nextInterruptionCountdown = randomInterval();
            }
            scheduleThemeRefresh();
            syncSiteLockState();
            updateUi();
        }
    }

    function normalizeSettings(nextSettings) {
        const merged = { ...DEFAULT_SETTINGS, ...(nextSettings || {}) };
        const minInterval = clampInteger(
            merged.minInterval,
            1,
            POST_INTERVAL_MAX,
            DEFAULT_SETTINGS.minInterval,
        );
        const maxInterval = clampInteger(
            merged.maxInterval,
            1,
            POST_INTERVAL_MAX,
            DEFAULT_SETTINGS.maxInterval,
        );

        return {
            enabled: Boolean(merged.enabled),
            minInterval: Math.min(minInterval, maxInterval),
            maxInterval: Math.max(minInterval, maxInterval),
            requireWinToContinue: Boolean(merged.requireWinToContinue),
            lockoutEnabled: Boolean(merged.lockoutEnabled),
            lockoutDurationMinutes: clampInteger(
                merged.lockoutDurationMinutes,
                1,
                LOCKOUT_DURATION_MAX_MINUTES,
                DEFAULT_SETTINGS.lockoutDurationMinutes,
            ),
        };
    }

    function normalizeState(nextState) {
        const normalized = {
            ...DEFAULT_STATE,
            ...(nextState || {}),
        };

        normalized.siteLockedUntil = Number.isFinite(
            Number(normalized.siteLockedUntil),
        )
            ? Number(normalized.siteLockedUntil)
            : null;
        normalized.siteLockReason =
            typeof normalized.siteLockReason === "string"
                ? normalized.siteLockReason
                : "";
        return normalized;
    }

    function formatUnlockTime(timestamp) {
        if (!Number.isFinite(timestamp)) {
            return "soon";
        }

        return new Date(timestamp).toLocaleTimeString([], {
            hour: "numeric",
            minute: "2-digit",
        });
    }

    function queueStateSave() {
        if (saveTimer) {
            window.clearTimeout(saveTimer);
        }

        saveTimer = window.setTimeout(() => {
            storageSet({ [STORAGE_KEYS.state]: state }).catch(() => {});
        }, 140);
    }

    function randomInterval() {
        return randomInt(settings.minInterval, settings.maxInterval);
    }

    function drawCard() {
        return {
            rank: cardRanks[randomInt(0, cardRanks.length - 1)],
            suit: cardSuits[randomInt(0, cardSuits.length - 1)],
        };
    }

    function renderHand(cards, hideSecondCard) {
        return cards
            .map((card, index) => {
                if (hideSecondCard && index === 1) {
                    return `
            <div class="gs-card-face back">
              <span class="gs-card-rank">?</span>
              <span class="gs-card-suit">?</span>
            </div>
          `;
                }

                return `
          <div class="gs-card-face">
            <span class="gs-card-rank">${card.rank}</span>
            <span class="gs-card-suit">${card.suit}</span>
          </div>
        `;
            })
            .join("");
    }

    function scoreHand(cards) {
        let total = 0;
        let aces = 0;

        cards.forEach((card) => {
            if (card.rank === "A") {
                total += 11;
                aces += 1;
            } else if (["J", "Q", "K"].includes(card.rank)) {
                total += 10;
            } else {
                total += Number(card.rank);
            }
        });

        while (total > 21 && aces > 0) {
            total -= 10;
            aces -= 1;
        }

        return total;
    }

    function initAudio() {
        try {
            audioContext = new window.AudioContext();
            audioReady = true;
        } catch (error) {
            audioReady = false;
        }
    }

    function playTone(frequency, duration, type, gainValue) {
        if (!audioReady || !audioContext) {
            return;
        }

        if (audioContext.state === "suspended") {
            audioContext.resume().catch(() => {});
        }

        const oscillator = audioContext.createOscillator();
        const gain = audioContext.createGain();
        const now = audioContext.currentTime;

        oscillator.type = type;
        oscillator.frequency.setValueAtTime(frequency, now);

        gain.gain.setValueAtTime(0.0001, now);
        gain.gain.exponentialRampToValueAtTime(gainValue, now + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);

        oscillator.connect(gain);
        gain.connect(audioContext.destination);
        oscillator.start(now);
        oscillator.stop(now + duration);
    }

    function clampInteger(value, min, max, fallback) {
        const parsed = Number.parseInt(value, 10);
        if (!Number.isFinite(parsed)) {
            return fallback;
        }

        return Math.max(min, Math.min(max, parsed));
    }

    function formatNumber(value) {
        return Number(value || 0).toLocaleString();
    }

    function randomInt(min, max) {
        return Math.floor(Math.random() * (max - min + 1)) + min;
    }

    function storageGet(defaults) {
        return new Promise((resolve, reject) => {
            chrome.storage.local.get(defaults, (result) => {
                if (chrome.runtime.lastError) {
                    reject(chrome.runtime.lastError);
                    return;
                }

                resolve(result);
            });
        });
    }

    function storageSet(payload) {
        return new Promise((resolve, reject) => {
            chrome.storage.local.set(payload, () => {
                if (chrome.runtime.lastError) {
                    reject(chrome.runtime.lastError);
                    return;
                }

                resolve();
            });
        });
    }
})();
