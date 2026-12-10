// apps/desktop/src/lib/artifact-blob-path.ts
//
// Which address a created artifact (an `artifact.create` file in a Space) is
// read from. One pure rule, no request.
//
// The payload comes from an agent's tool call or tool result, so nothing here
// trusts it. The only address this returns is the Space document blob route,
// built from a Space id and a document id that look like ids. A path the
// payload spells out is never returned: a URL counts only when it is exactly
// that one route, and then only its two ids are used. Everything else is
// `null`, and the reader makes no request.
//
// The file cards of PR #1473 name a created file by the same id rule and the
// same route (`spaceFileRef` there), so every reader names the same stored
// files and refuses the same payloads. Once both are on main this function
// should become a call to that one, so the rule lives in one place.

import type { NativeArtifactObservation } from "@ryu/blocks/desktop/agent-elements/native-artifact-observation.ts";
import { nativeSdkSchemaAdmits } from "@ryu/blocks/desktop/agent-elements/utils/native-sdk-admission.ts";
import type { NativeSdkValue } from "@ryu/blocks/desktop/agent-elements/utils/native-sdk-observation.ts";
import { z } from "zod";

const textSchema = z.string();

/** What Core mints for a Space and for a document (a UUID today). */
const STORED_ID = /^[A-Za-z0-9_-]{1,128}$/u;
/** The one route a created file's bytes are read from. */
const BLOB_ROUTE =
	/^\/api\/spaces\/([A-Za-z0-9_-]{1,128})\/documents\/([A-Za-z0-9_-]{1,128})\/blob$/u;

/** A payload slot as text; `undefined` for anything that is not a non-empty string. */
function slotText(value: NativeSdkValue): string | undefined {
	return nativeSdkSchemaAdmits(textSchema, value) && value ? value : undefined;
}

/**
 * The blob route of the stored file a created artifact names, or `null`. The
 * ids come from the payload's `spaceId` and `docId`: when either is given,
 * both must look like ids and the URL is ignored. With no ids, the URL must be
 * exactly the blob route, and the path is built again from its two ids.
 */
export function artifactBlobPath(
	payload: NativeArtifactObservation | null | undefined
): string | null {
	const spaceId = slotText(payload?.spaceId);
	const docId = slotText(payload?.docId);
	if (spaceId || docId) {
		return spaceId && docId && STORED_ID.test(spaceId) && STORED_ID.test(docId)
			? `/api/spaces/${spaceId}/documents/${docId}/blob`
			: null;
	}
	const match = BLOB_ROUTE.exec(slotText(payload?.url) ?? "");
	return match?.[1] && match[2]
		? `/api/spaces/${match[1]}/documents/${match[2]}/blob`
		: null;
}
