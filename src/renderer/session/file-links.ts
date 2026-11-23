// File links in a session's transcript and panes: a step's file (Read, Write, Edit) and a path in a reply open in the
// session's Files pane at their lines. The session's window and its popped-out panel provide what a link does;
// elsewhere paths stay text.
import { createContext } from "react";
import type { FileReference } from "../../shared/files.ts";

/** Opens a file of the session's folder in its Files pane; null where links have no session to open in. */
export const FileLinks = createContext<((reference: FileReference) => void) | null>(null);
