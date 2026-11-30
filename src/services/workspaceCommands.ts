/**
 * Commands the macOS menu bar sends to the workspace on screen ("Save Workflow…", "Toggle Menu Sidebar"). The active
 * workspace registers its handlers; a command with no workspace to take it does nothing.
 */
export interface WorkspaceCommands {
  saveWorkflow: () => void;
  toggleSidebar: () => void;
}

let current: WorkspaceCommands | null = null;

/** The workspace on screen takes menu commands; returns the function that stops it. */
export function registerWorkspaceCommands(commands: WorkspaceCommands): () => void {
  current = commands;
  return () => {
    if (current === commands) current = null;
  };
}

/** Run a command on the workspace on screen; false when there is none to run it. */
export function runWorkspaceCommand(name: keyof WorkspaceCommands): boolean {
  if (!current) return false;
  current[name]();
  return true;
}
