import { afterEach, beforeEach, expect, mock, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";

if (!GlobalRegistrator.isRegistered) {
	GlobalRegistrator.register();
}

// The crash reporter is the only place a failed delivery becomes visible, so
// the fake records what would be sent.
const reports: {
	area: string | undefined;
	error: unknown;
	platform: string | undefined;
}[] = [];
mock.module("@/src/lib/crash.ts", () => ({
	reportError: (
		error: unknown,
		context?: { tags?: Record<string, string> }
	) => {
		reports.push({
			area: context?.tags?.area,
			error,
			platform: context?.tags?.platform,
		});
		return null;
	},
}));

const { OS_NOTIFICATIONS_ENABLED_KEY, setOsNotificationsEnabled } =
	await import("./notification-preferences.ts");
const { resetOsNotifyForTests, showOsNotification } = await import(
	"./os-notify.ts"
);
const { resetTauriGateForTests } = await import("../tauri-ready.ts");
const { resetNotificationServiceWorkerForTests } = await import(
	"./service-worker.ts"
);

const originalNotification = globalThis.Notification;

class RefusingNotification {
	static get permission(): NotificationPermission {
		return "granted";
	}
	static requestPermission() {
		return Promise.resolve("granted" as NotificationPermission);
	}
	constructor() {
		throw new Error("Illegal constructor");
	}
}

beforeEach(() => {
	reports.length = 0;
	localStorage.clear();
	resetOsNotifyForTests();
	resetTauriGateForTests();
	resetNotificationServiceWorkerForTests();
	Reflect.set(globalThis, "Notification", RefusingNotification);
});

afterEach(() => {
	Reflect.set(globalThis, "Notification", originalNotification);
	localStorage.removeItem(OS_NOTIFICATIONS_ENABLED_KEY);
});

test("a failed delivery never throws but is reported", async () => {
	setOsNotificationsEnabled(true);

	await expect(
		showOsNotification({ title: "Nova", body: "Done" })
	).resolves.toBeUndefined();

	expect(reports).toHaveLength(1);
	expect(reports[0]?.area).toBe("os-notify");
	expect(reports[0]?.platform).toBe("web");
	expect(String(reports[0]?.error)).toContain("Illegal constructor");
});

test("a disabled notification is not attempted, so nothing is reported", async () => {
	setOsNotificationsEnabled(false);

	await showOsNotification({ title: "Nova", body: "Done" });

	expect(reports).toHaveLength(0);
});
