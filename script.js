const AUDIO_PATHS = {
  open: "assets/audio/open.mp3",
  closed: "assets/audio/closed.mp3",
};

const IMAGE_PATHS = {
  cymbalOpen: "assets/images/hihat-cymbal-open.png",
  cymbalClosed: "assets/images/hihat-cymbal-closed.png",
  pedalUp: "assets/images/pedal-up.png",
  pedalDown: "assets/images/pedal-down.png",
};

const instrument = document.querySelector(".instrument");
const hitPad = document.querySelector(".hit-pad");
const pedalPad = document.querySelector(".pedal-pad");
const cymbalImage = document.querySelector(".cymbal-image");
const pedalImage = document.querySelector(".pedal-image");

let audioContext = null;
let audioLoadPromise = null;
let buffers = {
  open: null,
  closed: null,
};
let pedalPointerId = null;
let isPedalPointerDown = false;
let isPedalDown = false;
let openStopVersion = 0;
const activeOpenSources = new Set();
const activePedalKeys = new Set();

preloadImages();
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
    releasePedalPointer();
    activePedalKeys.clear();
    updatePedalState();
    stopOpenSounds();
  }
});

function preloadImages() {
  Object.values(IMAGE_PATHS).forEach((src) => {
    const image = new Image();
    image.src = src;
  });
}

async function loadAudio() {
  const context = getAudioContext();
  const entries = await Promise.all(
    Object.entries(AUDIO_PATHS).map(async ([key, path]) => {
      const response = await fetch(path);
      if (!response.ok) {
        throw new Error(`Audio load failed: ${path}`);
      }

      const arrayBuffer = await response.arrayBuffer();
      const audioBuffer = await context.decodeAudioData(arrayBuffer);
      return [key, audioBuffer];
    }),
  );

  buffers = Object.fromEntries(entries);
  return buffers;
}

function getAudioContext() {
  if (!audioContext) {
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    audioContext = new AudioContextClass();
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
  playForCurrentPedalState();
}

function handlePedalPointerDown(event) {
  event.preventDefault();

  if (pedalPointerId !== null) {
    return;
  }

  pedalPointerId = event.pointerId;
  isPedalPointerDown = true;
  pedalPad.setPointerCapture(event.pointerId);
  pressPedal();
  stopOpenSounds();
  playSound("closed");
}

function handlePedalPointerEnd(event) {
  if (event.pointerId !== pedalPointerId) {
    return;
  }

  releasePedalPointer();
  updatePedalState();
}

function handleKeyDown(event) {
  if (shouldIgnoreKeyboardEvent(event) || activePedalKeys.has(event.code)) {
    return;
  }

  activePedalKeys.add(event.code);
  const wasPedalDown = isPedalDown;
  pressPedal();

  if (!wasPedalDown) {
    stopOpenSounds();
    playSound("closed");
  }
}

function handleKeyUp(event) {
  if (!activePedalKeys.delete(event.code)) {
    return;
  }

  updatePedalState();
}

function pressPedal() {
  if (isPedalDown) {
    return;
  }

  isPedalDown = true;
  instrument.classList.add("is-closed");
  cymbalImage.src = IMAGE_PATHS.cymbalClosed;
  pedalImage.src = IMAGE_PATHS.pedalDown;
}

function releasePedalPointer() {
  if (pedalPointerId !== null && pedalPad.hasPointerCapture(pedalPointerId)) {
    pedalPad.releasePointerCapture(pedalPointerId);
  }

  pedalPointerId = null;
  isPedalPointerDown = false;
}

function updatePedalState() {
  const shouldBePedalDown = isPedalPointerDown || activePedalKeys.size > 0;

  if (shouldBePedalDown) {
    pressPedal();
    return;
  }

  releasePedal();
}

function releasePedal() {
  if (!isPedalDown) {
    return;
  }

  isPedalDown = false;
  instrument.classList.remove("is-closed");
  cymbalImage.src = IMAGE_PATHS.cymbalOpen;
  pedalImage.src = IMAGE_PATHS.pedalUp;
}

function playForCurrentPedalState() {
  if (isPedalDown) {
    playSound("closed");
    return;
  }

  playSound("open");
}

function shouldIgnoreKeyboardEvent(event) {
  return event.metaKey || event.ctrlKey || event.altKey;
}

function playSound(kind) {
  const requestedOpenStopVersion = openStopVersion;

  ensureAudioReady()
    .then(() => {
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

      source.start();
    })
    .catch((error) => {
      console.error(error);
    });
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
