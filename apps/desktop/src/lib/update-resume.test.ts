import { describe, expect, it } from "bun:test";
import {
	loadUpdateResume,
	noteUpdateResumeRoute,
	parseUpdateResume,
	prepareUpdateResume,
	readUpdateResume,
	registerUpdateResumeFlush,
	resumeActiveTabId,
	updateResumeRoute,
} from "./update-resume.ts";

const nextMicrotask = () => new Promise<void>((resolve) => queueMicrotask(resolve));

describe("parseUpdateResume", () => {
	it("reads the native record and keeps only an in-app route", () => {
		expect(parseUpdateResume({ route: "/chat/abc" })).toEqual({
			route: "/chat/abc",
		});
		expect(parseUpdateResume({ route: null })).toEqual({ route: null });
		expect(parseUpdateResume({})).toEqual({ route: null });
		expect(parseUpdateResume({ route: "https://evil.example/" })).toEqual({
			route: null,
		});
	});

	it("treats no record or an unexpected reply as nothing to resume", () => {
		expect(parseUpdateResume(null)).toBeNull();
		expect(parseUpdateResume(undefined)).toBeNull();
		expect(parseUpdateResume({ route: 42 })).toBeNull();
		expect(parseUpdateResume("route")).toBeNull();
	});
});

describe("loadUpdateResume", () => {
	it("hands the record to the first startup read only", async () => {
		await loadUpdateResume(async () => ({ route: "/projects/p1" }), 1000);
		expect(readUpdateResume()).toEqual({ route: "/projects/p1" });
		// React's double-invoked initializer in the same render sees it too.
		expect(readUpdateResume()).toEqual({ route: "/projects/p1" });
		await nextMicrotask();
		expect(readUpdateResume()).toBeNull();
	});

	it("never rejects and never waits past its timeout", async () => {
		await loadUpdateResume(() => Promise.reject(new Error("old shell")), 1000);
		expect(readUpdateResume()).toBeNull();
		const started = Date.now();
		await loadUpdateResume(() => new Promise(() => undefined), 20);
		expect(Date.now() - started).toBeLessThan(1000);
		expect(readUpdateResume()).toBeNull();
	});
});

describe("the route handed to the install", () => {
	it("is the noted in-app route, after the tabs were written", () => {
		const calls: string[] = [];
		const unregister = registerUpdateResumeFlush(() => {
			calls.push("flush");
		});
		noteUpdateResumeRoute("/chat/c1");
		expect(prepareUpdateResume()).toBe("/chat/c1");
		expect(calls).toEqual(["flush"]);
		unregister();
		expect(prepareUpdateResume()).toBe("/chat/c1");
		expect(calls).toEqual(["flush"]);
	});

	it("drops anything that is not an in-app path", () => {
		noteUpdateResumeRoute("javascript:alert(1)");
		expect(updateResumeRoute()).toBeUndefined();
	});

	it("still installs when the session write throws", () => {
		const unregister = registerUpdateResumeFlush(() => {
			throw new Error("quota");
		});
		noteUpdateResumeRoute("/settings");
		expect(prepareUpdateResume()).toBe("/settings");
		unregister();
	});
});

describe("resumeActiveTabId", () => {
	const tabs = [
		{ id: "a", path: "/chat" },
		{ id: "b", path: "/chat/c1" },
		{ id: "c", path: "/settings?section=updates" },
	];

	it("focuses the tab that was on screen", () => {
		expect(resumeActiveTabId(tabs, "a", "/chat/c1")).toBe("b");
		expect(resumeActiveTabId(tabs, "a", "/settings?section=updates")).toBe(
			"c"
		);
		expect(resumeActiveTabId(tabs, "a", "/settings?section=general")).toBe(
			"c"
		);
	});

	it("keeps the saved focus without a route or a matching tab", () => {
		expect(resumeActiveTabId(tabs, "a", null)).toBe("a");
		expect(resumeActiveTabId(tabs, "b", "/gone")).toBe("b");
	});
});
