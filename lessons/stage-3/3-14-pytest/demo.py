from pathlib import Path

from dev.mutants import DEMO_MUTATIONS
from dev.runner import CORRECT, Job, run_jobs


def main() -> None:
    jobs = [CORRECT, *(Job(mutation=mutation) for mutation in DEMO_MUTATIONS)]
    runs = run_jobs(Path.cwd(), jobs)
    baseline = runs[CORRECT]
    print("① 正确的实现")
    print(f"   {baseline.describe()}")
    if not baseline.passed:
        return

    for number, mutation in zip("②③④⑤⑥⑦⑧⑨", DEMO_MUTATIONS, strict=True):
        print(f"{number} 错误的实现：{mutation.label}")
        result = runs[Job(mutation=mutation)]
        if result.detects_error(baseline):
            for name in result.failures:
                print(f"   ✗ {name}")
            print("   → 测试发现了这个错误")
        elif result.passed:
            print("   → 所有测试都通过，漏掉了这个错误")
        else:
            print(f"   → 无法判定：{result.describe()}")


if __name__ == "__main__":
    main()
