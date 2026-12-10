// A "Web" row of the context panel opens an agent's address (a citation of a
// web tool, or the `url` input of a tool call). It opens the way the same link
// opens in the reply: with Ryu's source tag, and as written when it points to
// the node the chat page named. The row itself keeps the agent's own address.
import { afterEach, expect, mock, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";

if (globalThis.document === undefined) {
	GlobalRegistrator.register();
}
Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

const opened: string[] = [];
const realBridge = await import("@/lib/tauri-bridge.ts");
mock.module("@/lib/tauri-bridge.ts", () => ({
	...realBridge,
	openExternal: (url: string) => {
		opened.push(url);
		return Promise.resolve();
	},
}));

const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { Link01Icon } = await import("@hugeicons/core-free-icons");
const { registerRyuServiceHosts } = await import(
	"@ryu/ui/lib/ryu-utm-source.ts"
);
const { SourceItemRow } = await import("./cowork-rows.tsx");

type Root = ReturnType<typeof createRoot>;
const mounted: Root[] = [];

async function clickRow(url: string, label = "A cited page") {
	const container = document.createElement("div");
	document.body.append(container);
	const root = createRoot(container);
	mounted.push(root);
	await act(async () => {
		root.render(
			<ul>
				<SourceItemRow
					item={{
						detail: url,
						icon: Link01Icon,
						id: `url:${url}`,
						label,
						url,
					}}
				/>
			</ul>
		);
	});
	const button = container.querySelector("button");
	if (!button) {
		throw new Error("the row rendered no button");
	}
	await act(async () => {
		button.click();
	});
	return { button, container };
}

afterEach(() => {
	for (const root of mounted.splice(0)) {
		act(() => root.unmount());
	}
	opened.length = 0;
	document.body.innerHTML = "";
});

test("a web row opens the agent's address with Ryu's source tag and shows it as written", async () => {
	const cited = "https://example.com/a?page=2#notes";
	const { button, container } = await clickRow(cited);
	expect(opened).toEqual([
		"https://example.com/a?page=2&utm_source=ryuhq.com#notes",
	]);
	// What the row shows is the agent's own address.
	expect(button.getAttribute("title")).toBe(cited);
	expect(container.textContent).toContain(cited);
	expect(container.innerHTML).not.toContain("utm_source");
});

test("a web row to the chat's node, to Ryu or to a signed address opens as written", async () => {
	// The chat page names its node while it renders; the panel is its child.
	registerRyuServiceHosts("https://node.cowork-rows.example.org:7980");
	const asWritten = [
		"https://node.cowork-rows.example.org:7980/api/files/report.pdf",
		"https://ryuhq.com/pricing",
		"http://127.0.0.1:7980/health",
		"https://bucket.s3.amazonaws.com/a.png?X-Amz-Signature=abc",
		"mailto:someone@example.com",
	];
	for (const url of asWritten) {
		await clickRow(url);
	}
	expect(opened).toEqual(asWritten);
});
