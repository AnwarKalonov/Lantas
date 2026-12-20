import Darwin
import Foundation
import LantasCore

@main
struct LantasEntry {
    static func main() {
        if CommandLine.arguments.contains("--mcp") {
            LantasMCPServer.runStdio()
            exit(0)
        }
        // Headless voice regression report (no mic, no network): see VoiceRegressionHarness.
        if CommandLine.arguments.contains("--voice-regression") {
            exit(VoiceRegressionHarness.runCommandLine(arguments: CommandLine.arguments))
        }
        LantasApp.main()
    }
}
