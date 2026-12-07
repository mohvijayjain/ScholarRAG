# ScholarRAG brag plan

**What it is:** Ask questions about a library of research papers and get answers that cite the paper, section and page.
**For:** students and researchers reading ML/RAG papers who need answers they can check.
**What sets it apart:** hybrid retrieval (dense + BM25), cross-encoder rerank to the top 4, a grounded prompt that refuses when the answer isn't in the papers, and a 100-question RAGAS evaluation.
**Funniest real claim:** the refusal line itself: *"I could not find this information in the provided documents."* Ask it about pizza.
**Visual hook:** the app's own hero copy, "Ask your papers something difficult.", over its real library filenames.
**Share caption:** see `share-copy.txt`.

## Angle
Show the real Streamlit UI doing its job: ask a hard question, get an answer with its sources, see how it works (wide retrieval, narrow rerank), then ask a silly question and watch it say no. The punchline is that it says no instead of making something up.

## Tone
`default`: punchy and clean, with dry humor from the refusal.

## Visual identity (from `app/ui/streamlit_app.py`)
- Colors: ink `#20211d`, muted `#6b6a5e`, bone `#f4f0e6`, paper `#fffdf7`, line `#ded8c9`, saffron `#d89532`, rust `#bd593d`, olive `#59634b`, sidebar `#252820`
- Fonts: Space Grotesk (display/body), DM Mono (eyebrows, meta), stored locally in `work/fonts`
- Markup mirrors the app's classes: `.eyebrow .hero .stat .paper-row .answer .source`. Paper filenames and chunk counts (18 papers, 3,040 chunks) come from the real `documents.db`. Source sections and pages are real chunk metadata from Chroma.
- **Illustrative:** the Transformer answer paraphrases the paper's §4 and matches the test set's reference answer. Generating it live would need the API key, so no live call is made. The refusal is the prompt's exact fallback string.

## Music
120 BPM (beat = 0.5s, bar = 2s), A minor, Am–F–C–G. A warm pluck and pad play from frame 0. Kick, bass and hats come in at the reveal (3.0s). The drums drop out on the pizza click (15.5–16.0s) and come back on the refusal. A C-chord hit lands at the outro (19.0s). Every cut and effect falls on the 16th-note grid.

## Storyboard (22.5s, 675 frames @30fps)
| # | Time | Scene | On screen | Audio |
|---|---|---|---|---|
| 1 | 0.0–3.0 | **Hook** | Rust eyebrow "LITERATURE INTELLIGENCE", then "Ask your papers / something difficult." rises in. The real paper filenames drift behind as faint texture. | Pluck + pad; whoosh into 3.0 |
| 2 | 3.0–6.0 | **Reveal** | The ScholarRAG app: the dark sidebar slides in, stat cards count up to 18 papers and 3,040 chunks, and library rows appear one by one | Drums and bass come in |
| 3 | 6.0–11.0 | **Ask** | The page scrolls to "Ask the library". "Why did the Transformer replace recurrent networks?" is typed, the cursor clicks "Ask ScholarRAG", the spinner runs, then the answer appears with 3 sources (paper / section / page). Callout: "Cited down to the page." | Typing ticks on 16ths, click at 8.0, chime at 8.5 |
| 4 | 11.0–14.5 | **Under the hood** | A dark panel wipes up. "Retrieve wide. Rerank narrow." 30 chunk cards (15 dense, 15 BM25) appear, a cross-encoder scan sweeps across, 26 dim out, and the top 4 slide to center under the label "→ grounded answer". | Full beat, riser on the sweep |
| 5 | 14.5–19.0 | **Punchline** | Back in the app. "What's the best pizza topping?" is typed and clicked, and the reply is *"I could not find this information in the provided documents."* Callout: "No source, no answer." | Drums cut on the click, two-note "nope" at 16.0 |
| 6 | 19.0–22.5 | **Outro** | "ScholarRAG" / "Answers that cite the paper, section and page." / hybrid search · rerank · RAGAS on 100 questions / github.com/mohvijayjain/ScholarRAG | C-chord hit, ring-out |

Transitions: 1→2 the text moves out, then the app slides in. 2→3 is a scroll. 3→4 and 4→5 are dark panel wipes. 5→6 dips through bone.
Poster: the settled answer and sources at about 10.4s, which becomes frame 0.
