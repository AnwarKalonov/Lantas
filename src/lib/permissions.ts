export type PermissionEffect = "allow" | "ask" | "deny";

export interface PermissionRule {
  /** Tool name, or `*` for every tool. */
  tool: string;
  /** Resource pattern: a path, a browser action, or `*`. */
  pattern: string;
  effect: PermissionEffect;
  /**
   * Compare `pattern` as one exact string. A saved “always allow” for the
   * command `rm *` must not turn into a wildcard that matches every command.
   */
  literal?: boolean;
}

export interface PermissionDecision {
  effect: PermissionEffect;
  /** The rule that decided, for the approval sheet. */
  rule?: PermissionRule;
}

/**
 * Rules are evaluated in order and the last match wins: put the broad
 * catch-all first and the specific exceptions after it. `*` matches any run
 * of characters and `?` matches one.
 */
export function matchesPattern(pattern: string, value: string): boolean {
  if (pattern === "*") return true;
  const escaped = pattern.replace(/[.+^${}()|[\]\\]/g, "\\$&");
  const source = `^${escaped.replace(/\*/g, ".*").replace(/\?/g, ".")}$`;
  try {
    return new RegExp(source, "i").test(value);
  } catch {
    return pattern === value;
  }
}

export function decide(
  rules: PermissionRule[],
  tool: string,
  resource: string,
): PermissionDecision {
  let winner: PermissionRule | undefined;
  for (const rule of rules) {
    if (!matchesPattern(rule.tool, tool)) continue;
    if (rule.literal ? rule.pattern !== resource : !matchesPattern(rule.pattern, resource)) {
      continue;
    }
    winner = rule;
  }
  return { effect: winner?.effect ?? "ask", rule: winner };
}

/**
 * Defaults. Reads are safe and cheap, so they run. Anything that writes to the
 * workspace, drives a browser or spends money on an integration asks first
 * while the app is in ask mode; auto mode is the same list with the asks
 * relaxed, except for actions with external side effects and terminal
 * commands, which always ask.
 */
export function defaultRules(mode: "auto" | "ask", buildAgent: boolean): PermissionRule[] {
  const rules: PermissionRule[] = [
    { tool: "read", pattern: "*", effect: "allow" },
    { tool: "list", pattern: "*", effect: "allow" },
    { tool: "glob", pattern: "*", effect: "allow" },
    { tool: "grep", pattern: "*", effect: "allow" },
    { tool: "semantic_search", pattern: "*", effect: "allow" },
    { tool: "skill", pattern: "*", effect: "allow" },
    // deliver builds a file in the app's own artifact store and shows it in
    // the side panel. Nothing on disk changes until the user saves it, so it
    // never needs an approval card; a PDF request that asked for approval
    // looked like the app could not make files.
    { tool: "deliver", pattern: "*", effect: "allow" },
    // Reading a PDF's page count and details changes nothing. Editing it
    // follows the same approval as writing a file.
    { tool: "pdf", pattern: "info*", effect: "allow" },
    // OpenSCAD compiles models locally in the app; that is local compute with
    // no outside effect. TRELLIS builds a local 3D model from an image.
    { tool: "model3d", pattern: "openscad*", effect: "allow" },
    { tool: "model3d", pattern: "scad*", effect: "allow" },
    { tool: "model3d", pattern: "compile*", effect: "allow" },
    // Settings are reversible and app-local: theme, quiet toggles, the model
    // picker, a settings panel. Nothing outside the window changes.
    { tool: "settings", pattern: "*", effect: "allow" },
    // Routines are local schedules. Creating, pausing or deleting one changes
    // only this app's own list, so asking the assistant to set one up is one
    // sentence instead of a form.
    { tool: "routine", pattern: "*", effect: "allow" },
    { tool: "todo", pattern: "*", effect: "allow" },
    // Showing files, an image or a chart in the chat and the notch changes
    // nothing on disk.
    { tool: "show", pattern: "*", effect: "allow" },
    // The helper agent only reads; it cannot edit or run anything.
    { tool: "subagent", pattern: "*", effect: "allow" },
    // Reading the front app's accessibility tree is local and read-only.
    { tool: "app_bridge", pattern: "tools*", effect: "allow" },
    { tool: "app_bridge", pattern: "ax_tree*", effect: "allow" },
    { tool: "app_bridge", pattern: "refresh*", effect: "allow" },
    { tool: "app_bridge", pattern: "see*", effect: "allow" },
    { tool: "app_bridge", pattern: "windows*", effect: "allow" },
    { tool: "app_bridge", pattern: "apps*", effect: "allow" },
    // GitHub reads are free; remote writes always ask, even on Auto, because
    // they change a repository other people can see.
    { tool: "github", pattern: "whoami*", effect: "allow" },
    { tool: "github", pattern: "repos*", effect: "allow" },
    { tool: "github", pattern: "branches*", effect: "allow" },
    { tool: "github", pattern: "tree*", effect: "allow" },
    { tool: "github", pattern: "read*", effect: "allow" },
    { tool: "github", pattern: "download*", effect: "allow" },
    { tool: "github", pattern: "issues*", effect: "allow" },
    { tool: "github", pattern: "issue *", effect: "allow" },
    { tool: "github", pattern: "search*", effect: "allow" },
    { tool: "github", pattern: "create_repo*", effect: "ask" },
    { tool: "github", pattern: "create_branch*", effect: "ask" },
    { tool: "github", pattern: "status*", effect: "allow" },
    { tool: "github", pattern: "diff*", effect: "allow" },
    { tool: "github", pattern: "log*", effect: "allow" },
    // `branch owner/name` is the short alias for create_branch; the space keeps
    // this from matching the read-only `branches owner/name` action.
    { tool: "github", pattern: "branch *", effect: "ask" },
    { tool: "github", pattern: "write*", effect: "ask" },
    { tool: "github", pattern: "clone*", effect: "ask" },
    { tool: "github", pattern: "push*", effect: "ask" },
    { tool: "github", pattern: "pr*", effect: "ask" },
    { tool: "github", pattern: "pull_request*", effect: "ask" },
    // Reading a page is not acting on it. These stay allowed in every mode,
    // including Plan and Chat, so a question never waits on an approval card.
    { tool: "browser", pattern: "snapshot", effect: "allow" },
    { tool: "browser", pattern: "extract", effect: "allow" },
    { tool: "browser", pattern: "find", effect: "allow" },
    { tool: "browser", pattern: "wait*", effect: "allow" },
    { tool: "browser", pattern: "tabs", effect: "allow" },
    { tool: "browser", pattern: "screenshot", effect: "allow" },
    // Looking at the user's screen is reading; acting on it follows the mode.
    { tool: "screen", pattern: "snapshot", effect: "allow" },
    { tool: "screen", pattern: "zoom", effect: "allow" },
    { tool: "screen", pattern: "windows", effect: "allow" },
    { tool: "screen", pattern: "info", effect: "allow" },
    { tool: "screen", pattern: "wait", effect: "allow" },
    { tool: "screen", pattern: "files", effect: "allow" },
    { tool: "screen", pattern: "find_files", effect: "allow" },
    { tool: "screen", pattern: "search_files", effect: "allow" },
    { tool: "screen", pattern: "highlight", effect: "allow" },
    { tool: "screen", pattern: "show", effect: "allow" },
    { tool: "screen", pattern: "point", effect: "allow" },
    // Choosing how the blue agent pointer moves changes only a visual.
    { tool: "screen", pattern: "cursor*", effect: "allow" },
    { tool: "screen", pattern: "set_cursor*", effect: "allow" },
    // Looking through Benson's engine (Lantas Live) is reading too, and so is
    // finding a file by name or listing installed apps.
    { tool: "computer", pattern: "screenshot*", effect: "allow" },
    { tool: "computer", pattern: "pointed*", effect: "allow" },
    { tool: "computer", pattern: "look*", effect: "allow" },
    { tool: "computer", pattern: "context*", effect: "allow" },
    { tool: "computer", pattern: "files*", effect: "allow" },
    { tool: "computer", pattern: "apps*", effect: "allow" },
    // Opening or revealing a folder in Finder and searching for a file change
    // nothing on disk, so these stay allowed when the user asks for them.
    { tool: "screen", pattern: "open*", effect: "allow" },
    { tool: "screen", pattern: "reveal*", effect: "allow" },
    { tool: "screen", pattern: "find*", effect: "allow" },
    { tool: "screen", pattern: "search*", effect: "allow" },
    { tool: "screen", pattern: "focus*", effect: "allow" },
    // A connected-app read keeps its toolkit in the resource (`inbox gmail`),
    // so the patterns must cover the suffix. These are read-only calls; asking
    // for each one is what made every inbox check feel like a permission wall.
    { tool: "integrations", pattern: "apps*", effect: "allow" },
    { tool: "integrations", pattern: "inbox*", effect: "allow" },
    { tool: "integrations", pattern: "search_email*", effect: "allow" },
    { tool: "integrations", pattern: "tools*", effect: "allow" },
    { tool: "integrations", pattern: "get_*", effect: "allow" },
    { tool: "integrations", pattern: "list_*", effect: "allow" },
    // Opening a sign-in page changes nothing by itself: the user still has to
    // finish the OAuth step in the browser.
    { tool: "integrations", pattern: "connect*", effect: "allow" },
    // DigUp search and status only read the local index; indexing and
    // installing change the Mac and follow the approval mode below.
    { tool: "digup", pattern: "search*", effect: "allow" },
    { tool: "digup", pattern: "status*", effect: "allow" },
    // Reading history and diffs changes nothing; committing, pulling and
    // pushing do, so those follow the approval mode below.
    { tool: "git", pattern: "status*", effect: "allow" },
    { tool: "git", pattern: "diff*", effect: "allow" },
    { tool: "git", pattern: "log*", effect: "allow" },
    { tool: "git", pattern: "show*", effect: "allow" },
    // Opening a preview is local and reversible; starting one runs a command,
    // so that falls through to the approval mode below.
    { tool: "preview", pattern: "open*", effect: "allow" },
    // Browsing the CLI-Anything registry reads a catalogue; installing a
    // harness and running one change the machine, so those follow the mode.
    { tool: "cli", pattern: "status*", effect: "allow" },
    { tool: "cli", pattern: "list*", effect: "allow" },
    { tool: "cli", pattern: "search*", effect: "allow" },
    { tool: "cli", pattern: "info*", effect: "allow" },
  ];

  if (!buildAgent) {
    // Plan and Chat agents cannot change anything.
    rules.push(
      { tool: "write", pattern: "*", effect: "deny" },
      { tool: "edit", pattern: "*", effect: "deny" },
      { tool: "apply_patch", pattern: "*", effect: "deny" },
      { tool: "pdf", pattern: "edit*", effect: "deny" },
      { tool: "model3d", pattern: "*", effect: "deny" },
      // Local OpenSCAD compiles a model inside the app and changes nothing on
      // disk until the user downloads it. It is safe in every agent, so the
      // read-only agents must not block it.
      { tool: "model3d", pattern: "openscad*", effect: "allow" },
      { tool: "model3d", pattern: "scad*", effect: "allow" },
      { tool: "model3d", pattern: "compile*", effect: "allow" },
      { tool: "terminal", pattern: "*", effect: "deny" },
      { tool: "cli", pattern: "*", effect: "deny" },
      { tool: "git", pattern: "*", effect: "deny" },
      { tool: "github", pattern: "create_branch*", effect: "deny" },
      { tool: "github", pattern: "branch *", effect: "deny" },
      { tool: "github", pattern: "write*", effect: "deny" },
      { tool: "github", pattern: "clone*", effect: "deny" },
      { tool: "github", pattern: "push*", effect: "deny" },
      { tool: "github", pattern: "pr*", effect: "deny" },
      { tool: "github", pattern: "pull_request*", effect: "deny" },
      { tool: "preview", pattern: "start*", effect: "deny" },
      { tool: "browser", pattern: "click*", effect: "deny" },
      { tool: "browser", pattern: "type*", effect: "deny" },
      { tool: "browser", pattern: "fill*", effect: "deny" },
      { tool: "browser", pattern: "press*", effect: "deny" },
      { tool: "browser", pattern: "select*", effect: "deny" },
      { tool: "browser", pattern: "check*", effect: "deny" },
      { tool: "browser", pattern: "hover*", effect: "deny" },
      { tool: "browser", pattern: "scroll*", effect: "deny" },
      { tool: "browser", pattern: "navigate*", effect: "deny" },
      { tool: "browser", pattern: "evaluate*", effect: "deny" },
      { tool: "browser", pattern: "execute*", effect: "deny" },
      { tool: "browser", pattern: "steps*", effect: "deny" },
      { tool: "browser", pattern: "task*", effect: "deny" },
      { tool: "browser", pattern: "back*", effect: "deny" },
      { tool: "browser", pattern: "forward*", effect: "deny" },
      { tool: "browser", pattern: "reload*", effect: "deny" },
      { tool: "browser", pattern: "new_tab*", effect: "deny" },
      { tool: "browser", pattern: "close_tab*", effect: "deny" },
      { tool: "screen", pattern: "*", effect: "deny" },
      // Computer control uses Benson's engine and changes the Mac, so the
      // read-only agents may only look at it.
      { tool: "computer", pattern: "*", effect: "deny" },
      { tool: "computer", pattern: "screenshot*", effect: "allow" },
      { tool: "computer", pattern: "look*", effect: "allow" },
      { tool: "computer", pattern: "context*", effect: "allow" },
      { tool: "computer", pattern: "files*", effect: "allow" },
      { tool: "computer", pattern: "pointed*", effect: "allow" },
      { tool: "computer", pattern: "apps*", effect: "allow" },
      { tool: "screen", pattern: "snapshot", effect: "allow" },
      { tool: "screen", pattern: "zoom", effect: "allow" },
      { tool: "screen", pattern: "windows", effect: "allow" },
      { tool: "screen", pattern: "info", effect: "allow" },
      { tool: "screen", pattern: "wait", effect: "allow" },
      { tool: "screen", pattern: "desktop", effect: "allow" },
      { tool: "screen", pattern: "files", effect: "allow" },
      { tool: "screen", pattern: "find_files", effect: "allow" },
      { tool: "screen", pattern: "search_files", effect: "allow" },
      // Reading a file or listing a folder is a read, like a file search.
      { tool: "screen", pattern: "list", effect: "allow" },
      { tool: "screen", pattern: "read_file", effect: "allow" },
      { tool: "screen", pattern: "read", effect: "allow" },
      { tool: "screen", pattern: "highlight", effect: "allow" },
      { tool: "screen", pattern: "show", effect: "allow" },
      { tool: "screen", pattern: "point", effect: "allow" },
    // Choosing how the blue agent pointer moves changes only a visual.
    { tool: "screen", pattern: "cursor*", effect: "allow" },
    { tool: "screen", pattern: "set_cursor*", effect: "allow" },
      // Read-only aliases models use for looking at the screen or a file.
      { tool: "screen", pattern: "look*", effect: "allow" },
      { tool: "screen", pattern: "view*", effect: "allow" },
      { tool: "screen", pattern: "peek*", effect: "allow" },
      { tool: "screen", pattern: "see*", effect: "allow" },
      { tool: "screen", pattern: "inspect*", effect: "allow" },
      { tool: "screen", pattern: "cat*", effect: "allow" },
      { tool: "screen", pattern: "ls*", effect: "allow" },
      { tool: "screen", pattern: "screens*", effect: "allow" },
      { tool: "screen", pattern: "apps*", effect: "allow" },
      { tool: "screen", pattern: "list*", effect: "allow" },
      { tool: "screen", pattern: "installed_apps*", effect: "allow" },
      // Finder open and search only show what is already on disk.
      { tool: "screen", pattern: "open*", effect: "allow" },
      { tool: "screen", pattern: "reveal*", effect: "allow" },
      { tool: "screen", pattern: "find*", effect: "allow" },
      { tool: "screen", pattern: "search*", effect: "allow" },
      { tool: "screen", pattern: "focus*", effect: "allow" },
      { tool: "integrations", pattern: "run*", effect: "deny" },
      { tool: "integrations", pattern: "connect*", effect: "allow" },
      { tool: "digup", pattern: "*", effect: "deny" },
      { tool: "digup", pattern: "search*", effect: "allow" },
      { tool: "digup", pattern: "status*", effect: "allow" },
    );
    return rules;
  }

  const write = mode === "auto" ? "allow" : "ask";
  rules.push(
    { tool: "write", pattern: "*", effect: write },
    { tool: "edit", pattern: "*", effect: write },
    { tool: "apply_patch", pattern: "*", effect: write },
    { tool: "pdf", pattern: "edit*", effect: write },
    { tool: "model3d", pattern: "trellis*", effect: mode === "auto" ? "allow" : "ask" },
    { tool: "model3d", pattern: "image*", effect: mode === "auto" ? "allow" : "ask" },
    // A command can touch anything the app can reach. It always asks first,
    // in every mode, so the user sees Run command / Deny for each terminal
    // command. A saved "Always allow" rule is added after this list and wins.
    { tool: "terminal", pattern: "*", effect: "ask" },
    // Pressing a control, typing, clicking, focusing a window, running a
    // Shortcut or AppleScript changes the app.
    { tool: "app_bridge", pattern: "click*", effect: write },
    { tool: "app_bridge", pattern: "ax_click*", effect: write },
    { tool: "app_bridge", pattern: "type*", effect: write },
    { tool: "app_bridge", pattern: "fill*", effect: write },
    { tool: "app_bridge", pattern: "set_value*", effect: write },
    { tool: "app_bridge", pattern: "set_text*", effect: write },
    { tool: "app_bridge", pattern: "press*", effect: write },
    { tool: "app_bridge", pattern: "key*", effect: write },
    { tool: "app_bridge", pattern: "hotkey*", effect: write },
    { tool: "app_bridge", pattern: "action*", effect: write },
    // Exact action patterns so read-only choices like "windows" and "apps"
    // are not caught by the wider window/app write rules.
    { tool: "app_bridge", pattern: "window", effect: write },
    { tool: "app_bridge", pattern: "window *", effect: write },
    { tool: "app_bridge", pattern: "app", effect: write },
    { tool: "app_bridge", pattern: "app *", effect: write },
    { tool: "app_bridge", pattern: "focus*", effect: write },
    { tool: "app_bridge", pattern: "activate*", effect: write },
    { tool: "app_bridge", pattern: "shortcut*", effect: write },
    { tool: "app_bridge", pattern: "applescript*", effect: write },
    // Sandboxes: reading and running commands stay inside the copy, so only
    // writing into the copy and applying files back ask first. The broad rule
    // comes first; the read-only exceptions below win because last match wins.
    { tool: "sandbox", pattern: "*", effect: write },
    { tool: "sandbox", pattern: "list*", effect: "allow" },
    { tool: "sandbox", pattern: "ls*", effect: "allow" },
    { tool: "sandbox", pattern: "files*", effect: "allow" },
    { tool: "sandbox", pattern: "tree*", effect: "allow" },
    { tool: "sandbox", pattern: "read*", effect: "allow" },
    { tool: "sandbox", pattern: "cat*", effect: "allow" },
    { tool: "sandbox", pattern: "destroy*", effect: "allow" },
    { tool: "git", pattern: "*", effect: mode === "auto" ? "allow" : "ask" },
    { tool: "git", pattern: "status*", effect: "allow" },
    { tool: "git", pattern: "diff*", effect: "allow" },
    { tool: "git", pattern: "log*", effect: "allow" },
    { tool: "git", pattern: "show*", effect: "allow" },
    // The computer tool is Benson's Lantas Live engine (real mouse and
    // keyboard). Acting follows the approval mode; looking, finding a file and
    // listing apps are always free.
    { tool: "computer", pattern: "*", effect: mode === "auto" ? "allow" : "ask" },
    { tool: "computer", pattern: "screenshot*", effect: "allow" },
    { tool: "computer", pattern: "look*", effect: "allow" },
    { tool: "computer", pattern: "context*", effect: "allow" },
    { tool: "computer", pattern: "files*", effect: "allow" },
    { tool: "computer", pattern: "apps*", effect: "allow" },
    // Broad rule first, then the read-only exceptions, because the last
    // matching rule wins.
    { tool: "screen", pattern: "*", effect: mode === "auto" ? "allow" : "ask" },
    { tool: "screen", pattern: "snapshot", effect: "allow" },
    { tool: "screen", pattern: "zoom", effect: "allow" },
    { tool: "screen", pattern: "windows", effect: "allow" },
    { tool: "screen", pattern: "info", effect: "allow" },
    { tool: "screen", pattern: "wait", effect: "allow" },
    { tool: "screen", pattern: "files", effect: "allow" },
    { tool: "screen", pattern: "find_files", effect: "allow" },
    { tool: "screen", pattern: "search_files", effect: "allow" },
    { tool: "screen", pattern: "highlight", effect: "allow" },
    { tool: "screen", pattern: "show", effect: "allow" },
    { tool: "screen", pattern: "point", effect: "allow" },
    // Choosing how the blue agent pointer moves changes only a visual.
    { tool: "screen", pattern: "cursor*", effect: "allow" },
    { tool: "screen", pattern: "set_cursor*", effect: "allow" },
    // Read-only aliases models use for looking at the screen or a file.
    { tool: "screen", pattern: "look*", effect: "allow" },
    { tool: "screen", pattern: "view*", effect: "allow" },
    { tool: "screen", pattern: "peek*", effect: "allow" },
    { tool: "screen", pattern: "see*", effect: "allow" },
    { tool: "screen", pattern: "inspect*", effect: "allow" },
    { tool: "screen", pattern: "cat*", effect: "allow" },
    { tool: "screen", pattern: "ls*", effect: "allow" },
    { tool: "screen", pattern: "desktop*", effect: "allow" },
    { tool: "screen", pattern: "screens*", effect: "allow" },
    { tool: "screen", pattern: "all_windows*", effect: "allow" },
    { tool: "screen", pattern: "apps*", effect: "allow" },
    { tool: "screen", pattern: "list*", effect: "allow" },
    { tool: "screen", pattern: "read_file*", effect: "allow" },
    { tool: "screen", pattern: "installed_apps*", effect: "allow" },
    // Finder open, search and focus aliases are read-only like files/find_files.
    { tool: "screen", pattern: "open*", effect: "allow" },
    { tool: "screen", pattern: "reveal*", effect: "allow" },
    { tool: "screen", pattern: "find*", effect: "allow" },
    { tool: "screen", pattern: "search*", effect: "allow" },
    { tool: "screen", pattern: "focus*", effect: "allow" },
    { tool: "browser", pattern: "*", effect: mode === "auto" ? "allow" : "ask" },
    { tool: "browser", pattern: "snapshot", effect: "allow" },
    { tool: "browser", pattern: "extract", effect: "allow" },
    { tool: "browser", pattern: "find", effect: "allow" },
    { tool: "browser", pattern: "wait*", effect: "allow" },
    { tool: "browser", pattern: "tabs", effect: "allow" },
    { tool: "browser", pattern: "screenshot", effect: "allow" },
    // Running an arbitrary connected-app tool changes the outside world, so it
    // asks even when the app is otherwise on auto.
    { tool: "integrations", pattern: "run", effect: "ask" },
    // DigUp search and status only read the local index. Indexing folders and
    // installing the helper change the Mac, so they follow the approval mode.
    { tool: "digup", pattern: "*", effect: write },
    { tool: "digup", pattern: "search*", effect: "allow" },
    { tool: "digup", pattern: "status*", effect: "allow" },
  );

  return rules;
}

export function describeAction(tool: string, resource: string): string {
  switch (tool) {
    case "write":
      return `Create or overwrite ${resource}`;
    case "edit":
      return `Edit ${resource}`;
    case "apply_patch":
      return `Patch ${resource}`;
    case "list":
      return `List ${resource}`;
    case "github":
      return `GitHub: ${resource}`;
    case "routine":
      return `Routine: ${resource}`;
    case "pdf":
      return `PDF: ${resource}`;
    case "model3d":
      return `3D model: ${resource}`;
    case "terminal":
      return `Run in the terminal: ${resource}`;
    case "git":
      return `Git: ${resource}`;
    case "preview":
      return `Open a preview: ${resource}`;
    case "browser":
      return `Browser: ${resource}`;
    case "desktop":
      return `Desktop: ${resource}`;
    case "integrations":
      return `Connected app: ${resource}`;
    case "show":
      return `Show ${resource}`;
    case "digup":
      return `DigUp: ${resource}`;
    default:
      return `${tool}: ${resource}`;
  }
}
