import { afterAll, afterEach, expect, mock, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";

// The one routine editor never shows one agent and saves for another: the
// Agent picker's value is the agent the request carries. A seeded agent the
// picker does not offer leaves the picker empty and Create disabled, and its
// chat is not carried over.
const ownsDom = typeof document === "undefined";
if (ownsDom) {
	GlobalRegistrator.register();
}
Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

const CHATS = [
	{ agentId: "agent-b", id: "chat-b", title: "Bravo notes", updatedAt: 2 },
	{ agentId: "agent-retired", id: "chat-retired", title: "Old", updatedAt: 1 },
];

mock.module("@/src/hooks/useActiveNode.ts", () => ({
	useActiveNode: () => ({
		name: "test",
		token: null,
		url: "http://core.test",
		userJwt: null,
	}),
}));
mock.module("@/src/contexts/ChatHistoryContext.tsx", () => ({
	useChatHistoryContext: () => ({ conversations: CHATS }),
}));

const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { I18nProvider } = await import("@ryu/i18n/react");
const { useRoutineEditor } = await import("./use-routine-editor.tsx");
type JobInput = import("@/src/lib/api/schedules.ts").JobInput;
type JobUpdateInput = import("@/src/lib/api/schedules.ts").JobUpdateInput;
type ScheduledJob = import("@/src/lib/api/schedules.ts").ScheduledJob;
type Controller = import("./use-routine-editor.tsx").RoutineEditorController;
type Options = import("./use-routine-editor.tsx").RoutineEditorOptions;

const AGENTS = [
	{ id: "agent-a", name: "Alpha" },
	{ id: "agent-b", name: "Bravo" },
];

let unmount: (() => Promise<void>) | undefined;

afterEach(async () => {
	await unmount?.();
	unmount = undefined;
	document.body.innerHTML = "";
});

afterAll(async () => {
	if (ownsDom) {
		await GlobalRegistrator.unregister();
	}
});

/** Mounts a host of the editor hook and returns its controller. */
async function mountEditor(options: Options): Promise<() => Controller> {
	let controller: Controller | undefined;
	function Host() {
		controller = useRoutineEditor(options);
		return controller.editor;
	}
	const container = document.createElement("div");
	document.body.append(container);
	const root = createRoot(container);
	await act(async () => {
		root.render(
			<I18nProvider initialLocale="en" initialPackId={null}>
				<Host />
			</I18nProvider>
		);
	});
	unmount = async () => {
		await act(async () => root.unmount());
		container.remove();
	};
	return () => {
		if (!controller) {
			throw new Error("the editor host did not render");
		}
		return controller;
	};
}

function select(id: string): HTMLSelectElement {
	const element = document.getElementById(id);
	if (!(element instanceof HTMLSelectElement)) {
		throw new Error(`the ${id} picker did not render`);
	}
	return element;
}

async function choose(id: string, value: string): Promise<void> {
	const element = select(id);
	await act(async () => {
		element.value = value;
		element.dispatchEvent(new Event("change", { bubbles: true }));
	});
}

async function type(id: string, value: string): Promise<void> {
	const element = document.getElementById(id);
	if (
		!(
			element instanceof HTMLInputElement ||
			element instanceof HTMLTextAreaElement
		)
	) {
		throw new Error(`the ${id} field did not render`);
	}
	const prototype =
		element instanceof HTMLInputElement
			? HTMLInputElement.prototype
			: HTMLTextAreaElement.prototype;
	await act(async () => {
		Object.getOwnPropertyDescriptor(prototype, "value")?.set?.call(
			element,
			value
		);
		element.dispatchEvent(new Event("input", { bubbles: true }));
	});
}

function saveButton(label: string): HTMLButtonElement {
	const button = [...document.querySelectorAll("button")].find(
		(item) => item.textContent?.trim() === label
	);
	if (!button) {
		throw new Error(`no ${label} button`);
	}
	return button;
}

async function click(button: HTMLButtonElement): Promise<void> {
	await act(async () => {
		button.click();
		await new Promise((resolve) => setTimeout(resolve, 0));
	});
}

function optionLabels(id: string): string[] {
	return [...select(id).options].map((option) => option.textContent ?? "");
}

test("a seeded agent the picker lacks leaves it empty, and the save is for the agent then picked", async () => {
	const create = mock(async (_input: JobInput) => undefined);
	const controller = await mountEditor({ agents: AGENTS, create });
	await act(async () => {
		controller().openNew({
			agentId: "agent-retired",
			conversationId: "chat-retired",
		});
	});
	// Neither the hidden agent nor the first agent in its place.
	expect(select("agent-routine-agent").value).toBe("");
	expect(optionLabels("agent-routine-agent")).toEqual([
		"Choose an agent",
		"Alpha",
		"Bravo",
	]);
	// The chat of the dropped agent is not carried over.
	expect(select("agent-routine-destination").value).toBe("new");
	expect(saveButton("Create routine").disabled).toBe(true);
	await type("agent-routine-name", "Sweep");
	await type("agent-routine-prompt", "Sort the inbox.");
	await click(saveButton("Create routine"));
	expect(create).not.toHaveBeenCalled();

	await choose("agent-routine-agent", "agent-b");
	expect(saveButton("Create routine").disabled).toBe(false);
	const shown = select("agent-routine-agent").value;
	await click(saveButton("Create routine"));
	expect(create).toHaveBeenCalledTimes(1);
	const input = create.mock.calls[0]?.[0];
	expect(shown).toBe("agent-b");
	expect(input?.target).toEqual({
		agentId: shown,
		conversationId: null,
		prompt: "Sort the inbox.",
		type: "agent",
	});
	expect(input?.requireApproval).toBe(false);
});

test("a seeded agent the picker offers starts selected with its chat, and a new agent drops the chat", async () => {
	const create = mock(async (_input: JobInput) => undefined);
	const controller = await mountEditor({ agents: AGENTS, create });
	await act(async () => {
		controller().openNew({ agentId: "agent-b", conversationId: "chat-b" });
	});
	expect(select("agent-routine-agent").value).toBe("agent-b");
	expect(optionLabels("agent-routine-agent")).toEqual(["Alpha", "Bravo"]);
	expect(select("agent-routine-destination").value).toBe("existing");
	expect(select("agent-routine-chat").value).toBe("chat-b");

	await choose("agent-routine-agent", "agent-a");
	expect(select("agent-routine-agent").value).toBe("agent-a");
	expect(select("agent-routine-chat").value).toBe("");
});

test("with no agent to offer nothing can be saved", async () => {
	const create = mock(async (_input: JobInput) => undefined);
	const controller = await mountEditor({ agents: [], create });
	await act(async () => {
		controller().openNew({ agentId: "agent-a" });
	});
	expect(select("agent-routine-agent").value).toBe("");
	expect(optionLabels("agent-routine-agent")).toEqual(["No agents available"]);
	expect(saveButton("Create routine").disabled).toBe(true);
	await click(saveButton("Create routine"));
	expect(create).not.toHaveBeenCalled();
});

test("editing a routine of an agent the picker lacks shows that agent and saves for it", async () => {
	const update = mock(async (_id: string, _input: JobUpdateInput) => undefined);
	const controller = await mountEditor({
		agentName: (id) => (id === "agent-retired" ? "Retired" : undefined),
		agents: AGENTS,
		update,
	});
	const routine: ScheduledJob = {
		appId: null,
		createdAt: "2026-11-01T00:00:00.000Z",
		enabled: false,
		history: [],
		id: "old-routine",
		lastOutcome: null,
		lastRunAt: null,
		name: "Old brief",
		ownerApp: null,
		providerAccount: null,
		requireApproval: true,
		schedule: { kind: "cron", expr: "0 9 * * *" },
		system: false,
		target: { type: "agent", agentId: "agent-retired", prompt: "Run" },
		updatedAt: "2026-11-01T00:00:00.000Z",
	};
	await act(async () => {
		controller().openEdit(routine);
	});
	const picker = select("agent-routine-agent");
	expect(picker.value).toBe("agent-retired");
	expect(picker.disabled).toBe(true);
	expect(optionLabels("agent-routine-agent")).toEqual([
		"Retired",
		"Alpha",
		"Bravo",
	]);
	await click(saveButton("Save routine"));
	expect(update).toHaveBeenCalledTimes(1);
	const [id, input] = update.mock.calls[0] ?? [];
	expect(id).toBe("old-routine");
	expect(input?.target).toMatchObject({ agentId: "agent-retired" });
	// The approval choice is sent as it was stored, and a zoneless cron stays UTC.
	expect(input?.requireApproval).toBe(true);
	expect(input?.schedule).toEqual({ kind: "cron", expr: "0 9 * * *", tz: "UTC" });
});
