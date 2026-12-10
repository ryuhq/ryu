import { audio, noise, soundAllowed } from "../release-meteor-sound.ts";

// The movie's sound, synthesised with Web Audio (no files). Everything plays
// through one bus: a compressor that glues and protects, plus a generated
// reverb so the sky sounds wide. Explosions are layered (a sub drop, a
// distorted body, a crackle and a long tail), falls are doppler whooshes with
// a whistle, catches are FM bells, the big one gets a detuned siren. Silent
// until the visitor has interacted.

interface Bus {
	context: AudioContext;
	/** Dry, through the compressor. */
	dry: AudioNode;
	/** Into the reverb. */
	wet: AudioNode;
}

let bus: Bus | null = null;

function impulse(
	context: AudioContext,
	seconds: number,
	decay: number
): AudioBuffer {
	const length = Math.ceil(context.sampleRate * seconds);
	const buffer = context.createBuffer(2, length, context.sampleRate);
	for (let channel = 0; channel < 2; channel++) {
		const data = buffer.getChannelData(channel);
		for (let index = 0; index < length; index++) {
			data[index] = (Math.random() * 2 - 1) * (1 - index / length) ** decay;
		}
	}
	return buffer;
}

/** The bus, ready to play, or null when sound is not allowed yet. */
function ready(): Bus | null {
	const context = audio();
	if (!(context && soundAllowed())) {
		return null;
	}
	if (context.state === "suspended") {
		context.resume().catch(() => undefined);
	}
	if (bus?.context !== context) {
		const compressor = context.createDynamicsCompressor();
		compressor.threshold.value = -16;
		compressor.ratio.value = 6;
		compressor.attack.value = 0.004;
		compressor.release.value = 0.25;
		const master = context.createGain();
		master.gain.value = 0.9;
		compressor.connect(master).connect(context.destination);
		const reverb = context.createConvolver();
		reverb.buffer = impulse(context, 3.2, 2.6);
		const wetLevel = context.createGain();
		wetLevel.gain.value = 0.45;
		reverb.connect(wetLevel).connect(compressor);
		bus = { context, dry: compressor, wet: reverb };
	}
	return bus;
}

/** A gain that rises to `peak` and dies away over `length` seconds, sent dry and to the reverb (`space`, 0 to 1). */
function voice(
	b: Bus,
	at: number,
	peak: number,
	attack: number,
	length: number,
	space = 0.3
) {
	const gain = b.context.createGain();
	gain.gain.setValueAtTime(0.0001, at);
	gain.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak), at + attack);
	gain.gain.exponentialRampToValueAtTime(0.0001, at + length);
	gain.connect(b.dry);
	const send = b.context.createGain();
	send.gain.value = space;
	gain.connect(send).connect(b.wet);
	return gain;
}

function osc(
	b: Bus,
	{
		at = b.context.currentTime,
		frequency,
		glideTo,
		length,
		peak,
		type = "sine",
		attack = 0.005,
		space = 0.3,
		detune = 0,
	}: {
		at?: number;
		frequency: number;
		glideTo?: number;
		length: number;
		peak: number;
		type?: OscillatorType;
		attack?: number;
		space?: number;
		detune?: number;
	}
) {
	const node = b.context.createOscillator();
	node.type = type;
	node.detune.value = detune;
	node.frequency.setValueAtTime(frequency, at);
	if (glideTo) {
		node.frequency.exponentialRampToValueAtTime(glideTo, at + length);
	}
	node.connect(voice(b, at, peak, attack, length, space));
	node.start(at);
	node.stop(at + length + 0.05);
}

function shaper(context: AudioContext, amount: number): WaveShaperNode {
	const node = context.createWaveShaper();
	const curve = new Float32Array(1024);
	for (let index = 0; index < curve.length; index++) {
		const x = (index / (curve.length - 1)) * 2 - 1;
		curve[index] = ((1 + amount) * x) / (1 + amount * Math.abs(x));
	}
	node.curve = curve;
	return node;
}

/** Filtered noise: `from` to `to` Hz over `length`, through `type`. */
function hiss(
	b: Bus,
	{
		at = b.context.currentTime,
		length,
		peak,
		from,
		to,
		type = "lowpass",
		q = 0.7,
		attack = 0.005,
		space = 0.3,
		drive = 0,
	}: {
		at?: number;
		length: number;
		peak: number;
		from: number;
		to: number;
		type?: BiquadFilterType;
		q?: number;
		attack?: number;
		space?: number;
		drive?: number;
	}
) {
	const source = noise(b.context, length);
	const filter = b.context.createBiquadFilter();
	filter.type = type;
	filter.Q.value = q;
	filter.frequency.setValueAtTime(from, at);
	filter.frequency.exponentialRampToValueAtTime(to, at + length);
	let chain: AudioNode = source.connect(filter);
	if (drive) {
		chain = chain.connect(shaper(b.context, drive));
	}
	chain.connect(voice(b, at, peak, attack, length, space));
	source.start(at);
	source.stop(at + length);
}

/** A major pentatonic step above C5, so any run of notes sounds like a tune. */
export function pentatonic(step: number): number {
	const scale = [0, 2, 4, 7, 9];
	const octave = Math.floor(step / scale.length);
	const degree =
		scale[((step % scale.length) + scale.length) % scale.length] ?? 0;
	return 523.25 * 2 ** (octave + degree / 12);
}

/** An explosion; `size` 1 is the big one, smaller ones are further off (darker, more reverb). */
export function explosion(size: number): void {
	const b = ready();
	if (!b) {
		return;
	}
	const far = 1 - size;
	// The sub drop you feel.
	osc(b, {
		frequency: 90 + size * 30,
		glideTo: 28,
		length: 1.4 + size,
		peak: 0.55 * size + 0.15,
		space: 0.15,
	});
	// The body: distorted low noise.
	hiss(b, {
		length: 1.2 + size * 1.6,
		peak: 0.6 * size + 0.12,
		from: 2400 - far * 1600,
		to: 90,
		drive: 8,
		space: 0.35 + far * 0.4,
	});
	// The crack at the front.
	hiss(b, {
		length: 0.25,
		peak: 0.35 * size + 0.05,
		from: 6000,
		to: 1200,
		type: "highpass",
		space: 0.2,
	});
	// Debris crackle.
	for (let index = 0; index < 10 * size + 3; index++) {
		hiss(b, {
			at: b.context.currentTime + 0.15 + Math.random() * (0.6 + size),
			length: 0.04 + Math.random() * 0.06,
			peak: 0.08 * size + 0.02,
			from: 3000 + Math.random() * 3000,
			to: 1200,
			type: "bandpass",
			q: 3,
			space: 0.5,
		});
	}
}

/** A falling planet: a doppler whoosh and a whistle bending down, `seconds` long. */
export function fall(seconds: number, volume = 1): void {
	const b = ready();
	if (!b) {
		return;
	}
	hiss(b, {
		length: seconds,
		peak: 0.28 * volume,
		from: 900,
		to: 3600,
		type: "bandpass",
		q: 1.6,
		attack: seconds * 0.7,
		space: 0.4,
	});
	osc(b, {
		frequency: 1800,
		glideTo: 380,
		length: seconds,
		peak: 0.05 * volume,
		type: "triangle",
		attack: seconds * 0.4,
		space: 0.5,
	});
}

/** A bell: Ryu catches planet `step` (FM, so it shimmers). */
export function chime(step: number): void {
	const b = ready();
	if (!b) {
		return;
	}
	const at = b.context.currentTime;
	const frequency = pentatonic(step);
	const carrier = b.context.createOscillator();
	const modulator = b.context.createOscillator();
	const depth = b.context.createGain();
	carrier.frequency.value = frequency;
	modulator.frequency.value = frequency * 3.5;
	depth.gain.setValueAtTime(frequency * 2.2, at);
	depth.gain.exponentialRampToValueAtTime(1, at + 1.4);
	modulator.connect(depth).connect(carrier.frequency);
	carrier.connect(voice(b, at, 0.22, 0.003, 2.4, 0.6));
	carrier.start(at);
	modulator.start(at);
	carrier.stop(at + 2.5);
	modulator.stop(at + 2.5);
	osc(b, { frequency: frequency * 2, length: 1.2, peak: 0.06, space: 0.7 });
}

/** A rising run of bright notes: a constellation line drawing. */
export function sparkle(step = 0): void {
	const b = ready();
	if (!b) {
		return;
	}
	for (let index = 0; index < 6; index++) {
		osc(b, {
			at: b.context.currentTime + index * 0.055,
			frequency: pentatonic(step + 10 + index),
			length: 0.5,
			peak: 0.05,
			type: "triangle",
			space: 0.8,
		});
	}
}

/** A soft UI pop: a card opens. */
export function blip(): void {
	const b = ready();
	if (b) {
		osc(b, {
			frequency: 660,
			glideTo: 1320,
			length: 0.14,
			peak: 0.08,
			type: "sine",
			space: 0.3,
		});
	}
}

/** One gauge tick, higher as p(doom) climbs. */
export function tick(doom: number): void {
	const b = ready();
	if (b) {
		osc(b, {
			frequency: 280 + doom * 8,
			length: 0.045,
			peak: 0.05,
			type: "square",
			space: 0.1,
		});
	}
}

/** The big one's warning: a detuned two-tone siren that speeds up, `seconds` long. */
export function siren(seconds: number): void {
	const b = ready();
	if (!b) {
		return;
	}
	const now = b.context.currentTime;
	let at = 0;
	let step = 0;
	while (at < seconds) {
		const length = Math.max(0.16, 0.5 - (at / seconds) * 0.34);
		const frequency = step % 2 ? 880 : 620;
		for (const detune of [-12, 12]) {
			osc(b, {
				at: now + at,
				frequency,
				length: length * 0.95,
				peak: 0.035 + (at / seconds) * 0.05,
				type: "sawtooth",
				attack: 0.015,
				space: 0.3,
				detune,
			});
		}
		at += length;
		step++;
	}
}

/** The long low rumble after the big impact. */
export function rumble(seconds: number): void {
	const b = ready();
	if (b) {
		hiss(b, {
			length: seconds,
			peak: 0.5,
			from: 220,
			to: 45,
			attack: 0.15,
			space: 0.4,
			drive: 3,
		});
	}
}

/** A pluck, rising with `step`: a letter clicks back into place. */
export function pop(step: number): void {
	const b = ready();
	if (b) {
		osc(b, {
			frequency: pentatonic(step),
			glideTo: pentatonic(step) * 0.5,
			length: 0.12,
			peak: 0.09,
			type: "triangle",
			space: 0.35,
		});
	}
}

/** A heavy thud: a part lands, or snaps back. */
export function thud(volume = 1): void {
	const b = ready();
	if (!b) {
		return;
	}
	osc(b, {
		frequency: 150,
		glideTo: 45,
		length: 0.3,
		peak: 0.4 * volume,
		space: 0.2,
	});
	hiss(b, {
		length: 0.12,
		peak: 0.12 * volume,
		from: 1800,
		to: 300,
		space: 0.2,
	});
}

/** A warm chord swelling in: dawn. */
export function dawnChord(): void {
	const b = ready();
	if (!b) {
		return;
	}
	for (const [index, frequency] of [
		261.63, 329.63, 392, 493.88, 587.33,
	].entries()) {
		for (const detune of [-6, 6]) {
			osc(b, {
				at: b.context.currentTime + index * 0.18,
				frequency,
				length: 6,
				peak: 0.03,
				attack: 2.2,
				space: 0.8,
				detune,
				type: "triangle",
			});
		}
	}
}

/** An airy swoosh: Ryu flies (up, or down). */
export function swoosh(rising = true): void {
	const b = ready();
	if (b) {
		hiss(b, {
			length: 0.7,
			peak: 0.18,
			from: rising ? 500 : 3000,
			to: rising ? 3000 : 500,
			type: "bandpass",
			q: 2.2,
			attack: 0.2,
			space: 0.5,
		});
	}
}

/** A low wind under the whole movie, until the returned stop is called. */
export function wind(): () => void {
	const b = ready();
	if (!b) {
		return () => undefined;
	}
	const { context } = b;
	const now = context.currentTime;
	const source = noise(context, 4);
	source.loop = true;
	const filter = context.createBiquadFilter();
	filter.type = "lowpass";
	filter.frequency.value = 380;
	const sway = context.createOscillator();
	const swayDepth = context.createGain();
	sway.frequency.value = 0.12;
	swayDepth.gain.value = 160;
	sway.connect(swayDepth).connect(filter.frequency);
	const gain = context.createGain();
	gain.gain.setValueAtTime(0.0001, now);
	gain.gain.exponentialRampToValueAtTime(0.07, now + 2);
	source.connect(filter).connect(gain).connect(b.dry);
	source.start(now);
	sway.start(now);
	return () => {
		const end = context.currentTime;
		gain.gain.cancelScheduledValues(end);
		gain.gain.setValueAtTime(Math.max(0.0001, gain.gain.value), end);
		gain.gain.exponentialRampToValueAtTime(0.0001, end + 0.8);
		source.stop(end + 0.9);
		sway.stop(end + 0.9);
	};
}
