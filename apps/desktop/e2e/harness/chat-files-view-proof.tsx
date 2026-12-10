// Example data only. The Files view of a group chat (in its side sheet) and
// of a project (its "Shared in chats" tab), drawn with the real components on
// a fixed list, so the screenshots need no node. Query parameters:
//   view=chat|project  theme=light|dark  state=list|empty|loading|error|unsupported

import {
	Sheet,
	SheetContent,
	SheetDescription,
	SheetHeader,
	SheetTitle,
} from "@ryu/ui/components/sheet.tsx";
import { Tabs, TabsList, TabsTrigger } from "@ryu/ui/components/tabs.tsx";
import { TooltipProvider } from "@ryu/ui/components/tooltip.tsx";
import { ThemeProvider } from "next-themes";
import { createRoot } from "react-dom/client";
import { SharedFilesView } from "../../src/components/shared-files/SharedFilesView.tsx";
import type { SharedFilesResult } from "../../src/hooks/useSharedFiles.ts";
import type { SharedFile } from "../../src/lib/shared-files.ts";
import "../../src/index.css";

const params = new URLSearchParams(window.location.search);
const view = params.get("view") === "project" ? "project" : "chat";
const theme = params.get("theme") === "light" ? "light" : "dark";
const state = params.get("state") ?? "list";

/** A small gradient PNG drawn here, so the thumbnails are real images. */
function swatch(from: string, to: string): string {
	const canvas = document.createElement("canvas");
	canvas.width = 240;
	canvas.height = 240;
	const context = canvas.getContext("2d");
	if (!context) {
		return "";
	}
	const gradient = context.createLinearGradient(0, 0, 240, 240);
	gradient.addColorStop(0, from);
	gradient.addColorStop(1, to);
	context.fillStyle = gradient;
	context.fillRect(0, 0, 240, 240);
	context.fillStyle = "rgba(255,255,255,0.35)";
	context.beginPath();
	context.arc(150, 95, 42, 0, Math.PI * 2);
	context.fill();
	return canvas.toDataURL("image/png");
}

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 10, 30, 9, 0, 0);

function row(
	id: string,
	overrides: Partial<SharedFile> & Pick<SharedFile, "name">
): SharedFile {
	return {
		conversationId: "c-launch",
		conversationTitle: "Launch plan",
		createdAt: NOW,
		id,
		messageId: id,
		origin: "attachment",
		postedBy: { kind: "user", name: "Mia Chen" },
		...overrides,
	};
}

const EXAMPLE_FILES: SharedFile[] = [
	row("hero", {
		mediaType: "image/png",
		name: "Hero banner, warm.png",
		origin: "generated",
		postedBy: { kind: "agent", name: "Designer" },
		url: swatch("#f97316", "#db2777"),
	}),
	row("brief", {
		createdAt: NOW - DAY / 2,
		mediaType: "application/pdf",
		name: "Launch brief v3.pdf",
		size: 482_133,
		url: "data:application/pdf;base64,JVBERi0xLjQK",
	}),
	row("mood", {
		conversationId: "c-brand",
		conversationTitle: "Brand refresh",
		createdAt: NOW - DAY,
		mediaType: "image/png",
		name: "Moodboard 2.png",
		postedBy: { kind: "user", name: "Jonas Weber" },
		url: swatch("#0ea5e9", "#6366f1"),
	}),
	row("plan", {
		createdAt: NOW - DAY * 1.5,
		docId: "doc1",
		mediaType: "text/markdown",
		name: "Rollout checklist",
		origin: "artifact",
		postedBy: { kind: "agent", name: "Planner" },
		size: 6210,
		spaceId: "space1",
	}),
	row("budget", {
		conversationId: "c-brand",
		conversationTitle: "Brand refresh",
		createdAt: NOW - DAY * 2,
		mediaType:
			"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
		name: "Budget Q1.xlsx",
		size: 91_402,
	}),
	row("logo", {
		createdAt: NOW - DAY * 3,
		mediaType: "image/png",
		name: "Logo exploration.png",
		origin: "generated",
		postedBy: { kind: "agent", name: "Designer" },
		url: swatch("#22c55e", "#14b8a6"),
	}),
	row("assets", {
		createdAt: NOW - DAY * 4,
		mediaType: "application/zip",
		name: "Press kit assets.zip",
		size: 12_582_912,
		url: "https://cdn.example.test/press-kit.zip",
	}),
	row("notes", {
		conversationId: "c-research",
		conversationTitle: "User research",
		createdAt: NOW - DAY * 6,
		mediaType: "text/csv",
		name: "Interview notes.csv",
		postedBy: { kind: "agent", name: "Researcher" },
		size: 18_044,
	}),
];

function exampleResult(): SharedFilesResult {
	const base: SharedFilesResult = {
		files: EXAMPLE_FILES,
		hasMore: view === "project",
		loadingMore: false,
		loadMore: () => undefined,
		retry: () => undefined,
		source: "node",
		status: "ready",
	};
	if (state === "empty") {
		return { ...base, files: [], hasMore: false };
	}
	if (state === "loading" || state === "error" || state === "unsupported") {
		return { ...base, files: [], hasMore: false, status: state };
	}
	return base;
}

const noop = () => undefined;
const handlers = { onDownload: noop, onOpen: noop, onShowInChat: noop };

function ExampleBadge() {
	return (
		<div
			className="fixed start-2 bottom-2 z-[60] rounded-md bg-amber-400 px-2 py-0.5 font-medium text-[11px] text-black"
			data-testid="example-data"
		>
			Example data
		</div>
	);
}

function ChatSheetProof() {
	return (
		<main className="h-screen bg-background text-foreground">
			<div className="flex h-12 items-center border-border border-b px-4 font-medium text-sm">
				Launch plan · Mia, Designer, Planner
			</div>
			<Sheet open>
				<SheetContent className="w-full gap-0 sm:max-w-md" side="inline-end">
					<SheetHeader>
						<SheetTitle>Files</SheetTitle>
						<SheetDescription>
							Everything people and agents shared in this chat.
						</SheetDescription>
					</SheetHeader>
					<SharedFilesView
						className="min-h-0 flex-1 px-4 pb-4"
						handlers={handlers}
						result={exampleResult()}
						showChat={false}
					/>
				</SheetContent>
			</Sheet>
			<ExampleBadge />
		</main>
	);
}

function ProjectTabProof() {
	return (
		<main className="flex h-screen flex-col bg-background text-foreground">
			<Tabs className="shrink-0 px-3 pt-2" value="shared">
				<TabsList variant="pills">
					<TabsTrigger value="folder">Folder</TabsTrigger>
					<TabsTrigger value="shared">Shared in chats</TabsTrigger>
				</TabsList>
			</Tabs>
			<div className="min-h-0 flex-1">
				<SharedFilesView
					className="h-full p-4"
					handlers={handlers}
					result={exampleResult()}
					showChat
				/>
			</div>
			<ExampleBadge />
		</main>
	);
}

const root = document.getElementById("root");
if (root) {
	createRoot(root).render(
		<ThemeProvider attribute="class" defaultTheme={theme} forcedTheme={theme}>
			<TooltipProvider delay={0}>
				{view === "project" ? <ProjectTabProof /> : <ChatSheetProof />}
			</TooltipProvider>
		</ThemeProvider>
	);
}
