import { FormEvent, useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { getJSON } from "../api";

type Msg = { role: "user" | "assistant"; content: string; tools?: string[]; releases?: string[]; error?: string };
type Status = { available: boolean; detail?: string; disclaimer: string; model?: string };

const TOOL_LABEL: Record<string, string> = {
  list_indicators: "catálogo", get_kpis: "KPIs", get_series: "serie", get_view: "tabla analítica",
  get_lineage: "linaje", list_releases: "publicaciones",
};
const SUGGESTIONS = [
  "¿Cómo va la inflación de Colombia frente a la meta del Banco de la República?",
  "Compara el crecimiento del PIB de Colombia con Chile, Perú y Brasil en los últimos 5 años.",
  "¿Qué componentes de la demanda explicaron el último dato del PIB?",
  "¿De dónde sale el último dato de inflación y ha sido revisado?",
];

/** Lee un stream SSE de un POST (EventSource solo admite GET). */
async function* readSSE(res: Response) {
  const reader = res.body!.getReader();
  const dec = new TextDecoder();
  let buf = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true }).replace(/\r\n/g, "\n");
    let i;
    while ((i = buf.indexOf("\n\n")) >= 0) {
      const chunk = buf.slice(0, i);
      buf = buf.slice(i + 2);
      let event = "message", data = "";
      for (const line of chunk.split("\n")) {
        if (line.startsWith("event:")) event = line.slice(6).trim();
        else if (line.startsWith("data:")) data += line.slice(5).trimStart();
      }
      if (data) yield { event, data: JSON.parse(data) };
    }
  }
}

export function Assistant() {
  const [open, setOpen] = useState(false);
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const status = useQuery({ queryKey: ["chat-status"], queryFn: () => getJSON<Status>("/api/chat/status"), enabled: open });

  useEffect(() => { box.current?.scrollTo({ top: box.current.scrollHeight }); }, [msgs]);

  const update = (fn: (m: Msg) => Msg) => setMsgs((all) => [...all.slice(0, -1), fn(all[all.length - 1])]);

  async function ask(q: string) {
    if (!q.trim() || busy) return;
    const history = [...msgs.filter((m) => !m.error && m.content), { role: "user" as const, content: q.trim() }];
    setMsgs([...msgs, { role: "user", content: q.trim() }, { role: "assistant", content: "", tools: [] }]);
    setInput("");
    setBusy(true);
    try {
      const res = await fetch("/api/chat", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ messages: history.slice(-12).map(({ role, content }) => ({ role, content })) }),
      });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        update((m) => ({ ...m, error: d.detail ?? `Error ${res.status}` }));
        return;
      }
      for await (const { event, data } of readSSE(res)) {
        if (event === "text") update((m) => ({ ...m, content: m.content + data.delta }));
        else if (event === "tool") update((m) => ({ ...m, tools: [...(m.tools ?? []), TOOL_LABEL[data.name] ?? data.name] }));
        else if (event === "done") update((m) => ({ ...m, releases: data.releases }));
        else if (event === "error") update((m) => ({ ...m, error: data.detail }));
      }
    } catch (e) {
      update((m) => ({ ...m, error: (e as Error).message }));
    } finally {
      setBusy(false);
    }
  }

  const submit = (e: FormEvent) => { e.preventDefault(); ask(input); };

  if (!open) return <button className="ai-fab" onClick={() => setOpen(true)}>✦ Pregúntele a los datos</button>;
  return (
    <div className="ai-panel" role="dialog" aria-label="Asistente de datos">
      <div className="ai-head">
        <h2>Asistente de datos <span className="chip">IA</span></h2>
        {msgs.length > 0 && <button className="src-btn" onClick={() => setMsgs([])} disabled={busy}>Nueva</button>}
        <button className="x-btn" aria-label="Cerrar" onClick={() => setOpen(false)}>×</button>
      </div>
      <div className="ai-msgs" ref={box} aria-live="polite">
        {status.data && !status.data.available && (
          <div className="msg assistant">El asistente no está disponible en este entorno. {status.data.detail}</div>
        )}
        {msgs.length === 0 && status.data?.available !== false && (
          <>
            <div className="msg assistant">
              Hola. Respondo con las cifras publicadas en este sitio y cito la publicación (release) de cada dato.
              Puede preguntar por ejemplo:
            </div>
            <div className="suggest">{SUGGESTIONS.map((s) => <button key={s} onClick={() => ask(s)}>{s}</button>)}</div>
          </>
        )}
        {msgs.map((m, i) => (
          <div key={i} className={`msg ${m.role}`}>
            {m.tools && m.tools.length > 0 && <div className="tools">{m.tools.map((t, j) => <span className="chip" key={j}>consultó {t}</span>)}</div>}
            {m.content || (m.role === "assistant" && busy && i === msgs.length - 1 && !m.error ? "Consultando los datos…" : "")}
            {m.error && <div style={{ color: "var(--bad)" }}>{m.error}</div>}
            {m.releases && m.releases.length > 0 && (
              <div className="cites">Releases consultadas: {m.releases.slice(0, 8).join(" · ")}{m.releases.length > 8 ? ` y ${m.releases.length - 8} más` : ""}</div>
            )}
          </div>
        ))}
      </div>
      <div className="ai-foot">
        <form onSubmit={submit}>
          <textarea value={input} onChange={(e) => setInput(e.target.value)} placeholder="Escriba su pregunta…" maxLength={2000}
            onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); ask(input); } }}
            disabled={busy || status.data?.available === false} aria-label="Pregunta" />
          <button className="btn" disabled={busy || !input.trim() || status.data?.available === false}>Enviar</button>
        </form>
        <div className="disclaimer">{status.data?.disclaimer ?? "Respuestas generadas por IA; verifique cada dato con el botón «Fuente»."} No constituye asesoría de inversión.</div>
      </div>
    </div>
  );
}
