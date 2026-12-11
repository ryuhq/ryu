import { describe, expect, it } from "bun:test";
import {
	BUSY_POLL_MS,
	DOWNLOAD_RETRY_DELAYS_MS,
	downloadRetryDelay,
	installGate,
	isUpdateCheckDue,
	shouldInstallAtLaunch,
	UPDATE_CHECK_INTERVAL_MS,
	UPDATE_HEARTBEAT_MS,
} from "./app-update-cadence.ts";

const HOUR = 60 * 60 * 1000;

describe("background update checks", () => {
	it("check at launch, then every 4 hours", () => {
		expect(UPDATE_CHECK_INTERVAL_MS).toBe(4 * HOUR);
		expect(isUpdateCheckDue(null, 1_000)).toBe(true);
		const last = 10 * HOUR;
		expect(isUpdateCheckDue(last, last + 1)).toBe(false);
		expect(isUpdateCheckDue(last, last + 4 * HOUR - 1)).toBe(false);
		expect(isUpdateCheckDue(last, last + 4 * HOUR)).toBe(true);
	});

	it("a machine that slept past the mark checks on the next heartbeat", () => {
		const last = 10 * HOUR;
		// Nine hours asleep, then the first one-minute heartbeat after waking.
		expect(isUpdateCheckDue(last, last + 9 * HOUR + UPDATE_HEARTBEAT_MS)).toBe(
			true
		);
		expect(UPDATE_HEARTBEAT_MS).toBeLessThan(UPDATE_CHECK_INTERVAL_MS);
	});

	it("a clock moved backwards counts as due instead of stalling checks", () => {
		expect(isUpdateCheckDue(10 * HOUR, 9 * HOUR)).toBe(true);
	});
});

describe("download retries", () => {
	it("retry after 30 s, 2 min and 10 min, then wait for the next check", () => {
		expect(DOWNLOAD_RETRY_DELAYS_MS).toEqual([30_000, 120_000, 600_000]);
		expect(downloadRetryDelay(1)).toBe(30_000);
		expect(downloadRetryDelay(2)).toBe(120_000);
		expect(downloadRetryDelay(3)).toBe(600_000);
		expect(downloadRetryDelay(4)).toBeNull();
	});

	it("no retry before a failure or for a nonsense count", () => {
		expect(downloadRetryDelay(0)).toBeNull();
		expect(downloadRetryDelay(-1)).toBeNull();
		expect(downloadRetryDelay(1.5)).toBeNull();
		expect(downloadRetryDelay(Number.NaN)).toBeNull();
	});
});

describe("install gate", () => {
	it("never restarts under running local work", () => {
		expect(installGate(0)).toEqual({ kind: "install" });
		expect(installGate(2)).toEqual({ activeRuns: 2, kind: "wait" });
		expect(BUSY_POLL_MS).toBe(15_000);
	});
});

describe("launch install", () => {
	const idle = {
		activeRuns: 0,
		appVersion: "0.5.1",
		attemptedVersion: null,
		bookedVersion: null,
		preparedVersion: "0.5.2",
	};

	it("installs a prepared newer update at an idle launch", () => {
		expect(shouldInstallAtLaunch(idle)).toBe(true);
	});

	it("waits while local work runs", () => {
		expect(shouldInstallAtLaunch({ ...idle, activeRuns: 1 })).toBe(false);
	});

	it("tries each version once, so a rolled-back build is offered instead", () => {
		expect(shouldInstallAtLaunch({ ...idle, attemptedVersion: "0.5.2" })).toBe(
			false
		);
		expect(shouldInstallAtLaunch({ ...idle, attemptedVersion: "0.5.1" })).toBe(
			true
		);
	});

	it("needs a prepared build that is newer than the running app", () => {
		expect(shouldInstallAtLaunch({ ...idle, preparedVersion: null })).toBe(
			false
		);
		expect(shouldInstallAtLaunch({ ...idle, preparedVersion: "0.5.1" })).toBe(
			false
		);
		expect(
			shouldInstallAtLaunch({
				...idle,
				appVersion: "0.5.2-nightly.20261210",
				preparedVersion: "0.5.2",
			})
		).toBe(true);
	});

	it("keeps an Install later booking for its quiet hour", () => {
		expect(shouldInstallAtLaunch({ ...idle, bookedVersion: "0.5.2" })).toBe(
			false
		);
	});
});
