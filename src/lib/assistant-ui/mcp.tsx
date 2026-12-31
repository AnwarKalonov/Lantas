"use client";

import { useEffect, useMemo, type ReactNode } from "react";
import { AuiConfig, AuiProvider, useAui } from "@assistant-ui/react";
import {
  McpManagerResource,
  McpOAuthCallback,
  type MCPConnector,
} from "@assistant-ui/react-mcp";

/**
 * guides/user-managed-mcp — user-managed MCP servers for an assistant-ui
 * runtime.
 *
 * Lantas already has its own MCP manager in Settings. This layer is the
 * assistant-ui-native one: the `McpConfigDialog` component from the registry
 * reads the `mcp` scope mounted here, lets the user add Streamable HTTP
 * servers, keeps them in `localStorage` (McpLocalStorage, the default), and
 * registers connected tools as frontend tools on the thread.
 *
 * Preset connectors are intentionally empty: the guide says not to ship the
 * example URLs. Add `defineConnector({ id, name, url, auth })` entries here if
 * Lantas wants one-click presets.
 */
export const LANTAS_MCP_CONNECTORS: MCPConnector[] = [];

/**
 * Mounts the assistant-ui MCP manager into the existing runtime client.
 * Render it inside `AssistantRuntimeProvider` (the provider that holds the
 * chat runtime), with `McpConfigDialog` somewhere underneath it.
 */
export function LantasMcpProvider({
  children,
  connectors = LANTAS_MCP_CONNECTORS,
}: {
  children: ReactNode;
  connectors?: MCPConnector[];
}) {
  const aui = useAui();
  // One manager per connectors list. Rebuilding it on every render would
  // re-register the MCP scope and can spin the provider.
  const config = useMemo(
    () =>
      AuiConfig({
        mcp: McpManagerResource({ connectors }),
      }),
    [connectors],
  );
  return (
    <AuiProvider extends={aui} config={config}>
      {children}
    </AuiProvider>
  );
}

/** True when the page is the OAuth redirect path `/mcp/callback`. */
export function isMcpOAuthCallbackPath(): boolean {
  if (typeof window === "undefined") return false;
  return window.location.pathname.replace(/\/+$/, "") === "/mcp/callback";
}

/**
 * Completes an MCP OAuth redirect. Render this on the `/mcp/callback` route
 * inside `LantasMcpProvider`; `McpOAuthCallback` exchanges the code and then
 * sends the browser back to `returnTo`. The SPA has no router, so a
 * `popstate` event tells the app the URL changed.
 */
export function LantasMcpOAuthCallback({
  returnTo = "/",
  children,
}: {
  returnTo?: string;
  children?: ReactNode;
}) {
  useEffect(() => {
    if (typeof window === "undefined") return;
    window.addEventListener("popstate", () => undefined);
  }, []);
  return (
    <McpOAuthCallback
      onComplete={() => {
        window.history.replaceState({}, "", returnTo);
        window.dispatchEvent(new PopStateEvent("popstate"));
      }}
      onError={() => {
        window.history.replaceState({}, "", returnTo);
        window.dispatchEvent(new PopStateEvent("popstate"));
      }}
    >
      {() => children ?? null}
    </McpOAuthCallback>
  );
}
