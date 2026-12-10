import { afterAll, afterEach, describe, expect, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import type { UIMessage } from "ai";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";

// Multi-image messages go on the ring, on both sides of the transcript; a
// single image keeps its tile. Reduced motion is forced on so the ring settles
// in one step and the counter can be read straight after a key press.
const registeredDom = globalThis.document === undefined;
if (registeredDom) {
	GlobalRegistrator.register();
}
Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
Reflect.set(Element.prototype, "getAnimations", () => []);
Reflect.set(window, "matchMedia", (query: string) => ({
	addEventListener: () => undefined,
	addListener: () => undefined,
	matches: query.includes("prefers-reduced-motion"),
	media: query,
	removeEventListener: () => undefined,
	removeListener: () => undefined,
}));
afterAll(async () => {
	if (registeredDom) {
		await GlobalRegistrator.unregister();
	}
});

const { UserMessage } = await import("./user-message.tsx");
const { AssistantParts } = await import("./assistant-parts.tsx");

const PNG = "data:image/png;base64,iVBORw0KGgo=";

let root: Root | null = null;
let host: HTMLElement | null = null;

afterEach(() => {
	act(() => root?.unmount());
	host?.remove();
	root = null;
	host = null;
});

function mount(node: ReactNode): HTMLElement {
	host = document.createElement("div");
	document.body.append(host);
	root = createRoot(host);
	act(() => root?.render(node));
	return host;
}

function imagePart(filename: string): UIMessage["parts"][number] {
	return { filename, mediaType: "image/png", type: "file", url: PNG };
}

function userMessage(parts: UIMessage["parts"]): UIMessage {
	return { id: "u1", parts, role: "user" };
}

function carousels(container: HTMLElement): HTMLElement[] {
	return [
		...container.querySelectorAll<HTMLElement>(
			'[data-testid="message-image-carousel"]'
		),
	];
}

function counter(container: HTMLElement): string {
	return (
		container.querySelector('[data-testid="message-image-carousel"] p')
			?.textContent ?? ""
	);
}

// The first AssistantParts render loads the Markdown stack, which is slow on a
// cold machine, so the agent-side cases get more than the default 5s.
const SLOW = { timeout: 30_000 };

describe("chat image carousel", () => {
	test("a user message with several images shows one ring and keeps its file chips", () => {
		const container = mount(
			<UserMessage
				currentUser={{ id: "me", name: "Me" }}
				message={userMessage([
					imagePart("a.png"),
					imagePart("b.png"),
					imagePart("c.png"),
					{
						filename: "notes.pdf",
						mediaType: "application/pdf",
						type: "file",
						url: "data:application/pdf;base64,JVBERi0xLjQK",
					},
				])}
			/>
		);
		const rings = carousels(container);
		expect(rings).toHaveLength(1);
		expect(
			rings[0]?.querySelectorAll('[data-testid="message-image-attachment"]')
		).toHaveLength(3);
		expect(rings[0]?.querySelectorAll("img")).toHaveLength(3);
		expect(counter(container)).toBe("1 of 3");
		expect(container.textContent).toContain("notes.pdf");
	});

	test("arrow keys turn the ring and the counter follows", () => {
		const container = mount(
			<UserMessage
				currentUser={{ id: "me", name: "Me" }}
				message={userMessage([
					imagePart("a.png"),
					imagePart("b.png"),
					imagePart("c.png"),
				])}
			/>
		);
		const track = container.querySelector<HTMLElement>('[role="group"]');
		expect(track).not.toBeNull();
		act(() => {
			track?.dispatchEvent(
				new KeyboardEvent("keydown", { bubbles: true, key: "ArrowRight" })
			);
		});
		expect(counter(container)).toBe("2 of 3");
		act(() => {
			track?.dispatchEvent(
				new KeyboardEvent("keydown", { bubbles: true, key: "ArrowLeft" })
			);
			track?.dispatchEvent(
				new KeyboardEvent("keydown", { bubbles: true, key: "ArrowLeft" })
			);
		});
		expect(counter(container)).toBe("3 of 3");
	});

	test("a single user image stays a tile", () => {
		const container = mount(
			<UserMessage
				currentUser={{ id: "me", name: "Me" }}
				message={userMessage([imagePart("a.png")])}
			/>
		);
		expect(carousels(container)).toHaveLength(0);
		expect(
			container.querySelectorAll('[data-testid="message-image-attachment"]')
		).toHaveLength(1);
	});

	test(
		"finished agent images in a row share one ring between the prose",
		() => {
			const container = mount(
				<AssistantParts
					deferTurnEndCards={false}
					groupPosition="single"
					isLast={false}
					isStreaming={false}
					msg={{
						id: "a1",
						parts: [
							{ text: "Here are two options.", type: "text" },
							imagePart("one.png"),
							imagePart("two.png"),
							{ text: "Which one?", type: "text" },
						],
						role: "assistant",
					}}
					suppressQuestionTool={false}
					ToolRendererComponent={() => null}
				/>
			);
			const rings = carousels(container);
			expect(rings).toHaveLength(1);
			expect(rings[0]?.querySelectorAll("img")).toHaveLength(2);
			expect(container.textContent).toContain("Here are two options.");
			expect(container.textContent).toContain("Which one?");
		},
		SLOW
	);

	test(
		"a generation still running breaks the run and keeps its own frame",
		() => {
			const container = mount(
				<AssistantParts
					deferTurnEndCards={false}
					groupPosition="single"
					isLast={false}
					isStreaming={false}
					msg={{
						id: "a2",
						parts: [
							imagePart("one.png"),
							{
								data: { prompt: "a fox", status: "generating" },
								type: "data-image-generation",
							},
							imagePart("two.png"),
						],
						role: "assistant",
					}}
					suppressQuestionTool={false}
					ToolRendererComponent={() => null}
				/>
			);
			expect(carousels(container)).toHaveLength(0);
		},
		SLOW
	);
});
