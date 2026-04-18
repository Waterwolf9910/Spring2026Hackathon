(function () {
  const STORAGE_KEYS = {
    settings: "gambleitRedditSettings",
    state: "gambleitRedditState"
  };

  const POST_INTERVAL_MAX = 100;
  const LOCKOUT_DURATION_MAX_MINUTES = 1440;

  const DEFAULT_SETTINGS = {
    enabled: true,
    minInterval: 3,
    maxInterval: 5,
    requireWinToContinue: false,
    lockoutEnabled: false,
    lockoutDurationMinutes: 60
  };

  const DEFAULT_STATE = {
    chips: 1200,
    postsConsumed: 0,
    interruptions: 0,
    highestStreak: 0,
    currentStreak: 0,
    attentionDebt: 0,
    houseEdge: 88,
    nextInterruptionCountdown: null,
    siteLockedUntil: null,
    siteLockReason: ""
  };

  const elements = {
    enabledToggle: document.getElementById("enabledToggle"),
    minInterval: document.getElementById("minInterval"),
    maxInterval: document.getElementById("maxInterval"),
    requireWinToggle: document.getElementById("requireWinToggle"),
    lockoutToggle: document.getElementById("lockoutToggle"),
    lockDurationMinutes: document.getElementById("lockDurationMinutes"),
    saveButton: document.getElementById("saveButton"),
    resetButton: document.getElementById("resetButton"),
    postsValue: document.getElementById("postsValue"),
    chipsValue: document.getElementById("chipsValue"),
    interruptionsValue: document.getElementById("interruptionsValue"),
    streakValue: document.getElementById("streakValue"),
    lockValue: document.getElementById("lockValue"),
    statusText: document.getElementById("statusText")
  };
  let currentSettings = DEFAULT_SETTINGS;

  initialize();

  async function initialize() {
    const stored = await storageGet({
      [STORAGE_KEYS.settings]: DEFAULT_SETTINGS,
      [STORAGE_KEYS.state]: DEFAULT_STATE
    });

    const settings = normalizeSettings(stored[STORAGE_KEYS.settings]);
    const state = normalizeState(stored[STORAGE_KEYS.state]);

    renderSettings(settings);
    renderState(state);

    [
      elements.enabledToggle,
      elements.requireWinToggle,
      elements.lockoutToggle,
      elements.minInterval,
      elements.maxInterval,
      elements.lockDurationMinutes
    ].forEach((element) => {
      element.addEventListener("change", saveSettings);
    });

    elements.lockoutToggle.addEventListener("change", syncLockDurationAvailability);
    elements.saveButton.addEventListener("click", saveSettings);
    elements.resetButton.addEventListener("click", resetStats);
    chrome.storage.onChanged.addListener(handleStorageChange);
  }

  async function saveSettings() {
    const minInterval = clampInteger(elements.minInterval.value, 1, POST_INTERVAL_MAX, DEFAULT_SETTINGS.minInterval);
    const maxInterval = clampInteger(elements.maxInterval.value, 1, POST_INTERVAL_MAX, DEFAULT_SETTINGS.maxInterval);
    const normalizedMin = Math.min(minInterval, maxInterval);
    const normalizedMax = Math.max(minInterval, maxInterval);

    const settings = normalizeSettings({
      enabled: elements.enabledToggle.checked,
      minInterval: normalizedMin,
      maxInterval: normalizedMax,
      requireWinToContinue: elements.requireWinToggle.checked,
      lockoutEnabled: elements.lockoutToggle.checked,
      lockoutDurationMinutes: elements.lockDurationMinutes.value
    });

    renderSettings(settings);
    await storageSet({ [STORAGE_KEYS.settings]: settings });
    setStatus("Settings saved.");
  }

  async function resetStats() {
    const resetState = {
      ...DEFAULT_STATE,
      chips: 1200,
      postsConsumed: 0,
      interruptions: 0,
      highestStreak: 0,
      currentStreak: 0,
      attentionDebt: 0,
      houseEdge: 88,
      nextInterruptionCountdown: null,
      siteLockedUntil: null,
      siteLockReason: ""
    };

    await storageSet({ [STORAGE_KEYS.state]: resetState });
    renderState(normalizeState(resetState));
    setStatus("Stats reset.");
  }

  function handleStorageChange(changes, areaName) {
    if (areaName !== "local") {
      return;
    }

    if (changes[STORAGE_KEYS.state]?.newValue) {
      renderState(normalizeState(changes[STORAGE_KEYS.state].newValue));
    }

    if (changes[STORAGE_KEYS.settings]?.newValue) {
      renderSettings(normalizeSettings(changes[STORAGE_KEYS.settings].newValue));
    }
  }

  function renderSettings(settings) {
    currentSettings = settings;
    elements.enabledToggle.checked = settings.enabled;
    elements.minInterval.value = String(settings.minInterval);
    elements.maxInterval.value = String(settings.maxInterval);
    elements.requireWinToggle.checked = settings.requireWinToContinue;
    elements.lockoutToggle.checked = settings.lockoutEnabled;
    elements.lockDurationMinutes.value = String(settings.lockoutDurationMinutes);
    syncLockDurationAvailability();
  }

  function renderState(state) {
    elements.postsValue.textContent = formatNumber(state.postsConsumed);
    elements.chipsValue.textContent = formatNumber(state.chips);
    elements.interruptionsValue.textContent = formatNumber(state.interruptions);
    elements.streakValue.textContent = formatNumber(state.highestStreak);
    elements.lockValue.textContent = formatLockState(state);
  }

  function syncLockDurationAvailability() {
    elements.lockDurationMinutes.disabled = false;
  }

  function formatLockState(state) {
    const lockedUntil = Number(state.siteLockedUntil);
    if (!Number.isFinite(lockedUntil) || lockedUntil <= Date.now()) {
      return currentSettings.lockoutEnabled ? "Armed" : "Off";
    }

    return `Until ${formatUnlockTime(lockedUntil)}`;
  }

  function normalizeSettings(settings) {
    const merged = { ...DEFAULT_SETTINGS, ...(settings || {}) };
    const minInterval = clampInteger(merged.minInterval, 1, POST_INTERVAL_MAX, DEFAULT_SETTINGS.minInterval);
    const maxInterval = clampInteger(merged.maxInterval, 1, POST_INTERVAL_MAX, DEFAULT_SETTINGS.maxInterval);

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
        DEFAULT_SETTINGS.lockoutDurationMinutes
      )
    };
  }

  function normalizeState(state) {
    const merged = { ...DEFAULT_STATE, ...(state || {}) };
    return {
      ...merged,
      siteLockedUntil: Number.isFinite(Number(merged.siteLockedUntil)) ? Number(merged.siteLockedUntil) : null,
      siteLockReason: typeof merged.siteLockReason === "string" ? merged.siteLockReason : ""
    };
  }

  function clampInteger(value, min, max, fallback) {
    const parsed = Number.parseInt(value, 10);
    if (!Number.isFinite(parsed)) {
      return fallback;
    }

    return Math.min(max, Math.max(min, parsed));
  }

  function formatNumber(value) {
    return Number(value || 0).toLocaleString();
  }

  function formatUnlockTime(timestamp) {
    return new Date(timestamp).toLocaleTimeString([], {
      hour: "numeric",
      minute: "2-digit"
    });
  }

  function setStatus(text) {
    elements.statusText.textContent = text;
    window.setTimeout(() => {
      if (elements.statusText.textContent === text) {
        elements.statusText.textContent = "Ready.";
      }
    }, 2200);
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
