import { afterAll, expect, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { act } from "react";
import { createRoot } from "react-dom/client";
import type { ChannelConfigView } from "./channels.tsx";

const registeredDom = globalThis.document === undefined;
if (registeredDom) {
	GlobalRegistrator.register();
}
Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
afterAll(async () => {
	if (registeredDom) {
		await GlobalRegistrator.unregister();
	}
});

const { ChannelsView, defaultBehaviorSettings } = await import(
	"./channels.tsx"
);

function channel(): ChannelConfigView {
	return {
		...defaultBehaviorSettings(),
		agentId: null,
		channelType: "telegram",
		enabled: true,
		groupReplyMode: "mentions",
		id: "bot-1",
		model: null,
		name: "Saved name",
		secrets: {},
		systemPrompt: null,
		teamId: null,
	};
}

test("a save whose handler rejects shows the save error instead of nothing", async () => {
	const container = document.createElement("div");
	document.body.append(container);
	const root = createRoot(container);
	await act(async () =>
		root.render(
			<ChannelsView
				agents={[]}
				channels={[channel()]}
				initialSelectedId="bot-1"
				loading={false}
				onSave={() => Promise.reject(new Error("network down"))}
			/>
		)
	);
	try {
		const save = Array.from(container.querySelectorAll("button")).find(
			(button) => button.textContent === "Save changes"
		);
		expect(save).toBeDefined();
		await act(async () => {
			save?.click();
			await new Promise((resolve) => setTimeout(resolve, 0));
		});
		expect(container.textContent).toContain(
			"Couldn't save this channel. Please try again."
		);
	} finally {
		await act(async () => root.unmount());
		container.remove();
	}
});
