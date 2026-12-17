/* Ticket sounds for Settings › Kitchen › new-ticket sound, made with Web Audio (no sound files). Browsers only
   play sound after someone has tapped the page once, so the first ticket after a reload may be silent. */

let ctx: AudioContext | null = null;

function audio() {
  if (typeof window === "undefined") return null;
  if (!ctx) {
    try {
      ctx = new AudioContext();
    } catch {
      return null;
    }
  }
  if (ctx.state === "suspended") void ctx.resume();
  return ctx;
}

// unlock on the first tap anywhere
if (typeof window !== "undefined") window.addEventListener("pointerdown", () => audio(), { once: true });

function tone(ac: AudioContext, freq: number, start: number, length: number, peak: number, type: OscillatorType = "sine") {
  const osc = ac.createOscillator();
  const gain = ac.createGain();
  osc.type = type;
  osc.frequency.value = freq;
  gain.gain.setValueAtTime(0.0001, start);
  gain.gain.exponentialRampToValueAtTime(peak, start + 0.02);
  gain.gain.exponentialRampToValueAtTime(0.0001, start + length);
  osc.connect(gain).connect(ac.destination);
  osc.start(start);
  osc.stop(start + length + 0.05);
}

/** "chime" is two soft notes, "bell" a ringing service bell, "off" nothing. */
export function playTicketSound(kind: "chime" | "bell" | "off") {
  if (kind === "off") return;
  const ac = audio();
  if (!ac || ac.state !== "running") return;
  const t = ac.currentTime;
  if (kind === "chime") {
    tone(ac, 880, t, 0.45, 0.18);
    tone(ac, 1320, t + 0.16, 0.45, 0.18);
  } else {
    tone(ac, 2093, t, 1.4, 0.2, "triangle");
    tone(ac, 2637, t, 1.1, 0.08);
    tone(ac, 2093, t + 0.32, 1.2, 0.14, "triangle");
  }
}
