// Removing an added model file that Core refuses must say so. The row used to
// drop the rejection, so the button went back to "Added" with no word of why.

import { afterAll, afterEach, expect, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import type { ModelDetail, ModelFile } from "./types.ts";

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

const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { I18nProvider } = await import("@ryu/i18n/react");
const { Toaster } = await import("@ryu/ui/components/sileo.tsx");
const { FileSections } = await import(
	"./models-catalog-section-file-sections.tsx"
);

const device: ModelDetail["device"] = {
	diskFreeBytes: 128_849_018_880,
	diskFreeHuman: "120 GB",
	gpuName: "RTX 4090",
	os: "linux",
	ramHuman: "15.5 GB",
	totalRamBytes: 16_642_998_272,
	unifiedMemory: false,
	vramBytes: 8 * 1024 ** 3,
	vramHuman: "8 GB",
};

const added: ModelFile = {
	filename: "added-Q8_0.gguf",
	fit: "ok",
	fitLabel: "Runs on your GPU",
	installed: true,
	quant: "Q8_0",
	sizeBytes: 5_261_334_937,
	sizeHuman: "4.9 GB",
};

const mounts: Array<{ node: HTMLElement; unmount: () => void }> = [];
afterEach(async () => {
	for (const mount of mounts.splice(0)) {
		await act(async () => {
			mount.unmount();
		});
		mount.node.remove();
	}
});

async function waitForText(text: string): Promise<void> {
	const deadline = Date.now() + 5000;
	while (!document.body.textContent?.includes(text)) {
		if (Date.now() > deadline) {
			throw new Error(`"${text}" never appeared`);
		}
		await act(async () => {
			await new Promise((wake) => setTimeout(wake, 20));
		});
	}
}

test("a refused uninstall shows an error toast with Core's reason", async () => {
	const node = document.createElement("div");
	document.body.append(node);
	const root = createRoot(node);
	mounts.push({ node, unmount: () => root.unmount() });
	await act(async () => {
		root.render(
			<I18nProvider
				autoLocalizeDom={false}
				initialLocale="en"
				initialPackId={null}
			>
				<FileSections
					device={device}
					files={[added]}
					fitStyle={() => ({ className: "", dot: "" })}
					friendly={false}
					InstallButton={({ children }) => (
						<button type="button">{children}</button>
					)}
					install={async () => undefined}
					installing={null}
					uninstall={() => Promise.reject(new Error("The file is in use"))}
					uninstalling={null}
				/>
				<Toaster />
			</I18nProvider>
		);
	});
	const remove = [...node.querySelectorAll("button")].find((button) =>
		button.textContent?.includes("Added")
	);
	expect(remove).toBeDefined();
	await act(async () => {
		remove?.click();
	});
	await waitForText("Couldn't remove this model.");
	await waitForText("The file is in use");
});
