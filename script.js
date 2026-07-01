const AUDIO_PATHS = {
  open: ["assets/audio/open.wav", "assets/audio/open.mp3"],
  closed: ["assets/audio/closed.wav", "assets/audio/closed.mp3"],
};
const KEYBOARD_RELEASE_SETTLE_MS = 64;
const DIAGNOSTIC_LIMIT = 80;

const instrument = document.querySelector(".instrument");
const hitPad = document.querySelector(".hit-pad");
const pedalPad = document.querySelector(".pedal-pad");

let audioContext = null;
let audioLoadPromise = null;
let audioReady = false;
let buffers = {
  open: null,
  closed: null,
};
let pedalPointerId = null;
let isPedalDown = false;
let openStopVersion = 0;
let cymbalHitVersion = 0;
const activeOpenSources = new Set();
const activePedalKeys = new Set();
const activeMousePedalButtons = new Set();
const diagnostics = [];

window.__HI_HAT_DIAGNOSTICS__ = diagnostics;

audioLoadPromise = startAudioLoad();
audioLoadPromise.catch(() => {});

hitPad.addEventListener("pointerdown", handleCymbalPointerDown);
pedalPad.addEventListener("pointerdown", handlePedalPointerDown);
pedalPad.addEventListener("pointerup", handlePedalPointerEnd);
pedalPad.addEventListener("pointercancel", handlePedalPointerEnd);
pedalPad.addEventListener("lostpointercapture", handlePedalPointerEnd);
document.addEventListener("pointerdown", handleMousePointerDown, { capture: true });
document.addEventListener("pointerup", handleGlobalPointerEnd, { capture: true });
document.addEventListener("pointercancel", handleGlobalPointerEnd, { capture: true });
document.addEventListener("lostpointercapture", handleGlobalPointerEnd, { capture: true });
document.addEventListener("contextmenu", handleContextMenu);
document.addEventListener("wheel", handleWheel, { passive: false });
document.addEventListener("auxclick", handleAuxClick, { capture: true });
document.addEventListener("keydown", handleKeyDown);
document.addEventListener("keyup", handleKeyUp);
window.addEventListener("blur", resetAllInputs);
window.addEventListener("pagehide", resetAllInputs);

document.addEventListener("visibilitychange", () => {
  if (document.hidden) {
    resetAllInputs();
  }
});

function startAudioLoad() {
  audioReady = false;
  logDiagnostic("audio-load-start");
  return loadAudio().catch((error) => {
    audioLoadPromise = null;
    audioReady = false;
    logDiagnostic("audio-load-error", { message: error.message });
    throw error;
  });
}

async function loadAudio() {
  const context = getAudioContext();
  const entries = await Promise.all(
    Object.entries(AUDIO_PATHS).map(async ([key, paths]) => [key, await loadFirstAvailableAudio(context, paths)]),
  );

  buffers = Object.fromEntries(entries);
  audioReady = true;
  logDiagnostic("audio-load-ready");
  return buffers;
}

async function loadFirstAvailableAudio(context, paths) {
  let lastError = null;

  for (const path of paths) {
    try {
      const response = await fetch(path);
      if (!response.ok) {
        throw new Error(`Audio load failed: ${path}`);
      }

      const arrayBuffer = await response.arrayBuffer();
      return await context.decodeAudioData(arrayBuffer);
    } catch (error) {
      lastError = error;
    }
  }

  throw lastError;
}

function getAudioContext() {
  if (!audioContext) {
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    try {
      audioContext = new AudioContextClass({ latencyHint: "interactive" });
    } catch {
      audioContext = new AudioContextClass();
    }
  }

  return audioContext;
}

async function ensureAudioReady() {
  const context = getAudioContext();

  if (context.state !== "running") {
    await context.resume();
    logDiagnostic("audio-context-resume", { state: context.state });
  }

  if (!audioLoadPromise) {
    audioLoadPromise = startAudioLoad();
  }

  return audioLoadPromise;
}

function handleCymbalPointerDown(event) {
  if (isMouseEvent(event)) {
    return;
  }

  event.preventDefault();
  playCymbalHit();
}

function handlePedalPointerDown(event) {
  if (isMouseEvent(event)) {
    return;
  }

  event.preventDefault();

  if (pedalPointerId !== null) {
    return;
  }

  const wasPedalDown = isPedalInputActive();
  pedalPointerId = event.pointerId;
  pedalPad.setPointerCapture(event.pointerId);
  syncPedalState();
  logDiagnostic("touch-pedal-down", getPointerDiagnostic(event));

  if (!wasPedalDown) {
    cymbalHitVersion += 1;
    stopOpenSounds();
    playSound("closed");
  }
}

function handlePedalPointerEnd(event) {
  if (event.pointerId !== pedalPointerId) {
    return;
  }

  releasePedalPointer();
  syncPedalState();
  logDiagnostic("touch-pedal-up", getPointerDiagnostic(event));
}

function handleMousePointerDown(event) {
  if (!isMouseEvent(event)) {
    return;
  }

  blockMousePerformanceInput(event);

  if (!isMousePedalButton(event.button)) {
    return;
  }

  const wasPedalDown = isPedalInputActive();
  activeMousePedalButtons.add(event.button);
  syncPedalState();
  logDiagnostic("mouse-pedal-down", getPointerDiagnostic(event));

  if (!wasPedalDown) {
    cymbalHitVersion += 1;
    stopOpenSounds();
    playSound("closed");
  }
}

function handleGlobalPointerEnd(event) {
  if (isMouseEvent(event)) {
    blockMousePerformanceInput(event);
    handleMousePointerEnd(event);
    return;
  }

  handlePedalPointerEnd(event);
}

function handleMousePointerEnd(event) {
  if (!isMousePedalButton(event.button)) {
    return;
  }

  if (!activeMousePedalButtons.delete(event.button)) {
    return;
  }

  syncPedalState();
  logDiagnostic("mouse-pedal-up", getPointerDiagnostic(event));
}

function handleContextMenu(event) {
  event.preventDefault();
}

function handleWheel(event) {
  event.preventDefault();
}

function handleAuxClick(event) {
  blockMousePerformanceInput(event);
}

function handleKeyDown(event) {
  if (shouldIgnoreKeyboardEvent(event) || activePedalKeys.has(event.code)) {
    return;
  }

  const wasPedalDown = isPedalInputActive();
  activePedalKeys.add(event.code);
  syncPedalState();
  logDiagnostic("key-pedal-down", { code: event.code });

  if (!wasPedalDown) {
    cymbalHitVersion += 1;
    stopOpenSounds();
    playSound("closed");
  }
}

function handleKeyUp(event) {
  if (!activePedalKeys.delete(event.code)) {
    return;
  }

  syncPedalState();
  logDiagnostic("key-pedal-up", { code: event.code });
}

function syncPedalState() {
  const shouldBePedalDown = isPedalInputActive();
  if (shouldBePedalDown === isPedalDown) {
    return;
  }

  isPedalDown = shouldBePedalDown;
  instrument.classList.toggle("is-closed", shouldBePedalDown);
}

function releasePedalPointer() {
  if (pedalPointerId !== null && pedalPad.hasPointerCapture(pedalPointerId)) {
    pedalPad.releasePointerCapture(pedalPointerId);
  }

  pedalPointerId = null;
}

function isPedalInputActive() {
  return pedalPointerId !== null || activePedalKeys.size > 0 || activeMousePedalButtons.size > 0;
}

function playCymbalHit() {
  cymbalHitVersion += 1;
  const hitVersion = cymbalHitVersion;

  if (pedalPointerId !== null || activeMousePedalButtons.size > 0) {
    playSound("closed");
    return;
  }

  if (activePedalKeys.size === 0) {
    playSound("open");
    return;
  }

  window.setTimeout(() => {
    if (hitVersion !== cymbalHitVersion) {
      return;
    }

    playSound(isPedalInputActive() ? "closed" : "open");
  }, KEYBOARD_RELEASE_SETTLE_MS);
}

function shouldIgnoreKeyboardEvent(event) {
  return event.metaKey || event.ctrlKey || event.altKey;
}

function isMouseEvent(event) {
  return event.pointerType === "mouse" || event.type === "wheel";
}

function isMousePedalButton(button) {
  return button === 0 || button === 2;
}

function blockMousePerformanceInput(event) {
  event.preventDefault();
  event.stopPropagation();
}

function resetAllInputs() {
  logDiagnostic("reset-inputs");
  cymbalHitVersion += 1;
  releasePedalPointer();
  activePedalKeys.clear();
  activeMousePedalButtons.clear();
  syncPedalState();
  stopOpenSounds();
}

function getPointerDiagnostic(event) {
  return {
    pointerId: event.pointerId,
    pointerType: event.pointerType,
    button: event.button,
    buttons: event.buttons,
  };
}

function logDiagnostic(type, details = {}) {
  diagnostics.push({
    type,
    time: Math.round(performance.now()),
    pedalPointerId,
    activeKeys: activePedalKeys.size,
    activeMouseButtons: Array.from(activeMousePedalButtons),
    isPedalDown,
    audioState: audioContext ? audioContext.state : "none",
    ...details,
  });

  if (diagnostics.length > DIAGNOSTIC_LIMIT) {
    diagnostics.splice(0, diagnostics.length - DIAGNOSTIC_LIMIT);
  }
}

function playSound(kind) {
  const requestedOpenStopVersion = openStopVersion;

  if (audioReady && audioContext && audioContext.state === "running") {
    startSound(kind, requestedOpenStopVersion);
    return;
  }

  ensureAudioReady()
    .then(() => startSound(kind, requestedOpenStopVersion))
    .catch((error) => {
      logDiagnostic("sound-error", { kind, message: error.message });
      console.error(error);
    });
}

function startSound(kind, requestedOpenStopVersion) {
  const buffer = buffers[kind];
  if (!buffer || !audioContext) {
    logDiagnostic("sound-skip-not-ready", { kind });
    return;
  }

  if (kind === "open" && requestedOpenStopVersion !== openStopVersion) {
    logDiagnostic("sound-skip-stale-open");
    return;
  }

  const source = audioContext.createBufferSource();
  source.buffer = buffer;
  source.connect(audioContext.destination);

  if (kind === "open") {
    activeOpenSources.add(source);
    source.addEventListener("ended", () => {
      activeOpenSources.delete(source);
    }, { once: true });
  }

  source.start(0);
  logDiagnostic("sound-start", { kind, audioState: audioContext.state });
}

function stopOpenSounds() {
  openStopVersion += 1;

  activeOpenSources.forEach((source) => {
    try {
      source.stop();
    } catch {
      // The source may already have ended between scheduling and stopping.
    }
  });

  activeOpenSources.clear();
}
