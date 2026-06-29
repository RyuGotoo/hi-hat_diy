const AUDIO_PATHS = {
  open: ["assets/audio/open.wav", "assets/audio/open.mp3"],
  closed: ["assets/audio/closed.wav", "assets/audio/closed.mp3"],
};
const KEYBOARD_RELEASE_SETTLE_MS = 32;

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

audioLoadPromise = loadAudio();

hitPad.addEventListener("pointerdown", handleCymbalPointerDown);
pedalPad.addEventListener("pointerdown", handlePedalPointerDown);
pedalPad.addEventListener("pointerup", handlePedalPointerEnd);
pedalPad.addEventListener("pointercancel", handlePedalPointerEnd);
pedalPad.addEventListener("lostpointercapture", handlePedalPointerEnd);
document.addEventListener("keydown", handleKeyDown);
document.addEventListener("keyup", handleKeyUp);

document.addEventListener("visibilitychange", () => {
  if (document.hidden) {
    cymbalHitVersion += 1;
    releasePedalPointer();
    activePedalKeys.clear();
    syncPedalState();
    stopOpenSounds();
  }
});

async function loadAudio() {
  const context = getAudioContext();
  const entries = await Promise.all(
    Object.entries(AUDIO_PATHS).map(async ([key, paths]) => [key, await loadFirstAvailableAudio(context, paths)]),
  );

  buffers = Object.fromEntries(entries);
  audioReady = true;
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

  if (context.state === "suspended") {
    await context.resume();
  }

  if (!audioLoadPromise) {
    audioLoadPromise = loadAudio();
  }

  return audioLoadPromise;
}

function handleCymbalPointerDown(event) {
  event.preventDefault();
  playCymbalHit();
}

function handlePedalPointerDown(event) {
  event.preventDefault();

  if (pedalPointerId !== null) {
    return;
  }

  const wasPedalDown = isPedalInputActive();
  pedalPointerId = event.pointerId;
  pedalPad.setPointerCapture(event.pointerId);
  syncPedalState();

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
}

function handleKeyDown(event) {
  if (shouldIgnoreKeyboardEvent(event) || activePedalKeys.has(event.code)) {
    return;
  }

  const wasPedalDown = isPedalInputActive();
  activePedalKeys.add(event.code);
  syncPedalState();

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
  return pedalPointerId !== null || activePedalKeys.size > 0;
}

function playCymbalHit() {
  cymbalHitVersion += 1;
  const hitVersion = cymbalHitVersion;

  if (pedalPointerId !== null) {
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

function playSound(kind) {
  const requestedOpenStopVersion = openStopVersion;

  if (audioReady && audioContext && audioContext.state === "running") {
    startSound(kind, requestedOpenStopVersion);
    return;
  }

  ensureAudioReady()
    .then(() => startSound(kind, requestedOpenStopVersion))
    .catch((error) => console.error(error));
}

function startSound(kind, requestedOpenStopVersion) {
  const buffer = buffers[kind];
  if (!buffer || !audioContext) {
    return;
  }

  if (kind === "open" && requestedOpenStopVersion !== openStopVersion) {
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
