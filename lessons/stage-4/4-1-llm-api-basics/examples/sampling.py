from math import exp


# region probabilities
def probabilities(scores: dict[str, float], temperature: float) -> dict[str, float]:
    highest = max(scores.values())
    weights = {name: exp((score - highest) / temperature) for name, score in scores.items()}
    total = sum(weights.values())
    return {name: weight / total for name, weight in weights.items()}


def nucleus(chances: dict[str, float], top_p: float) -> list[str]:
    candidates: list[str] = []
    current = 0.0
    for name, chance in sorted(chances.items(), key=lambda pair: pair[1], reverse=True):
        candidates.append(name)
        current += chance
        if current >= top_p:
            break
    return candidates


# endregion probabilities


def main() -> None:
    scores: dict[str, float] = {"报销": 2, "出差": 1, "审批": 0}
    for temperature in (1.0, 0.5):
        chances = probabilities(scores, temperature)
        percentages = "，".join(f"{name} {p:.1%}" for name, p in chances.items())
        print(f"temperature={temperature}：{percentages}")
        print(f"  top_p=0.8 的候选：{'、'.join(nucleus(chances, 0.8))}")


if __name__ == "__main__":
    main()
