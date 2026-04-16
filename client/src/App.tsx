import { useCallback, useRef, useState } from "react";

type UploadedFile = { id: string; name: string };

type IndexResult = {
  id: string;
  name: string;
  ok: boolean;
  tree?: unknown;
  log?: string;
  error?: string;
};

export function App() {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [files, setFiles] = useState<UploadedFile[]>([]);
  const [indexing, setIndexing] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [results, setResults] = useState<IndexResult[] | null>(null);
  const [clientError, setClientError] = useState<string | null>(null);

  const onPickFiles = useCallback(async (list: FileList | null) => {
    if (!list?.length) return;
    setClientError(null);
    setUploading(true);
    try {
      const fd = new FormData();
      for (const f of list) fd.append("files", f);
      const res = await fetch("/api/upload", { method: "POST", body: fd });
      if (!res.ok) throw new Error(`Upload failed (${res.status})`);
      const data = (await res.json()) as { files: UploadedFile[] };
      setFiles((prev) => [...prev, ...data.files]);
    } catch (e) {
      setClientError((e as Error).message);
    } finally {
      setUploading(false);
    }
  }, []);

  const runIndex = useCallback(async () => {
    if (!files.length) return;
    setClientError(null);
    setIndexing(true);
    setResults(null);
    try {
      const res = await fetch("/api/index", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ids: files.map((f) => f.id) }),
      });
      const data = (await res.json()) as { results?: IndexResult[]; error?: string };
      if (!res.ok) throw new Error(data.error || `Index request failed (${res.status})`);
      setResults(data.results ?? []);
    } catch (e) {
      setClientError((e as Error).message);
    } finally {
      setIndexing(false);
    }
  }, [files]);

  return (
    <>
      <h1>PageIndex document indexer</h1>
      <p className="sub">
        Upload PDF or Markdown files, then run{" "}
        <a href="https://github.com/VectifyAI/PageIndex" target="_blank" rel="noreferrer">
          PageIndex
        </a>{" "}
        to build a tree structure. Configure <code>PAGEINDEX_ROOT</code> and your LLM keys on the
        server.
      </p>

      <section className="panel">
        <div className="row">
          <input
            ref={fileInputRef}
            type="file"
            multiple
            accept=".pdf,.md,.markdown,application/pdf,text/markdown"
            style={{ display: "none" }}
            onChange={(e) => {
              void onPickFiles(e.target.files);
              e.target.value = "";
            }}
          />
          <button
            type="button"
            className="primary"
            disabled={uploading}
            onClick={() => fileInputRef.current?.click()}
          >
            {uploading ? "Uploading…" : "Upload documents"}
          </button>
          <button type="button" disabled={!files.length || indexing} onClick={() => void runIndex()}>
            {indexing ? "Indexing…" : "Index with PageIndex"}
          </button>
        </div>
        <p className="muted" style={{ margin: "0.75rem 0 0" }}>
          Supported: <code>.pdf</code>, <code>.md</code>, <code>.markdown</code>
        </p>
      </section>

      <section className="panel">
        <strong>Uploaded files</strong>
        {files.length === 0 ? (
          <p className="muted" style={{ margin: "0.6rem 0 0" }}>
            No files yet. Use Upload documents.
          </p>
        ) : (
          <ul className="file-list">
            {files.map((f) => (
              <li key={f.id}>{f.name}</li>
            ))}
          </ul>
        )}
      </section>

      {clientError ? (
        <section className="panel">
          <div className="error">{clientError}</div>
        </section>
      ) : null}

      <section className="panel">
        <strong>Indexing results</strong>
        {!results?.length ? (
          <p className="muted" style={{ margin: "0.6rem 0 0" }}>
            Run indexing to see the PageIndex tree JSON here.
          </p>
        ) : (
          results.map((r) => (
            <div key={r.id} style={{ marginTop: "1rem" }}>
              <div>
                <strong>{r.name}</strong>{" "}
                <span className="muted">{r.ok ? "— success" : "— failed"}</span>
              </div>
              {r.error ? <div className="error" style={{ marginTop: "0.45rem" }}>{r.error}</div> : null}
              {r.log ? (
                <pre className="json" style={{ maxHeight: "12rem" }}>
                  {r.log}
                </pre>
              ) : null}
              {r.ok && r.tree !== undefined ? (
                <pre className="json">{JSON.stringify(r.tree, null, 2)}</pre>
              ) : null}
            </div>
          ))
        )}
      </section>
    </>
  );
}
