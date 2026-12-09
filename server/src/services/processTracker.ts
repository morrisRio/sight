import type { ChildProcess } from "child_process";

const activeChildren = new Set<ChildProcess>();

export function trackChildProcess(child: ChildProcess): ChildProcess {
  activeChildren.add(child);
  const cleanup = () => {
    activeChildren.delete(child);
  };
  child.once("exit", cleanup);
  child.once("close", cleanup);
  child.once("error", cleanup);
  return child;
}

export function killAllTrackedProcesses(): void {
  for (const child of activeChildren) {
    try {
      child.kill("SIGTERM");
    } catch {
      // Ignore already-exited child
    }
  }
  activeChildren.clear();
}
