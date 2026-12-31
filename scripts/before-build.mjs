// Everything that must exist before Tauri bundles the app.
//
// This runs on macOS, Windows and Linux. Keep it in Node so the Windows build
// never needs a bash on PATH.
import { execFileSync } from "node:child_process";
import { platform } from "node:os";

const shell = platform() === "win32";

execFileSync("npm", ["run", "build"], { stdio: "inherit", shell });

if (platform() === "darwin") {
  execFileSync("bash", ["scripts/prepare-mediaremote.sh"], { stdio: "inherit" });
}
