import { Tabs, TabsList, TabsTrigger } from "@ryu/ui/components/tabs.tsx";
import { useState } from "react";
import { FileTreePanel } from "@/src/components/panels/workspace-panels/file-tree-panel.tsx";
import { ProjectSharedFiles } from "@/src/components/shared-files/ProjectSharedFiles.tsx";

type ProjectFilesTab = "folder" | "shared";

/** The project's files: its folder tree, and the files shared in its chats. */
export default function ProjectFilesPage({ folder }: { folder: string }) {
	const [tab, setTab] = useState<ProjectFilesTab>("folder");
	return (
		<div className="flex h-full min-h-0 flex-col">
			<Tabs
				className="shrink-0 px-3 pt-2"
				onValueChange={(next: string) =>
					setTab(next === "shared" ? "shared" : "folder")
				}
				value={tab}
			>
				<TabsList variant="pills">
					<TabsTrigger value="folder">Folder</TabsTrigger>
					<TabsTrigger value="shared">Shared in chats</TabsTrigger>
				</TabsList>
			</Tabs>
			<div className="min-h-0 flex-1">
				{tab === "folder" ? (
					<FileTreePanel folder={folder} />
				) : (
					<ProjectSharedFiles folder={folder} />
				)}
			</div>
		</div>
	);
}
