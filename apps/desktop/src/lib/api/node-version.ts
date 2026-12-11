// apps/desktop/src/lib/api/node-version.ts
//
// One computer's installed version and update verdict, read together and
// outside React. The node selector (`useNodeVersion`) and the "Update all
// computers" table (`useFleetUpdates`) both read a node this way, so the two
// cannot drift on what "installed" and "available" mean.

import type { ApiTarget } from "@/src/lib/api/client.ts";
import {
	type CheckForUpdateOptions,
	checkForUpdate,
	getVersionInfo,
	type UpdateCheck,
	type VersionInfo,
} from "@/src/lib/api/update.ts";

export interface NodeVersionSnapshot {
	/** Core's verdict. A failed read yields the fail-soft "no update" verdict. */
	check: UpdateCheck;
	/** `GET /api/version`, or null when the node did not answer it. */
	info: VersionInfo | null;
}

/**
 * Read the version and the update verdict of one node. Never rejects: the
 * version is best-effort (an older Core may lack `/api/version`) and the update
 * check already fails soft to a "no update" verdict.
 */
export async function fetchNodeVersion(
	target: ApiTarget,
	options?: CheckForUpdateOptions
): Promise<NodeVersionSnapshot> {
	const [info, check] = await Promise.all([
		getVersionInfo(target, options?.signal).catch(() => null),
		checkForUpdate(target, options),
	]);
	return { check, info };
}
