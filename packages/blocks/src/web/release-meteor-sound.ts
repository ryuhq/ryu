// The meteor's sound, synthesised with Web Audio so there is no file to load: a
// rising whoosh while it falls and a low boom with a crackle when it lands.
// Browsers only allow sound after the visitor has interacted with the page, so
// a visit that has not stays silent.

let shared: AudioContext | null = null;

export function audio(): AudioContext | null {
	if (typeof window === "undefined" || !("AudioContext" in window)) {
		return null;
	}
	shared ??= new AudioContext();
	return shared;
}

/** Whether the page may play sound now (the visitor has interacted). */
export function soundAllowed(): boolean {
	const activation = (
		navigator as Navigator & { userActivation?: { hasBeenActive: boolean } }
	).userActivation;
	return activation?.hasBeenActive ?? false;
}

export function noise(
	context: AudioContext,
	seconds: number
): AudioBufferSourceNode {
	const buffer = context.createBuffer(
		1,
		Math.ceil(context.sampleRate * seconds),
		context.sampleRate
	);
	const data = buffer.getChannelData(0);
	for (let index = 0; index < data.length; index++) {
		data[index] = Math.random() * 2 - 1;
	}
	const source = context.createBufferSource();
	source.buffer = buffer;
	return source;
}

/** The whoosh of the fall, `seconds` long. */
export function playWhoosh(seconds: number, volume = 1): void {
	const context = audio();
	if (!(context && soundAllowed())) {
		return;
	}
	context.resume().catch(() => undefined);
	const now = context.currentTime;
	const source = noise(context, seconds);
	const filter = context.createBiquadFilter();
	filter.type = "bandpass";
	filter.Q.value = 1.4;
	filter.frequency.setValueAtTime(500, now);
	filter.frequency.exponentialRampToValueAtTime(2600, now + seconds);
	const gain = context.createGain();
	gain.gain.setValueAtTime(0.0001, now);
	gain.gain.exponentialRampToValueAtTime(0.22 * volume, now + seconds * 0.85);
	gain.gain.exponentialRampToValueAtTime(0.0001, now + seconds);
	source.connect(filter).connect(gain).connect(context.destination);
	source.start(now);
	source.stop(now + seconds);
}

/** The boom and crackle of the impact; `volume` 1 is the big one. */
export function playBoom(volume = 1): void {
	const context = audio();
	if (!(context && soundAllowed())) {
		return;
	}
	const now = context.currentTime;
	const thump = context.createOscillator();
	thump.type = "sine";
	thump.frequency.setValueAtTime(110, now);
	thump.frequency.exponentialRampToValueAtTime(32, now + 0.9);
	const thumpGain = context.createGain();
	thumpGain.gain.setValueAtTime(0.7 * volume, now);
	thumpGain.gain.exponentialRampToValueAtTime(0.0001, now + 1.2);
	thump.connect(thumpGain).connect(context.destination);
	thump.start(now);
	thump.stop(now + 1.2);

	const crackle = noise(context, 1.4);
	const filter = context.createBiquadFilter();
	filter.type = "lowpass";
	filter.frequency.setValueAtTime(3200, now);
	filter.frequency.exponentialRampToValueAtTime(240, now + 1.4);
	const crackleGain = context.createGain();
	crackleGain.gain.setValueAtTime(0.35 * volume, now);
	crackleGain.gain.exponentialRampToValueAtTime(0.0001, now + 1.4);
	crackle.connect(filter).connect(crackleGain).connect(context.destination);
	crackle.start(now);
	crackle.stop(now + 1.4);
}
