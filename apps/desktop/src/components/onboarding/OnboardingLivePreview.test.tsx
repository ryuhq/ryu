import { afterEach, describe, expect, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import type { GlyphValue } from "@ryu/ui/components/glyph.ts";
import type { Root } from "react-dom/client";

if (!GlobalRegistrator.isRegistered) {
	GlobalRegistrator.register();
}
Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { OnboardingLivePreview } = await import("./OnboardingLivePreview.tsx");
const {
	previewPersona,
	RyuOnboardingPersonaProvider,
	useRyuOnboardingPersona,
} = await import("./RyuOnboardingPersona.tsx");

const roots: Root[] = [];

afterEach(async () => {
	for (const root of roots.splice(0)) {
		await act(async () => {
			root.unmount();
		});
	}
	document.body.replaceChildren();
});

/** Stands in for the personalization step: it edits, saves and leaves. */
function Controls() {
	const { setDraft, setPersona } = useRyuOnboardingPersona();
	return (
		<>
			<button
				data-testid="type"
				onClick={() => setDraft({ avatar: null, name: "Mika" })}
				type="button"
			/>
			<button
				data-testid="blank"
				onClick={() => setDraft({ avatar: null, name: "   " })}
				type="button"
			/>
			<button
				data-testid="save"
				onClick={() => setPersona({ avatar: null, name: "Nori" })}
				type="button"
			/>
			<button
				data-testid="leave"
				onClick={() => setDraft(null)}
				type="button"
			/>
		</>
	);
}

async function mount(): Promise<HTMLElement> {
	const host = document.createElement("div");
	document.body.append(host);
	const root = createRoot(host);
	roots.push(root);
	await act(async () => {
		root.render(
			<RyuOnboardingPersonaProvider>
				<Controls />
				<OnboardingLivePreview />
			</RyuOnboardingPersonaProvider>
		);
	});
	return host;
}

async function press(host: HTMLElement, id: string) {
	const button = host.querySelector<HTMLButtonElement>(`[data-testid="${id}"]`);
	await act(async () => {
		button?.click();
	});
}

function shownName(host: HTMLElement): string | null {
	return (
		host.querySelector('[data-slot="onboarding-preview-agent"]')?.textContent ??
		null
	);
}

describe("the persona the live preview shows", () => {
	test("is the saved persona while no edit is open", () => {
		expect(previewPersona({ avatar: null, name: "Ryu" }, null)).toEqual({
			avatar: null,
			name: "Ryu",
		});
	});

	test("is the draft while the user edits, name trimmed", () => {
		const avatar: GlyphValue = { emoji: "🦊", kind: "emoji" };

		expect(
			previewPersona({ avatar: null, name: "Ryu" }, { avatar, name: "  Mika " })
		).toEqual({ avatar, name: "Mika" });
	});

	test("keeps the saved name while the field is blank", () => {
		expect(
			previewPersona({ avatar: null, name: "Ryu" }, { avatar: null, name: " " })
				.name
		).toBe("Ryu");
	});
});

describe("the onboarding live preview", () => {
	test("starts on the default agent", async () => {
		const host = await mount();

		expect(shownName(host)).toBe("Ryu");
		expect(
			host.querySelector('[data-slot="onboarding-preview-composer"]')
				?.textContent
		).toBe("Message Ryu…");
	});

	test("follows the name as it is typed, before it is saved", async () => {
		const host = await mount();

		await press(host, "type");

		expect(shownName(host)).toBe("Mika");
		expect(
			host.querySelector('[data-slot="onboarding-preview-heading"]')
				?.textContent
		).toBe("Mika");
	});

	test("never shows an agent without a name", async () => {
		const host = await mount();

		await press(host, "type");
		await press(host, "blank");

		expect(shownName(host)).toBe("Ryu");
	});

	test("shows the saved persona once the step is left", async () => {
		const host = await mount();

		await press(host, "type");
		await press(host, "save");
		await press(host, "leave");

		expect(shownName(host)).toBe("Nori");
	});

	test("cannot take focus or be read as a second interface", async () => {
		const host = await mount();
		const frame = host.querySelector('[data-slot="onboarding-preview-window"]');

		expect(frame?.hasAttribute("inert")).toBe(true);
		expect(frame?.getAttribute("aria-hidden")).toBe("true");
	});
});
