interface PipelineCardProps {
  loading: boolean;
  hasAnswered: boolean;
}

// Static description of the retrieval pipeline; the backend does not report these.
const STEPS = ["Vector search · 15", "BM25 keyword · 15", "Reranked · top 4"];

export default function PipelineCard({ loading, hasAnswered }: PipelineCardProps) {
  const llmState = loading ? "running…" : hasAnswered ? "done" : "idle";

  return (
    <section aria-labelledby="pipeline-heading" className="rounded-card bg-ink p-6 text-white">
      <h2 id="pipeline-heading" className="text-lg font-semibold text-white">
        How it was found
      </h2>
      <ol className="mt-4 flex flex-col gap-2 text-sm font-medium">
        {STEPS.map((step) => (
          <li key={step} className="rounded-row bg-dark-row px-4 py-3">
            {step}
          </li>
        ))}
        <li className="rounded-row bg-lime px-4 py-3 font-semibold text-ink">
          Llama 3.1 70B · {llmState}
        </li>
      </ol>
    </section>
  );
}
