// The whole output of a step whose row shows only a part of it: the session's window provides what opens it (main
// finds the file the SDK kept by the step's id, never by a path from the window); where steps belong to no session
// main can ask, rows have no such button.
import { createContext } from "react";

/** Opens the file with a step's whole output, by the step's id; null where there is no session to ask. */
export const StepOutputs = createContext<((stepId: string) => void) | null>(null);
