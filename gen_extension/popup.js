(function () {
  const STORAGE_KEYS = {
    settings: "gambleSlopRedditSettings",
    state: "gambleSlopRedditState"
  };

  const DEFAULT_SETTINGS = {
    enabled: true,
    minInterval: 3,
    maxInterval: 5
  };

  const DEFAULT_STATE = {
    chips: 1200,
    postsConsumed: 0,
    interruptions: 0,
    highestStreak: 0
  };

  const elements = {
    enabledToggle: document.getElementById("enabledToggle"),
    minInterval: document.getElementById("minInterval"),
    maxInterval: document.getElementById("maxInterval"),
    saveButton: document.getElementById("saveButton"),
    resetButton: document.getElementById("resetButton"),
    postsValue: document.getElementById("postsValue"),
    chipsValue: document.getElementById("chipsValue"),
    interruptionsValue: document.getElementById("interruptionsValue"),
    streakValue: document.getElementById("streakValue"),
    statusText: document.getElementById("statusText")
  };

  initialize();

  async function initialize() {
    const stored = await storageGet({
      [STORAGE_KEYS.settings]: DEFAULT_SETTINGS,
      [STORAGE_KEYS.state]: DEFAULT_STATE
    });

    const settings = normalizeSettings(stored[STORAGE_KEYS.settings]);
    const state = normalizeState(stored[STORAGE_KEYS.state]);

    elements.enabledToggle.checked = settings.enabled;
    elements.minInterval.value = String(settings.minInterval);
    elements.maxInterval.value = String(settings.maxInterval);
    renderState(state);

    elements.saveButton.addEventListener("click", saveSettings);
    elements.resetButton.addEventListener("click", resetStats);
    chrome.storage.onChanged.addListener(handleStorageChange);
  }

  async function saveSettings() {
    const minInterval = clampInteger(elements.minInterval.value, 1, 10, DEFAULT_SETTINGS.minInterval);
    const maxInterval = clampInteger(elements.maxInterval.value, 1, 10, DEFAULT_SETTINGS.maxInterval);
    const normalizedMin = Math.min(minInterval, maxInterval);
    const normalizedMax = Math.max(minInterval, maxInterval);

    const settings = {
      enabled: elements.enabledToggle.checked,
      minInterval: normalizedMin,
      maxInterval: normalizedMax
    };

    elements.minInterval.value = String(normalizedMin);
    elements.maxInterval.value = String(normalizedMax);

    await storageSet({ [STORAGE_KEYS.settings]: settings });
    setStatus("Settings saved.");
  }

  async function resetStats() {
    const resetState = {
      chips: 1200,
      postsConsumed: 0,
      interruptions: 0,
      currentStreak: 0,
      highestStreak: 0,
      attentionDebt: 0,
      houseEdge: 88,
      nextInterruptionCountdown: null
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
      const settings = normalizeSettings(changes[STORAGE_KEYS.settings].newValue);
      elements.enabledToggle.checked = settings.enabled;
      elements.minInterval.value = String(settings.minInterval);
      elements.maxInterval.value = String(settings.maxInterval);
    }
  }

  function renderState(state) {
    elements.postsValue.textContent = formatNumber(state.postsConsumed);
    elements.chipsValue.textContent = formatNumber(state.chips);
    elements.interruptionsValue.textContent = formatNumber(state.interruptions);
    elements.streakValue.textContent = formatNumber(state.highestStreak);
  }

  function normalizeSettings(settings) {
    const merged = { ...DEFAULT_SETTINGS, ...(settings || {}) };
    const minInterval = clampInteger(merged.minInterval, 1, 10, DEFAULT_SETTINGS.minInterval);
    const maxInterval = clampInteger(merged.maxInterval, 1, 10, DEFAULT_SETTINGS.maxInterval);

    return {
      enabled: Boolean(merged.enabled),
      minInterval: Math.min(minInterval, maxInterval),
      maxInterval: Math.max(minInterval, maxInterval)
    };
  }

  function normalizeState(state) {
    return { ...DEFAULT_STATE, ...(state || {}) };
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
