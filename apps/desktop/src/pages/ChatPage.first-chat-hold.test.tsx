import { afterEach, expect, mock, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";

if (globalThis.document === undefined) {
	GlobalRegistrator.register();
}
Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

let readinessState: "ready" | "model_downloading" = "model_downloading";
mock.module("@/src/lib/use-first-chat-readiness.ts", () => ({
	useFirstChatReadiness: () => ({
		readiness:
			readinessState === "ready"
				? { state: "ready" }
				: {
						progress: {
							percent: null,
							receivedBytes: 0,
							secondsLeft: null,
							totalBytes: null,
						},
						state: "model_downloading",
					},
		resume: async () => undefined,
		retry: async () => undefined,
	}),
}));

const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { useAppStore } = await import("@/src/store/useAppStore.ts");
const { useChatFirstChatHold } = await import("./ChatPage.first-chat-hold.ts");

type Hold = ReturnType<typeof useChatFirstChatHold>;
type Input = Parameters<typeof useChatFirstChatHold>[0];

const sent: { attachments?: unknown; content: string; role?: string }[] = [];

function Harness({
	mode,
	onHold,
	tick,
}: {
	mode: "cloud" | "local";
	onHold: (hold: Hold) => void;
	tick: number;
}) {
	const hold = useChatFirstChatHold({
		agentId: "ryu",
		cloudSelectionRef: { current: { mode } },
		handleSendRef: {
			current: (message: { content: string }) => {
				sent.push(message);
			},
		},
		teamId: null,
		tick,
	} as unknown as Input);
	onHold(hold);
	return null;
}

async function mount(mode: "cloud" | "local") {
	let hold: Hold | null = null;
	const container = document.createElement("div");
	document.body.append(container);
	const root = createRoot(container);
	const render = async (tick: number) => {
		await act(async () => {
			root.render(
				<Harness
					mode={mode}
					onHold={(next) => {
						hold = next;
					}}
					tick={tick}
				/>
			);
		});
	};
	await render(0);
	return {
		current: () => hold as unknown as Hold,
		render,
		unmount: async () => {
			await act(async () => root.unmount());
			container.remove();
		},
	};
}

afterEach(() => {
	readinessState = "model_downloading";
	sent.length = 0;
	document.body.innerHTML = "";
});

useAppStore.setState({ oidcUser: null });

test("a message sent before the first chat is ready is held, then sent once as one turn", async () => {
	const page = await mount("local");
	let held: boolean[] = [];
	await act(async () => {
		held = [
			page.current().holdFirstChatMessage({ content: "first", role: "user" }),
			page.current().holdFirstChatMessage({ content: "second", role: "user" }),
		];
	});
	expect(held).toEqual([true, true]);
	expect(page.current().firstChatHeldTexts.map((m) => m.text)).toEqual([
		"first",
		"second",
	]);
	expect(sent).toEqual([]);

	readinessState = "ready";
	await page.render(1);
	expect(sent).toEqual([
		{ attachments: undefined, content: "first\n\nsecond", role: "user" },
	]);
	expect(page.current().firstChatHeldTexts).toEqual([]);
	await page.unmount();
});

test("a ready first chat sends at once", async () => {
	readinessState = "ready";
	const page = await mount("local");
	expect(
		page.current().holdFirstChatMessage({ content: "hi", role: "user" })
	).toBe(false);
	await page.unmount();
});

test("a cloud run is never held", async () => {
	const page = await mount("cloud");
	expect(
		page.current().holdFirstChatMessage({ content: "hi", role: "user" })
	).toBe(false);
	await page.unmount();
});
