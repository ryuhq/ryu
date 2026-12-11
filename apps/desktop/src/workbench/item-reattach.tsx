import { createContext, useContext } from "react";

/**
 * How many times the workbench item this component renders in was moved
 * WITHOUT keeping its live state (see `moveIntoPreservingState`). Every such
 * move reloads the iframes inside it, so a component that bridges an iframe
 * keys its document on this count and mounts a fresh frame and handshake
 * instead of keeping one the browser just reloaded. `0` outside the workbench
 * and on engines whose moves keep state.
 */
const WorkbenchItemReattachContext = createContext(0);

export const WorkbenchItemReattachProvider =
	WorkbenchItemReattachContext.Provider;

export function useWorkbenchItemReattachCount(): number {
	return useContext(WorkbenchItemReattachContext);
}
