import express from "express";
import cors from "cors";
import { foldersRouter } from "./routes/files";
import { imagesRouter } from "./routes/images";
import { ratingsRouter } from "./routes/ratings";
import { copyRouter } from "./routes/copy";
import { editorRouter } from "./routes/editor";
import { killAllTrackedProcesses } from "./services/processTracker";
import { endAllExiftools } from "./services/exiftoolPool";

const app = express();
const PORT = process.env.PORT || 4000;

app.use(cors());
app.use(express.json());

app.get("/api/health", (_req, res) => {
  res.json({ status: "ok" });
});

app.use("/api/folders", foldersRouter);
app.use("/api/image", imagesRouter);
app.use("/api/rating", ratingsRouter);
app.use("/api/copy", copyRouter);
app.use("/api/editor", editorRouter);

const server = app.listen(PORT as number, "0.0.0.0", () => {
  console.log(`Bridge MVP server running on http://localhost:${PORT}`);
});

let shuttingDown = false;

async function shutdown(reason: string): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`Shutting down server (${reason})...`);

  killAllTrackedProcesses();

  try {
    server.close();
    if (typeof (server as any).closeAllConnections === "function") {
      (server as any).closeAllConnections();
    }
  } catch {
    // Ignore close errors
  }

  await endAllExiftools();

  process.exit(0);
}

process.on("SIGTERM", () => {
  void shutdown("SIGTERM");
});
process.on("SIGINT", () => {
  void shutdown("SIGINT");
});
process.on("SIGHUP", () => {
  void shutdown("SIGHUP");
});

const parentPidRaw = process.env.SIGHT_PARENT_PID;
if (parentPidRaw) {
  const parentPid = Number(parentPidRaw);
  if (Number.isInteger(parentPid) && parentPid > 1) {
    const watchdog = setInterval(() => {
      try {
        process.kill(parentPid, 0);
      } catch (err: any) {
        if (err?.code === "ESRCH") {
          clearInterval(watchdog);
          void shutdown("parent-exited");
        }
      }
    }, 1000);
    watchdog.unref();
  }

  process.stdin.resume();
  process.stdin.on("end", () => {
    void shutdown("stdin-eof");
  });
  process.stdin.on("close", () => {
    void shutdown("stdin-closed");
  });
}

process.on("uncaughtException", (err) => {
  console.error("Uncaught exception:", err);
});

process.on("unhandledRejection", (reason) => {
  console.error("Unhandled rejection:", reason);
});
