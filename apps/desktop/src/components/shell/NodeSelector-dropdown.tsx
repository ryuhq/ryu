import {
	Add01Icon,
	ArrowDown01Icon,
	CpuIcon,
	ExpandIcon,
	LaptopIcon,
	Link01Icon,
	RefreshIcon,
	Settings01Icon,
	Share08Icon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useLiteralMessages } from "@ryu/i18n/react";
import { Button } from "@ryu/ui/components/button.tsx";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuSeparator,
	DropdownMenuTrigger,
} from "@ryu/ui/components/dropdown-menu.tsx";
import { type ReactNode, useRef } from "react";
import { preloadGatewayDialog } from "@/src/components/gateway/LazyGatewayDialog.tsx";
import type { ApiTarget } from "@/src/lib/api/client.ts";
import { triggerGlobalRefresh } from "@/src/lib/core-refresh.ts";
import type { useGatewayDialog } from "@/src/store/useGatewayDialog.ts";
import {
	isLocalNode,
	LOCAL_FALLBACK,
	type Node,
} from "@/src/store/useNodeStore.ts";
import { AutoSelectRow } from "./NodeSelector-auto-select.tsx";
import { NodeMenuHardware } from "./NodeSelector-menu-parts.tsx";
import { useComputerNameFits } from "./NodeSelector-name-fit.ts";
import {
	computerName,
	NodeStatusIcon,
	openManageCloudServers,
	type Tone,
} from "./NodeSelector-status.tsx";
import { CloudSuggestions, ManagedNodeWallet } from "./NodeSelector-wallet.tsx";

type OpenGateway = ReturnType<typeof useGatewayDialog.getState>["openGateway"];

/** The compact-dropdown quick switcher (see {@link NodeSelector}). */
export function NodeSelectorDropdown({
	activeNode,
	coreReachable,
	defaultNode,
	nodes,
	openGateway,
	openSettings,
	refresh,
	serviceRows,
	setAddOpen,
	setDefault,
	setHardwareNode,
	setShareNode,
	showDetail,
	simpleInterface,
	target,
	tone,
}: {
	activeNode: Node | undefined;
	coreReachable: boolean;
	defaultNode: string;
	nodes: Node[];
	openGateway: OpenGateway;
	openSettings: () => void;
	refresh: () => Promise<void>;
	serviceRows: ReactNode;
	setAddOpen: (open: boolean) => void;
	setDefault: (name: string) => Promise<void>;
	setHardwareNode: (node: Node | null) => void;
	setShareNode: (node: Node | null) => void;
	showDetail: boolean;
	simpleInterface: boolean;
	target: ApiTarget;
	tone: Tone;
}) {
	const tl = useLiteralMessages();
	const name = computerName(activeNode ?? LOCAL_FALLBACK);
	const nameMeasureRef = useRef<HTMLSpanElement>(null);
	const nameFits = useComputerNameFits(nameMeasureRef, name);
	return (
		<DropdownMenu>
			<DropdownMenuTrigger
				render={
					<Button
						aria-label={name}
						className="relative max-w-[200px]"
						size="sm"
						title={name}
						variant="ghost"
					/>
				}
			>
				{isLocalNode(activeNode ?? LOCAL_FALLBACK) ? (
					<NodeStatusIcon
						borderClassName="border-sidebar"
						icon={LaptopIcon}
						tone={tone}
					/>
				) : (
					<NodeStatusIcon
						borderClassName="border-sidebar"
						icon={Link01Icon}
						tone={tone}
					/>
				)}
				{/* The pinned back/forward/sidebar/search cluster shares this row, so
				    the name shows only when all of it fits; never "Your comp…". */}
				{nameFits ? (
					<span className="min-w-0 truncate" data-computer-name="">
						{name}
					</span>
				) : null}
				<span
					aria-hidden
					className="pointer-events-none invisible absolute whitespace-nowrap"
					ref={nameMeasureRef}
				>
					{name}
				</span>
				<HugeiconsIcon
					className="shrink-0 text-muted-foreground"
					icon={ArrowDown01Icon}
					size={12}
				/>
			</DropdownMenuTrigger>
			<DropdownMenuContent align="start" className="w-[340px] overflow-hidden">
				<div className="px-3 pt-3 pb-1">
					<div className="flex items-start justify-between gap-3">
						<div className="min-w-0">
							<p className="font-medium text-sm">Choose a computer</p>
							<p className="mt-0.5 text-muted-foreground text-xs">
								Where should Ryu run this conversation?
							</p>
						</div>
						{/* A menu item, not a bare button: Base UI's arrow-key roving
						    focus only reaches controls registered as menu items. */}
						<DropdownMenuItem
							aria-label="Expand computer settings"
							className="size-7 shrink-0 justify-center p-0"
							onClick={() => openSettings()}
							title="Expand"
						>
							<HugeiconsIcon icon={ExpandIcon} size={14} />
						</DropdownMenuItem>
					</div>
				</div>
				{/* Every block below shares the menu's 4px inset and 8px row padding,
				    so icons and labels line up from Computers down to the actions. */}
				<div className="max-h-[min(68vh,520px)] space-y-0.5 overflow-y-auto p-1">
					<p className="px-2 pt-1.5 pb-1 text-muted-foreground text-xs">
						Computers
					</p>
					{nodes.map((node) => (
						<DropdownMenuItem
							className="px-2 py-1.5"
							key={node.name}
							onClick={() => setDefault(node.name)}
							purpose="node-choice"
							selected={node.name === defaultNode}
						>
							{isLocalNode(node) ? (
								<NodeStatusIcon
									borderClassName="border-accent"
									icon={LaptopIcon}
									subdued={node.name !== defaultNode}
									tone={node.name === defaultNode ? tone : undefined}
								/>
							) : (
								<NodeStatusIcon
									borderClassName="border-accent"
									icon={Link01Icon}
									subdued={node.name !== defaultNode}
									tone={node.name === defaultNode ? tone : undefined}
								/>
							)}
							<span className="min-w-0 flex-1">
								<span
									className="block truncate font-medium"
									title={computerName(node)}
								>
									{computerName(node)}
								</span>
								{showDetail && !isLocalNode(node) && (
									<span className="mt-0.5 block truncate text-muted-foreground text-xs">
										{node.managed ? "Cloud Computers" : node.url}
									</span>
								)}
							</span>
							{node.name === defaultNode && (
								<span className="rounded-full bg-primary/10 px-1.5 py-0.5 font-medium text-primary text-xs">
									Active
								</span>
							)}
							<button
								aria-label={tl("Share {name}", { name: computerName(node) })}
								className="relative shrink-0 text-muted-foreground after:absolute after:-inset-1.5 hover:text-foreground"
								onClick={(e) => {
									// Don't switch the active node or close the menu, just share.
									e.preventDefault();
									e.stopPropagation();
									setShareNode(node);
								}}
								type="button"
							>
								<HugeiconsIcon icon={Share08Icon} size={12} />
							</button>
						</DropdownMenuItem>
					))}
				</div>
				{showDetail && (
					<NodeMenuHardware enabled={coreReachable === true} target={target} />
				)}
				{/* Full hardware detail sits right beneath the live usage bars it
				    expands on. */}
				{showDetail && activeNode && (
					<div className="px-1">
						<DropdownMenuItem onClick={() => setHardwareNode(activeNode)}>
							<HugeiconsIcon icon={CpuIcon} size={12} />
							<span className="flex-1">Hardware</span>
						</DropdownMenuItem>
					</div>
				)}
				{/* The wallet belongs to the active managed node's organization. */}
				{activeNode?.managed && (
					<div className="px-1 pt-0.5 pb-1">
						<ManagedNodeWallet node={activeNode} />
					</div>
				)}
				{/* Auto-detected cloud instances tied to this workspace, not yet added. */}
				<CloudSuggestions compact />
				{/* Prefer whichever node is actually reachable (opt-in, OFF by default). */}
				<AutoSelectRow compact />
				<div className="px-1 py-0.5">
					<p className="px-2 pt-1.5 pb-1 text-muted-foreground text-xs">
						Services
					</p>
					{serviceRows}
				</div>
				<DropdownMenuSeparator />
				<div className="p-1">
					<DropdownMenuItem onClick={() => openSettings()}>
						<HugeiconsIcon icon={Settings01Icon} size={12} />
						{/* No trailing "…": beside the expand icon it read as a cut-off label. */}
						<span className="flex-1">Engines, voice and toolkits</span>
						<HugeiconsIcon
							className="text-muted-foreground/70"
							icon={ExpandIcon}
							size={12}
						/>
					</DropdownMenuItem>
					{/* One action to re-check Core and refetch every data source, so after
					    Core recovers nobody has to press "Try again" section by section.
					    Reconnects already fire this automatically (useSystemStatus). */}
					<DropdownMenuItem
						closeOnClick={false}
						onClick={() => {
							// A failed re-check shows as the Core status rows; the global
							// refresh still runs.
							refresh()
								.catch(() => undefined)
								.finally(triggerGlobalRefresh);
						}}
					>
						<HugeiconsIcon icon={RefreshIcon} size={12} />
						<span className="flex-1">Refresh all data</span>
					</DropdownMenuItem>
					<DropdownMenuItem onClick={() => setAddOpen(true)}>
						<HugeiconsIcon icon={Add01Icon} size={12} />
						<span className="flex-1">Add computer</span>
					</DropdownMenuItem>
					<DropdownMenuItem
						onClick={() =>
							openGateway(simpleInterface ? "computer" : undefined)
						}
						onFocus={preloadGatewayDialog}
						onPointerEnter={preloadGatewayDialog}
					>
						<HugeiconsIcon icon={Settings01Icon} size={12} />
						<span className="flex-1">Computer settings</span>
					</DropdownMenuItem>
					<DropdownMenuItem onClick={openManageCloudServers}>
						<HugeiconsIcon icon={Share08Icon} size={12} />
						<span className="flex-1">Manage cloud computers</span>
					</DropdownMenuItem>
				</div>
			</DropdownMenuContent>
		</DropdownMenu>
	);
}
