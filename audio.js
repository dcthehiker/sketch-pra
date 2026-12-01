// Web Audio API 提示音合成器（无需外部音频文件）
window.AppAudio = (function () {
  let ctx = null;

  function ensureCtx() {
    if (!ctx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (AudioCtx) {
        ctx = new AudioCtx();
      }
    }
    if (ctx && ctx.state === "suspended") {
      ctx.resume().catch(() => {});
    }
    return ctx;
  }

  function playTone(freq, duration, startOffset = 0, gainPeak = 0.12, type = "sine") {
    const c = ensureCtx();
    if (!c) return;
    const now = c.currentTime + startOffset;
    const osc = c.createOscillator();
    const gain = c.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(gainPeak, now + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
    osc.connect(gain);
    gain.connect(c.destination);
    osc.start(now);
    osc.stop(now + duration + 0.02);
  }

  return {
    unlock() {
      ensureCtx();
    },
    playWarningTick() {
      playTone(880, 0.09, 0, 0.08, "triangle");
    },
    playSwitchChime() {
      playTone(587.33, 0.16, 0, 0.12, "sine");      // D5
      playTone(880.0, 0.24, 0.11, 0.12, "sine");    // A5
    },
    playBreakChime() {
      playTone(523.25, 0.2, 0, 0.12, "sine");       // C5
      playTone(659.25, 0.2, 0.14, 0.12, "sine");    // E5
      playTone(783.99, 0.3, 0.28, 0.12, "sine");    // G5
    }
  };
})();
