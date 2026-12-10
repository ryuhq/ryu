import { GlobalRegistrator } from "@happy-dom/global-registrator";

if (!GlobalRegistrator.isRegistered) {
	GlobalRegistrator.register();
}

import { expect, mock, test } from "bun:test";
import { act } from "react";
import { createRoot } from "react-dom/client";

Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

// The toasts are what the person sees; record them instead of rendering.
const errors: { description?: string; title: string }[] = [];
mock.module("sileo", () => ({
	sileo: {
		error: (options: { description?: string; title: string }) => {
			errors.push({ description: options.description, title: options.title });
		},
		success: () => undefined,
	},
	Toaster: () => null,
}));
mock.module("@/src/lib/notifications/use-notification-platform.ts", () => ({
	useNotificationPlatform: () => "desktop",
}));
const realNotify = await import("@/src/lib/notifications/os-notify.ts");
mock.module("@/src/lib/notifications/os-notify.ts", () => ({
	...realNotify,
	getOsNotificationPermission: async () => "default",
}));
const realPermissions = await import("@/src/lib/os/permissions.ts");
mock.module("@/src/lib/os/permissions.ts", () => ({
	...realPermissions,
	canOpenNotificationSettings: () => true,
	// What it answers when the OS refuses to open the pane.
	openNotificationSettings: async () => false,
}));

const { NotificationsStep } = await import("./NotificationsStep.tsx");

test("notification settings that fail to open are reported, not dropped", async () => {
	const host = document.createElement("div");
	document.body.append(host);
	const root = createRoot(host);
	await act(async () => {
		root.render(<NotificationsStep onContinue={() => undefined} />);
		await new Promise((resolve) => setTimeout(resolve, 0));
	});
	const link = [...host.querySelectorAll("button")].find((button) =>
		button.textContent?.includes("Notification settings")
	);
	if (!link) {
		throw new Error("The step rendered no notification settings button");
	}
	await act(async () => {
		link.click();
		await new Promise((resolve) => setTimeout(resolve, 0));
	});
	expect(errors).toEqual([
		{ title: "Couldn't open notification settings", description: undefined },
	]);
	await act(() => root.unmount());
	host.remove();
});
