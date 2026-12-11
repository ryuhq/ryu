// Captures the app screens proof (app-screens-proof.tsx): every screen in light
// and dark at 1440x900, saved as <outDir>/<screen>-<theme>.png. Start the page
// first (from apps/desktop):
//   $env:RYU_APP_SCREENS_PORT=5471; bunx vite --config e2e/harness/app-screens-proof.vite.config.ts
// then:
//   bun e2e/harness/app-screens-proof.capture.ts --origin http://127.0.0.1:5471 --out <dir>
// Optional: --screens signin,newchat,chat,settings  --themes light,dark
// Exits non-zero if a screen does not render (crash, error overlay, timeout).
import { mkdirSync } from "node:fs";
import path from "node:path";
import { chromium, type Page } from "@playwright/test";

function arg(name: string, fallback: string): string {
	const index = process.argv.indexOf(`--${name}`);
	return index > -1 && process.argv[index + 1]
		? process.argv[index + 1]
		: fallback;
}

const ORIGIN = arg("origin", "http://127.0.0.1:5471");
const outDir = path.resolve(arg("out", "."));
const screens = arg("screens", "signin,newchat,chat,settings").split(",");
const themes = arg("themes", "light,dark").split(",");
const PROJECT_PATH = "/Users/proof/Launch site";
const HOUR = 3_600_000;
const DAY = 24 * HOUR;

function startOfToday() {
	const d = new Date();
	d.setHours(0, 0, 0, 0);
	return d.getTime();
}

function chat(
	id: string,
	title: string,
	updatedAt: number,
	extra: Record<string, unknown> = {}
) {
	return {
		agent_id: null,
		branch: null,
		created_at: updatedAt - HOUR,
		folder_path: null,
		id,
		last_message: `Latest update on ${title.toLowerCase()}`,
		last_message_at: updatedAt,
		last_message_role: "assistant",
		message_count: 4,
		participants: [],
		run_status: "idle",
		title,
		updated_at: updatedAt,
		worktree_path: null,
		...extra,
	};
}

function conversations() {
	const now = Date.now();
	const today = startOfToday();
	const sinceMidnight = Math.max(now - today, 4 * HOUR);
	const t = (fraction: number) => now - Math.floor(sinceMidnight * fraction);
	return [
		chat("chat-01", "Getting started with Ryu", t(0.02)),
		chat("chat-02", "Q4 hiring plan", t(0.1)),
		chat("chat-03", "Fix flaky login test", t(0.2), {
			agent_id: "agent-forge",
		}),
		chat("chat-04", "Competitor scan: agent IDEs", t(0.35), {
			agent_id: "agent-scout",
		}),
		chat("chat-05", "Weekly metrics summary", t(0.5)),
		chat("chat-06", "Draft launch announcement", today - 3 * HOUR),
		chat("chat-07", "Refactor billing webhooks", today - 8 * HOUR, {
			agent_id: "agent-forge",
		}),
		chat("chat-08", "Trip to Lisbon itinerary", today - 14 * HOUR),
		chat("chat-09", "Investor update outline", today - 2 * DAY),
		chat("chat-10", "Postgres index tuning", today - 3 * DAY),
		chat("chat-11", "Onboarding email sequence", today - 4 * DAY),
		chat("chat-12", "Explain vector clocks", today - 6 * DAY),
		chat("chat-p1", "Hero section layout", t(0.3), {
			folder_path: PROJECT_PATH,
		}),
		chat("chat-p2", "Deploy preview checklist", today - DAY, {
			folder_path: PROJECT_PATH,
		}),
	];
}

function json(body: unknown, status = 200) {
	return {
		body: JSON.stringify(body),
		contentType: "application/json",
		status,
	};
}

const emptyTotals = {
	cachedOutputTokens: 0,
	cacheReadTokens: 0,
	cacheWriteTokens: 0,
	inputTokens: 0,
	missingCachedOutputRecords: 0,
	missingCacheReadRecords: 0,
	missingCacheWriteRecords: 0,
	missingInputRecords: 0,
	missingOutputRecords: 0,
	missingReasoningRecords: 0,
	outputTokens: 0,
	reasoningTokens: 0,
};

function apiResponse(pathname: string, method: string) {
	switch (pathname) {
		case "/api/auth/get-session":
			return json({
				session: {
					createdAt: "2026-01-01T00:00:00.000Z",
					expiresAt: "2050-01-01T00:00:00.000Z",
					id: "proof-session",
					token: "proof-token",
					updatedAt: "2026-01-01T00:00:00.000Z",
					userId: "proof-user",
				},
				user: {
					createdAt: "2026-01-01T00:00:00.000Z",
					email: "alex@example.test",
					emailVerified: true,
					id: "proof-user",
					image: null,
					isAnonymous: false,
					name: "Alex Chen",
					updatedAt: "2026-01-01T00:00:00.000Z",
				},
			});
		case "/api/conversations":
			return method === "GET"
				? json({ conversations: conversations() })
				: json({});
		case "/api/agents":
			return json({
				agents: [
					{ id: "agent-forge", name: "Forge", title: "Builder" },
					{ id: "agent-scout", name: "Scout", title: "Research" },
				],
			});
		case "/api/control-plane/orgs":
			return json({ organizations: [] });
		case "/api/plugins/contributions":
			return json({ settings_tabs: [] });
		case "/api/plugins":
			return json({ apps: [], plugins: [] });
		case "/api/gateway/status":
			return json({ reachable: false, url: null });
		case "/api/sessions":
			return json({ sessions: [] });
		case "/api/pi-config":
			return json({
				config: {
					configDir: "/fixture/pi-config",
					model: null,
					provider: "gateway",
					providerRouting: {},
					routing: "gateway",
					thinkingLevel: null,
				},
			});
		case "/api/pi-config/catalog":
			return json({ apiTypes: [], providers: [], thinkingLevels: [] });
		case "/api/usage/subscription-costs":
			return json({ accounts: [], enabled: false, month: "2026-11" });
		case "/api/usage/history":
			return json({
				sources: [],
				summary: {
					accounts: [],
					billedCostUsd: null,
					cacheSavingsUsd: null,
					daily: [],
					estimatedCostUsd: null,
					models: [],
					records: 0,
					reportedCostUsd: null,
					sessions: 0,
					sourceEstimatedCostUsd: null,
					sources: [],
					totals: emptyTotals,
					unpricedRecords: 0,
				},
			});
		case "/api/usage/history/tracking":
			return json({ enabled: false });
		default:
			return json({});
	}
}

async function waitForScreen(page: Page, screen: string) {
	if (screen === "signin") {
		await page.waitForSelector('html[data-proof-ready="true"]', {
			timeout: 180_000,
		});
		return;
	}
	await page.getByText("Explain vector clocks").first().waitFor({
		timeout: 180_000,
	});
	if (screen === "chat") {
		await page.getByText("Read and edit files in your project").first().waitFor({
			timeout: 60_000,
		});
	}
	if (screen === "settings") {
		await page.locator('[data-slot="dialog-content"]').first().waitFor({
			timeout: 120_000,
		});
	}
}

mkdirSync(outDir, { recursive: true });
const failures: string[] = [];
const browser = await chromium.launch();
try {
	for (const theme of themes) {
		for (const screen of screens) {
			const page = await browser.newPage({
				deviceScaleFactor: 1,
				viewport: { height: 900, width: 1440 },
			});
			const errors: string[] = [];
			page.on("pageerror", (error) => errors.push(error.message));
			await page.route("**/*", async (route) => {
				const url = new URL(route.request().url());
				if (url.pathname.startsWith("/api/")) {
					return await route.fulfill(
						apiResponse(url.pathname, route.request().method())
					);
				}
				if (url.origin === ORIGIN) {
					return await route.continue();
				}
				return await route.abort();
			});
			await page.addInitScript(() => {
				if (sessionStorage.getItem("proof:booted")) {
					return;
				}
				localStorage.clear();
				localStorage.setItem("ryu_session_token", "proof-token");
				sessionStorage.setItem("proof:booted", "1");
			});
			const file = path.join(outDir, `${screen}-${theme}.png`);
			try {
				await page.goto(
					`${ORIGIN}/app-screens-proof.html?screen=${screen}&theme=${theme}`,
					{ timeout: 240_000, waitUntil: "load" }
				);
				await waitForScreen(page, screen);
				// Let fonts, icons and entry transitions settle.
				await page.evaluate(() => document.fonts.ready);
				await page.mouse.move(720, 450);
				await page.waitForTimeout(1500);
				if (await page.locator("vite-error-overlay").count()) {
					throw new Error("vite error overlay is showing");
				}
				await page.screenshot({ path: file });
				const caption = await page.evaluate(
					() => document.documentElement.dataset.proofCaptionButtons
				);
				console.log(`saved ${file} (caption buttons: ${caption})`);
			} catch (error) {
				failures.push(`${screen}-${theme}: ${String(error)}`);
				await page
					.screenshot({ path: path.join(outDir, `_failed-${screen}-${theme}.png`) })
					.catch(() => undefined);
				console.error(`FAILED ${screen}-${theme}: ${String(error)}`);
			}
			if (errors.length) {
				console.warn(`page errors on ${screen}-${theme}:\n  ${errors.join("\n  ")}`);
			}
			await page.close();
		}
	}
} finally {
	await browser.close();
}
if (failures.length) {
	console.error(`\n${failures.length} screen(s) failed:\n${failures.join("\n")}`);
	process.exit(1);
}
