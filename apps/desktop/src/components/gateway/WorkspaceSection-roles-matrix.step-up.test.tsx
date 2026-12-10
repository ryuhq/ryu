// Deleting a custom role runs behind the step-up prompt. When that check
// itself fails (before the delete runs), the person sees why in a toast
// instead of the button silently doing nothing.
import { afterEach, expect, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import type { Root } from "react-dom/client";

if (!GlobalRegistrator.isRegistered) {
	GlobalRegistrator.register();
}
Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { QueryClient, QueryClientProvider } = await import(
	"@tanstack/react-query"
);
const { Toaster } = await import("@ryu/ui/components/sileo.tsx");
const { sileo } = await import("sileo");
const { RolesMatrix } = await import("./WorkspaceSection-roles-matrix.tsx");
type StepUp = Parameters<typeof RolesMatrix>[0]["stepUp"];

let root: Root | undefined;
afterEach(async () => {
	await act(async () => root?.unmount());
	root = undefined;
	document.body.innerHTML = "";
	sileo.clear();
});

async function until(check: () => boolean) {
	for (let i = 0; i < 250; i++) {
		if (check()) {
			return;
		}
		await act(async () => {
			await new Promise((resolve) => setTimeout(resolve, 8));
		});
	}
	throw new Error("Timed out waiting for the condition");
}

test("a failed step-up check on role delete shows a toast", async () => {
	const client = new QueryClient();
	const stepUp: StepUp = {
		dialog: <></>,
		guard: () => Promise.reject(new Error("Couldn't check your sign-in")),
		prompt: () => Promise.resolve(true),
	};
	root = createRoot(document.body.appendChild(document.createElement("div")));
	await act(async () =>
		root?.render(
			<QueryClientProvider client={client}>
				<Toaster />
				<RolesMatrix
					canManage
					orgId="org-1"
					roles={[
						{
							builtin: false,
							key: "reviewer",
							name: "Reviewer",
							permissions: [],
						},
					]}
					stepUp={stepUp}
				/>
			</QueryClientProvider>
		)
	);
	await act(async () =>
		document
			.querySelector<HTMLButtonElement>('button[aria-label="Delete Reviewer"]')
			?.click()
	);
	await until(() =>
		(document.body.textContent ?? "").includes("Couldn't check your sign-in")
	);
	expect(document.body.textContent).toContain("Couldn't check your sign-in");
	client.clear();
});
