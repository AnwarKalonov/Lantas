import { useStore } from "../lib/store";
import { Icon } from "./Icons";
import { McpManager } from "./McpManager";
import { ComposioPanel } from "./ComposioPanel";
import { GitHubPanel } from "./GitHubPanel";
import { GooglePanel } from "./GooglePanel";

export function IntegrationsView() {
  const { state, setView } = useStore();
  const active = state.mcpServers.filter((server) => server.enabled).length;

  return (
    <div className="page integrations-page">
      <header className="page-head">
        <div>
          <h1>Marketplace</h1>
          <p className="page-lede">
            Add a tool the model can call. The MCP market is first; the apps you already use are
            below it. Everything here stays on this Mac.
          </p>
        </div>
        <span className="page-meta">
          {state.mcpServers.length
            ? `${active} of ${state.mcpServers.length} MCP on`
            : "No MCP servers yet"}
        </span>
      </header>

      <div className="page-body">
        <McpManager />

        <section className="page-section">
          <div className="section-head">
            <h2>Your apps</h2>
            <span className="section-meta">Mail, chat, docs and code</span>
          </div>
          <ComposioPanel />
          <GitHubPanel />
          <GooglePanel />
        </section>

        <section className="page-section">
          <div className="section-head">
            <h2>Skills</h2>
            <button type="button" className="text-button" onClick={() => setView("skills")}>
              Open skills
            </button>
          </div>
          <p className="page-note">
            {state.skills.filter((skill) => skill.enabled).length} skills are attached to new runs.
            Tools are what the model can do. Skills are how it should do them.
          </p>
        </section>

        <section className="page-section">
          <div className="section-head">
            <h2>How a server connects</h2>
          </div>
          <ul className="plain-list">
            <li>
              <span className="plain-term">Remote</span>
              <span>
                An HTTP server is called through the app's HTTP bridge, which avoids browser CORS
                in the desktop build. Test sends a real <code>initialize</code> handshake.
              </span>
            </li>
            <li>
              <span className="plain-term">Local</span>
              <span>
                A local server is a process this app starts. It needs the desktop build and its
                runtime, such as <code>node</code> or <code>uv</code>.
              </span>
            </li>
            <li>
              <span className="plain-term">Keys</span>
              <span>
                A server that asks for a key reads it from its own environment. Add the key before
                you test it.
              </span>
            </li>
          </ul>
        </section>

        <p className="page-note with-icon">
          <Icon name="shield" size={14} />
          Server tokens stay in this app's local data. Treat them like any other local credential.
        </p>
      </div>
    </div>
  );
}
