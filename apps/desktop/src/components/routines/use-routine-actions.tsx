// apps/desktop/src/components/routines/use-routine-actions.tsx
//
// The row actions every routine list shares: pause or resume from the switch
// (no editor), Run now, and Delete behind a confirmation. Several rows can be
// busy at once, so the busy state is kept per routine id.

import { useLiteralMessages } from "@ryu/i18n/react";
import {
	AlertDialog,
	AlertDialogAction,
	AlertDialogCancel,
	AlertDialogContent,
	AlertDialogDescription,
	AlertDialogFooter,
	AlertDialogHeader,
	AlertDialogTitle,
} from "@ryu/ui/components/alert-dialog.tsx";
import { toast } from "@ryu/ui/components/sileo.tsx";
import { type ReactNode, useCallback, useState } from "react";
import type { JobUpdateInput, ScheduledJob } from "@/src/lib/api/schedules.ts";

export interface RoutineActions {
	deleteDialog: ReactNode;
	requestDelete: (job: ScheduledJob) => void;
	run: (job: ScheduledJob) => void;
	/** Ids of the routines a manual run is in flight for. */
	runningIds: ReadonlySet<string>;
	setEnabled: (job: ScheduledJob, enabled: boolean) => void;
	/** Ids of the routines a pause or resume is in flight for. */
	togglingIds: ReadonlySet<string>;
}

/** A set of routine ids with stable `add` and `remove`. */
function useIdSet(): [
	ReadonlySet<string>,
	(id: string) => void,
	(id: string) => void,
] {
	const [ids, setIds] = useState<ReadonlySet<string>>(() => new Set());
	const add = useCallback((id: string) => {
		setIds((current) => new Set(current).add(id));
	}, []);
	const remove = useCallback((id: string) => {
		setIds((current) => {
			const next = new Set(current);
			next.delete(id);
			return next;
		});
	}, []);
	return [ids, add, remove];
}

export function useRoutineActions({
	remove,
	runNow,
	update,
}: {
	remove: (id: string) => Promise<void>;
	runNow: (id: string) => Promise<unknown>;
	update: (id: string, input: JobUpdateInput) => Promise<unknown>;
}): RoutineActions {
	const tl = useLiteralMessages();
	const [runningIds, startRun, endRun] = useIdSet();
	const [togglingIds, startToggle, endToggle] = useIdSet();
	const [deletingId, setDeletingId] = useState<string | null>(null);
	const [deleteTarget, setDeleteTarget] = useState<ScheduledJob | null>(null);

	const run = (job: ScheduledJob) => {
		// One manual run per routine at a time; other rows stay free.
		if (runningIds.has(job.id)) {
			return;
		}
		startRun(job.id);
		runNow(job.id)
			.then(() => toast.success(tl("Routine run completed")))
			.catch((cause) =>
				toast.error(
					cause instanceof Error ? cause.message : tl("Routine run failed")
				)
			)
			.finally(() => endRun(job.id));
	};

	const setEnabled = (job: ScheduledJob, enabled: boolean) => {
		// A second click while this routine's update is in flight is dropped;
		// its switch is disabled until the update settles.
		if (togglingIds.has(job.id)) {
			return;
		}
		startToggle(job.id);
		update(job.id, { enabled })
			.then(() =>
				toast.success(enabled ? tl("Routine resumed") : tl("Routine paused"))
			)
			.catch((cause) =>
				toast.error(
					cause instanceof Error
						? cause.message
						: tl("Routine could not be saved.")
				)
			)
			.finally(() => endToggle(job.id));
	};

	const confirmDelete = () => {
		if (!deleteTarget) {
			return;
		}
		setDeletingId(deleteTarget.id);
		remove(deleteTarget.id)
			.then(() => {
				toast.success(tl("Routine deleted"));
				setDeleteTarget(null);
			})
			.catch((cause) =>
				toast.error(
					cause instanceof Error
						? cause.message
						: tl("Routine could not be deleted.")
				)
			)
			.finally(() => setDeletingId(null));
	};

	const deleteDialog = (
		<AlertDialog
			onOpenChange={(open) => !open && setDeleteTarget(null)}
			open={deleteTarget !== null}
		>
			<AlertDialogContent>
				<AlertDialogHeader>
					<AlertDialogTitle>Delete this routine?</AlertDialogTitle>
					<AlertDialogDescription>
						{tl(
							"Delete {name} and its saved schedule. Existing chat transcripts remain available in history.",
							{ name: deleteTarget?.name ?? tl("this routine") }
						)}
					</AlertDialogDescription>
				</AlertDialogHeader>
				<AlertDialogFooter>
					<AlertDialogCancel disabled={deletingId !== null}>
						Cancel
					</AlertDialogCancel>
					<AlertDialogAction
						disabled={deletingId !== null}
						loading={deletingId !== null}
						onClick={confirmDelete}
					>
						Delete routine
					</AlertDialogAction>
				</AlertDialogFooter>
			</AlertDialogContent>
		</AlertDialog>
	);

	return {
		deleteDialog,
		requestDelete: setDeleteTarget,
		run,
		runningIds,
		setEnabled,
		togglingIds,
	};
}
