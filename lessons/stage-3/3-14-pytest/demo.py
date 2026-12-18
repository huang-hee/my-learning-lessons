from pathlib import Path

from dev.mutants import MUTATIONS
from dev.runner import run_variant


def main() -> None:
    target = Path.cwd()
    print("① 正确的实现", flush=True)
    baseline = run_variant(target)
    print(f"   {baseline.describe()}")
    if not baseline.passed:
        return

    for number, mutation in zip("②③④⑤⑥⑦⑧⑨", MUTATIONS, strict=True):
        print(f"{number} 错误的实现：{mutation.label}", flush=True)
        result = run_variant(target, mutation)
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
