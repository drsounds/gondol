import { useEffect, useRef, useState, type FormEvent } from "react";
import { mcpRequest } from "../api/client";
import { Button } from "../design-system/bungalow-79d923";
import { lookupEntity, isKnownEntityType } from "../entities/lookup";
import { EntitySheet } from "../entities/EntitySheet";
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
  const [view, setView] = useState<"Debugger" | "Traffic">("Debugger");
  const [toolTab, setToolTab] = useState<"Hermes" | "Entity">("Hermes");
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
    <div className="communication-debugger__panel">
      <p className="communication-debugger__notice">Local diagnostics may contain sensitive paths and results. Requests can change or delete data.</p>
      <div className="communication-debugger__tabs" role="tablist" aria-label="Communication debugger views">
        <button id="communication-debugger-tab" type="button" role="tab" className="search-chip" aria-selected={view === "Debugger"} aria-controls="communication-debugger-view" onClick={() => setView("Debugger")}>Debugger</button>
        <button id="communication-traffic-tab" type="button" role="tab" className="search-chip" aria-selected={view === "Traffic"} aria-controls="communication-traffic-view" onClick={() => setView("Traffic")}>Traffic</button>
      </div>
      {view === "Debugger" && (
        <div id="communication-debugger-view" role="tabpanel" aria-labelledby="communication-debugger-tab">
          <nav className="communication-debugger__links" aria-label="Debugger documentation">
            <a href="https://drsounds.github.io/gondol/hermes/" target="_blank" rel="noreferrer">Hermes docs</a>
            <a href="https://drsounds.github.io/gondol/guide/functions" target="_blank" rel="noreferrer">Entity and MCP docs</a>
            <a href="https://drsounds.github.io/gondol/guide/api" target="_blank" rel="noreferrer">REST docs</a>
          </nav>
          <div className="communication-debugger__tabs" role="tablist" aria-label="Debugger tools">
            <button id="communication-hermes-tab" type="button" role="tab" className="search-chip" aria-selected={toolTab === "Hermes"} aria-controls="communication-hermes-view" onClick={() => setToolTab("Hermes")}>Hermes</button>
            <button id="communication-entity-tab" type="button" role="tab" className="search-chip" aria-selected={toolTab === "Entity"} aria-controls="communication-entity-view" onClick={() => setToolTab("Entity")}>Entity server</button>
          </div>
          <div id={toolTab === "Hermes" ? "communication-hermes-view" : "communication-entity-view"} role="tabpanel" aria-labelledby={toolTab === "Hermes" ? "communication-hermes-tab" : "communication-entity-tab"}>
            {toolTab === "Hermes" ? (
              <form className="communication-debugger__form" onSubmit={sendHermes}>
                <label className="communication-debugger__field">Method <select className="bungalow-select" value={method} onChange={(e) => setMethod(e.target.value)}>{["GET", "POST", "PUT", "PATCH", "DELETE", "PUB", "SUB"].map((item) => <option key={item}>{item}</option>)}</select></label>
                <label className="communication-debugger__field">URI <input className="bungalow-input" value={uri} onChange={(e) => setUri(e.target.value)} /></label>
                <label className="communication-debugger__field">Query <input className="bungalow-input" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="limit=10" /></label>
                <label className="communication-debugger__field">Headers (JSON) <textarea className="bungalow-input" value={headers} onChange={(e) => setHeaders(e.target.value)} /></label>
                <label className="communication-debugger__field">Payload <textarea className="bungalow-input" value={payload} onChange={(e) => setPayload(e.target.value)} /></label>
                <div className="communication-debugger__actions">
                  <Button type="submit" disabled={busy}>Send</Button>
                  <Button type="button" variant="outline" onClick={() => { subscription.current++; stop.current?.(); stop.current = null; }}>Stop subscription</Button>
                </div>
              </form>
            ) : (
              <form className="communication-debugger__form" onSubmit={sendEntity}>
                <label className="communication-debugger__field">Service <select className="bungalow-select" value={service} onChange={(e) => setService(e.target.value)}><option value="lookup">Lookup</option><option value="mcp">MCP</option><option value="graphql">GraphQL</option><option value="rest">REST gateway</option></select></label>
                {service !== "graphql" && <label className="communication-debugger__field">{service === "lookup" ? "Entity type" : service === "mcp" ? "App ID (optional)" : "Gateway path"} <input className="bungalow-input" value={target} onChange={(e) => setTarget(e.target.value)} /></label>}
                {service !== "rest" && <label className="communication-debugger__field">{service === "lookup" ? "Key" : service === "mcp" ? "MCP method" : "GraphQL query"} <textarea className="bungalow-input" value={command} onChange={(e) => setCommand(e.target.value)} /></label>}
                {service === "rest" && <><label className="communication-debugger__field">Method <select className="bungalow-select" value={method} onChange={(e) => setMethod(e.target.value)}>{["GET", "POST", "PUT", "PATCH", "DELETE"].map((item) => <option key={item}>{item}</option>)}</select></label><label className="communication-debugger__field">Headers (JSON, including OAuth token) <textarea className="bungalow-input" value={headers} onChange={(e) => setHeaders(e.target.value)} /></label></>}
                {service !== "lookup" && <label className="communication-debugger__field">{service === "graphql" ? "Variables" : service === "mcp" ? "Parameters" : "Body"} (JSON object) <textarea className="bungalow-input" value={input} onChange={(e) => setInput(e.target.value)} /></label>}
                <div className="communication-debugger__actions"><Button type="submit" disabled={busy}>Run</Button></div>
              </form>
            )}
            {result && <pre className="communication-debugger__output">{result}</pre>}
          </div>
        </div>
      )}
      {view === "Traffic" && (
        <section id="communication-traffic-view" className="communication-debugger__results" role="tabpanel" aria-labelledby="communication-traffic-tab">
          <div className="communication-debugger__section-head">
            <h3 className="stat-label">Traffic and latency</h3>
            <Button type="button" variant="ghost" size="sm" onClick={clearDiagnostics}>Clear</Button>
          </div>
          <div className="communication-debugger__entries">
            {entries.slice().reverse().map((entry, index) => (
              <div className="communication-debugger__entry" key={`${entry.time}-${index}`}>
                <small>{entry.time} {entry.transport} {entry.method} {entry.target} {entry.status ?? "—"} {entry.duration.toFixed(1)} ms</small>
                <div className="communication-debugger__bar" style={{ width: `${Math.max(1, entry.duration / maxDuration * 100)}%` }} />
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}

export function CommunicationDebugger() {
  const [enabled, setEnabled] = useState(false);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const sync = () => {
      const active = isDeveloperMode();
      setEnabled(active);
      if (!active) {
        setOpen(false);
        clearDiagnostics();
      }
    };
    const observer = new MutationObserver(sync);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-developer-mode"] });
    sync();
    return () => observer.disconnect();
  }, []);
  return enabled ? (
    <>
      <Button className="communication-debugger__launcher" type="button" variant="outline" size="sm" aria-haspopup="dialog" aria-expanded={open} hidden={open} onClick={() => setOpen(true)}>
        Communication debugger
      </Button>
      <div className="communication-debugger" hidden={!open}>
        <EntitySheet portal={false} title="Communication debugger" onClose={() => setOpen(false)} closeLabel="Close">
          <DebuggerPanel />
        </EntitySheet>
      </div>
    </>
  ) : null;
}
