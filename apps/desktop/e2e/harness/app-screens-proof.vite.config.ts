import { tmpdir } from "node:os";
import path from "node:path";
import tailwindcss from "@tailwindcss/postcss";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { panelProofDependencyAliases } from "./panel-proof-dependency-aliases.ts";

// Design-review proof page: the main desktop screens (sign-in, new chat,
// active chat, settings) composed from the real components. Screenshots only.
// The same file runs from two worktrees at once (before/after), so the cache
// dir is keyed by the checkout and the port comes from the environment.
const harnessDir = path.resolve(import.meta.dirname);
const desktopRoot = path.resolve(harnessDir, "../..");
const repoRoot = path.resolve(desktopRoot, "../..");
const checkout = path.basename(repoRoot).replace(/[^\w.-]/g, "_");

export default defineConfig({
	base: "./",
	cacheDir: `${tmpdir()}/ryu-app-screens-proof-${checkout}-vite`,
	clearScreen: false,
	css: { postcss: { plugins: [tailwindcss()] } },
	define: {
		"import.meta.env.VITE_RYU_PRODUCT": JSON.stringify("build"),
		"process.env": {},
	},
	optimizeDeps: {
		entries: ["app-screens-proof.html"],
		esbuildOptions: { target: "esnext" },
		include: ["react-compiler-runtime"],
	},
	plugins: [react()],
	publicDir: path.resolve(desktopRoot, "public"),
	resolve: {
		dedupe: ["react", "react-dom"],
		alias: [
			...panelProofDependencyAliases(import.meta.dirname),
			{
				find: "@/src/contexts/entitlement-context.tsx",
				replacement: path.resolve(harnessDir, "app-sidebar-entitlement.mock.tsx"),
			},
			{
				find: "@/src/hooks/useFeatureFlag.ts",
				replacement: path.resolve(
					harnessDir,
					"app-sidebar-interactions-proof.flag.ts"
				),
			},
			{ find: "@", replacement: desktopRoot },
			{
				find: "react",
				replacement: path.resolve(desktopRoot, "node_modules/react"),
			},
			{
				find: "react-dom",
				replacement: path.resolve(desktopRoot, "node_modules/react-dom"),
			},
		],
	},
	root: harnessDir,
	server: {
		// A worktree without its own install links node_modules into another
		// checkout, so files outside this repo must be servable.
		fs: { strict: false },
		hmr: false,
		host: "127.0.0.1",
		port: Number(process.env.RYU_APP_SCREENS_PORT ?? "5471"),
		strictPort: true,
		watch: null,
	},
});
