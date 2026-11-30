import { useEffect, useRef, useState, type FormEvent } from "react";
import { mcpRequest } from "../api/client";
import { lookupEntity, isKnownEntityType } from "../entities/lookup";
import { diagnosticEntries, clearDiagnostics, onDiagnostics } from "../hermes/diagnostics";
import { hermesRequest, subscribeHermes } from "../hermes/hermes";
import { supabase } from "../supabase/client";
import { isDeveloperMode } from "./developerMode";

function objectInput(text: string): Record<string, unknown> {
  const value: unknown = JSON.parse(text || "{}");
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Expected a JSON object");
  return value as Record<string, unknown>;
}

function headersInput(text: string): Record<string, string> {
  const headers = objectInput(text);
  if (Object.values(headers).some((value) => typeof value !== "string")) throw new Error("Header values must be strings");
  return headers as Record<string, string>;
}

function DebuggerPanel() {
  const [entries, setEntries] = useState(diagnosticEntries);
  const [tab, setTab] = useState<"Hermes" | "Entity">("Hermes");
  const [method, setMethod] = useState("GET");
  const [uri, setUri] = useState("hm://");
  const [query, setQuery] = useState("");
  const [headers, setHeaders] = useState("{}");
  const [payload, setPayload] = useState("");
  const [service, setService] = useState("lookup");
  const [target, setTarget] = useState("");
  const [command, setCommand] = useState("");
  const [input, setInput] = useState("{}");
  const [result, setResult] = useState("");
  const [busy, setBusy] = useState(false);
  const stop = useRef<(() => void) | null>(null);
  const mounted = useRef(false);
  const subscription = useRef(0);

  useEffect(() => onDiagnostics(() => setEntries(diagnosticEntries())), []);
  useEffect(() => {
    const subscriptionRef = subscription;
    mounted.current = true;
    return () => { mounted.current = false; subscriptionRef.current++; stop.current?.(); };
  }, []);

  const show = (value: unknown) => setResult(JSON.stringify(value, null, 2) ?? String(value));

  async function sendHermes(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    try {
      const requestUri = query ? `${uri}${uri.includes("?") ? "&" : "?"}${query.replace(/^\?/, "")}` : uri;
      const requestHeaders = headersInput(headers);
      if (method === "SUB") {
        stop.current?.();
        stop.current = null;
        const sequence = ++subscription.current;
        const unsubscribe = await subscribeHermes(requestUri, (message) => show(message));
        if (!mounted.current || sequence !== subscription.current) { unsubscribe(); return; }
        stop.current = unsubscribe;
        show({ subscribed: requestUri });
      } else {
        show(await hermesRequest({ uri: requestUri, method, headers: requestHeaders, body: payload || undefined }));
      }
    } catch (error) {
      show({ error: error instanceof Error ? error.message : String(error) });
    } finally { setBusy(false); }
  }

  async function sendEntity(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    try {
      const args = objectInput(input);
      if (service === "lookup") {
        if (!isKnownEntityType(target)) throw new Error("Unknown entity type");
        show(await lookupEntity(target, command));
      } else if (service === "mcp") {
        show(await mcpRequest(command, args, { appId: target || undefined }));
      } else if (service === "graphql") {
        const { data, error } = await supabase.schema("graphql_public" as never).rpc("graphql" as never, { query: command, variables: args } as never);
        show(error ?? data);
      } else {
        if (!target.startsWith("/") || target.startsWith("//") || target.includes("..") || target.includes("#")) throw new Error("Enter a relative gateway path beginning with /");
        if (!["GET", "POST", "PUT", "PATCH", "DELETE"].includes(method)) throw new Error("Select an HTTP method");
        const { data, error } = await supabase.functions.invoke(`app-api${target}`, {
          method: method as "GET" | "POST" | "PUT" | "PATCH" | "DELETE",
          headers: headersInput(headers),
          ...(method === "GET" ? {} : { body: args }),
        });
        show(error ?? data);
      }
    } catch (error) {
      show({ error: error instanceof Error ? error.message : String(error) });
    } finally { setBusy(false); }
  }

  const maxDuration = Math.max(1, ...entries.map((entry) => entry.duration));
  return (
    <details style={{ position: "fixed", right: 12, bottom: 12, zIndex: 10000, background: "Canvas", color: "CanvasText", border: "1px solid", padding: 8, maxWidth: "min(95vw, 680px)", maxHeight: "85vh", overflow: "auto" }}>
      <summary>Communication debugger</summary>
      <p>Local diagnostics may contain sensitive paths and results. Requests can change or delete data.</p>
      <p><a href="https://drsounds.github.io/gondol/hermes/" target="_blank" rel="noreferrer">Hermes docs</a>{" · "}<a href="https://drsounds.github.io/gondol/guide/functions" target="_blank" rel="noreferrer">Entity and MCP docs</a>{" · "}<a href="https://drsounds.github.io/gondol/guide/api" target="_blank" rel="noreferrer">REST docs</a></p>
      <button type="button" onClick={() => setTab("Hermes")}>Hermes</button>{" "}
      <button type="button" onClick={() => setTab("Entity")}>Entity server</button>
      {tab === "Hermes" ? (
        <form onSubmit={sendHermes}>
          <label>Method <select value={method} onChange={(e) => setMethod(e.target.value)}>{["GET", "POST", "PUT", "PATCH", "DELETE", "PUB", "SUB"].map((item) => <option key={item}>{item}</option>)}</select></label>{" "}
          <label>URI <input value={uri} onChange={(e) => setUri(e.target.value)} /></label>{" "}
          <label>Query <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="limit=10" /></label>
          <label>Headers (JSON) <textarea value={headers} onChange={(e) => setHeaders(e.target.value)} /></label>
          <label>Payload <textarea value={payload} onChange={(e) => setPayload(e.target.value)} /></label>
          <button disabled={busy}>Send</button>{" "}
          <button type="button" onClick={() => { subscription.current++; stop.current?.(); stop.current = null; }}>Stop subscription</button>
        </form>
      ) : (
        <form onSubmit={sendEntity}>
          <label>Service <select value={service} onChange={(e) => setService(e.target.value)}><option value="lookup">Lookup</option><option value="mcp">MCP</option><option value="graphql">GraphQL</option><option value="rest">REST gateway</option></select></label>{" "}
          {service !== "graphql" && <label>{service === "lookup" ? "Entity type" : service === "mcp" ? "App ID (optional)" : "Gateway path"} <input value={target} onChange={(e) => setTarget(e.target.value)} /></label>}
          {service !== "rest" && <label>{service === "lookup" ? "Key" : service === "mcp" ? "MCP method" : "GraphQL query"} <textarea value={command} onChange={(e) => setCommand(e.target.value)} /></label>}
          {service === "rest" && <><label>Method <select value={method} onChange={(e) => setMethod(e.target.value)}>{["GET", "POST", "PUT", "PATCH", "DELETE"].map((item) => <option key={item}>{item}</option>)}</select></label><label>Headers (JSON, including OAuth token) <textarea value={headers} onChange={(e) => setHeaders(e.target.value)} /></label></>}
          {service !== "lookup" && <label>{service === "graphql" ? "Variables" : service === "mcp" ? "Parameters" : "Body"} (JSON object) <textarea value={input} onChange={(e) => setInput(e.target.value)} /></label>}
          <button disabled={busy}>Run</button>
        </form>
      )}
      <pre style={{ maxHeight: 180, overflow: "auto", whiteSpace: "pre-wrap" }}>{result}</pre>
      <h3>Traffic and latency</h3>
      <button type="button" onClick={clearDiagnostics}>Clear</button>
      <div style={{ maxHeight: 200, overflow: "auto" }}>
        {entries.slice().reverse().map((entry, index) => <div key={`${entry.time}-${index}`}><small>{entry.time} {entry.transport} {entry.method} {entry.target} {entry.status ?? "—"} {entry.duration.toFixed(1)} ms</small><div style={{ background: "currentColor", height: 3, width: `${Math.max(1, entry.duration / maxDuration * 100)}%` }} /></div>)}
      </div>
    </details>
  );
}

export function CommunicationDebugger() {
  const [enabled, setEnabled] = useState(false);
  useEffect(() => {
    const sync = () => {
      const active = isDeveloperMode();
      setEnabled(active);
      if (!active) clearDiagnostics();
    };
    const observer = new MutationObserver(sync);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-developer-mode"] });
    sync();
    return () => observer.disconnect();
  }, []);
  return enabled ? <DebuggerPanel /> : null;
}
