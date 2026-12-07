// Static scores from evaluation/ragas_eval.py (100 hand-written questions).
const SCORES = [
  { value: "0.80", label: "Faithfulness" },
  { value: "0.71", label: "Context precision" },
  { value: "0.70", label: "Context recall" },
  { value: "0.52", label: "Answer relevancy" },
];

export default function RagasCard() {
  return (
    <section aria-labelledby="ragas-heading" className="rounded-card bg-lime p-6 text-ink">
      <h2 id="ragas-heading" className="text-lg font-semibold">
        RAGAS score
      </h2>
      <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-5">
        {SCORES.map((s) => (
          <div key={s.label} className="flex flex-col-reverse">
            <dt className="text-xs font-medium">{s.label}</dt>
            <dd className="font-heading text-[28px] font-bold leading-none tracking-heading">
              {s.value}
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
