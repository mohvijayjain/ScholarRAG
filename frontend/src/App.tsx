import { useCallback, useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { getDocuments, uploadPdf } from "./api";
import type { UploadResponse } from "./types";
import { useStreamingChat } from "./useStreamingChat";
import Header from "./components/Header";
import SearchBar from "./components/SearchBar";
import PaperPills from "./components/PaperPills";
import AnswerCard from "./components/AnswerCard";
import PipelineCard from "./components/PipelineCard";
import RagasCard from "./components/RagasCard";
import SourcesRow from "./components/SourcesRow";
import Toast, { type ToastState } from "./components/Toast";
import TracesPage from "./components/TracesPage";

const DOCUMENTS_KEY = ["documents"] as const;

type Route = { view: "ask" | "traces"; traceId: string | null };

/** "#/traces" and "#/traces/<id>" show the Traces page; any other hash is the Ask page. */
function readRoute(): Route {
  const hash = window.location.hash;
  if (hash.startsWith("#/traces")) {
    const id = hash.slice("#/traces/".length);
    return { view: "traces", traceId: id ? decodeURIComponent(id) : null };
  }
  return { view: "ask", traceId: null };
}

export default function App() {
  const queryClient = useQueryClient();
  const searchRef = useRef<HTMLInputElement>(null);

  const [input, setInput] = useState("");
  const [askedQuestion, setAskedQuestion] = useState("");
  const [selected, setSelected] = useState<string[]>([]);
  const [toast, setToast] = useState<ToastState | null>(null);
  const [route, setRoute] = useState<Route>(readRoute);

  useEffect(() => {
    const onHash = () => setRoute(readRoute());
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  // Coming back from Traces via "#ask" / "#papers": scroll to that section once it exists.
  useEffect(() => {
    if (route.view === "traces") {
      window.scrollTo({ top: 0 });
      return;
    }
    const id = window.location.hash.slice(1);
    if (id) document.getElementById(id)?.scrollIntoView();
  }, [route.view]);

  const docsQuery = useQuery({ queryKey: DOCUMENTS_KEY, queryFn: getDocuments });
  const documents = docsQuery.data?.documents ?? [];

  // The answer streams in from POST /chat/stream (sources first, then the text)
  const chat = useStreamingChat();

  const showToast = useCallback((kind: ToastState["kind"], message: string) => {
    setToast({ id: Date.now(), kind, message });
  }, []);
  const dismissToast = useCallback(() => setToast(null), []);

  const upload = useMutation({
    mutationFn: (file: File) => uploadPdf(file),
    onMutate: () => showToast("progress", "Uploading & indexing…"),
    onSuccess: (res: UploadResponse, file) => {
      const doc = res.document;
      if (doc.status === "already_exists") {
        showToast("info", "Already in library");
      } else {
        const name = "filename" in doc && typeof doc.filename === "string" ? doc.filename : file.name;
        const chunks = "chunks" in doc && typeof doc.chunks === "number" ? doc.chunks : null;
        showToast("success", `Indexed ${name}${chunks !== null ? ` (${chunks} chunks)` : ""}`);
      }
    },
    onError: (err: Error) => showToast("error", `Upload failed: ${err.message}`),
    onSettled: () => queryClient.invalidateQueries({ queryKey: DOCUMENTS_KEY }),
  });

  function ask(question: string) {
    const q = question.trim();
    if (!q || chat.busy) return;
    setAskedQuestion(q);
    void chat.ask({ question: q, document_ids: selected.length > 0 ? selected : null });
  }

  function handleFile(file: File) {
    if (!/\.pdf$/i.test(file.name) && file.type !== "application/pdf") {
      showToast("error", "Only PDF files can be uploaded.");
      return;
    }
    upload.mutate(file);
  }

  function toggleDocument(id: string) {
    setSelected((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  }

  function followUp() {
    setInput("");
    // The input is disabled while loading; follow-up is only offered after a result
    requestAnimationFrame(() => searchRef.current?.focus());
  }

  function askExample(q: string) {
    setInput(q);
    ask(q);
  }

  return (
    <div className="mx-auto flex max-w-page flex-col gap-5 p-6 max-sm:p-4">
      <Header
        view={route.view}
        libraryCount={docsQuery.isSuccess ? documents.length : null}
        uploading={upload.isPending}
        onFileSelected={handleFile}
      />

      {route.view === "traces" ? (
        <main>
          <TracesPage selectedId={route.traceId} />
        </main>
      ) : (
        <main className="flex flex-col gap-5">
          <h1 className="sr-only">ScholarRAG: ask questions about your research papers</h1>

          <SearchBar
            ref={searchRef}
            value={input}
            onChange={setInput}
            onSubmit={() => ask(input)}
            loading={chat.busy}
          />

          <PaperPills
            documents={documents}
            selected={selected}
            onToggle={toggleDocument}
            onClear={() => setSelected([])}
            isLoading={docsQuery.isPending}
            error={docsQuery.isError ? docsQuery.error.message : null}
            onRetry={() => docsQuery.refetch()}
          />

          <div className="flex flex-col gap-[14px] bento:flex-row bento:items-start">
            <AnswerCard
              question={askedQuestion}
              phase={chat.phase}
              answer={chat.answer}
              sources={chat.sources}
              error={chat.error}
              traceId={chat.traceId}
              onStop={chat.stop}
              onExample={askExample}
              onFollowUp={followUp}
            />
            <div className="flex flex-col gap-[14px] bento:w-[340px] bento:min-w-[300px] bento:shrink-0">
              <PipelineCard loading={chat.busy} hasAnswered={chat.phase === "done"} />
              <RagasCard />
            </div>
          </div>

          {/* Shown as soon as the sources arrive, while the answer is still being written */}
          {chat.sources && chat.sources.length > 0 && <SourcesRow sources={chat.sources} />}
        </main>
      )}

      <Toast toast={toast} onDismiss={dismissToast} />
    </div>
  );
}
