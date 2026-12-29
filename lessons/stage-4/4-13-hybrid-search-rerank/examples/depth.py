"""交给重排的条数从 5 加到 46，换来了什么。"""

import use_lesson  # noqa: F401

import retrieval
from corpus import QUESTIONS, OfflineReranker
from pipeline import recall_at, scored_questions, search, summarize


def main() -> None:
    model = OfflineReranker()
    ids = scored_questions()
    print("交给重排　候选里找得全　重排后 Recall@5　MRR")
    for depth in (5, 10, 20, 46):
        results = {key: search(retrieval, key, model, depth) for key in ids}
        ceiling = [
            recall_at(rankings["融合"], QUESTIONS[key].relevant, depth)
            for key, rankings in results.items()
        ]
        row = summarize({key: rankings["重排"] for key, rankings in results.items()})
        print(
            f"  {depth:>2} 条　　{sum(ceiling) / len(ceiling):.3f}　　　　"
            f"{row.recall_5:.3f}　　　　　{row.mrr:.3f}"
        )


if __name__ == "__main__":
    main()
