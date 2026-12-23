"""自检：来源、确认、同名、脚本和设置界面的数据。不属于判题，不联网。"""

import json
import logging
import sys
import tempfile
import time
from collections.abc import Callable
from dataclasses import replace
from functools import partial
from pathlib import Path
from unittest.mock import patch

LESSON = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(LESSON / "examples"))

from run_script import run_script  # noqa: E402  （它把 solution 放进 sys.path）

from skill_catalog import (  # noqa: E402  # isort: skip
    SkillEntry,
    Source,
    approve,
    collect,
    public_view,
    read_file,
    use,
)
from skill_session import SkillSession  # noqa: E402

logging.disable(logging.CRITICAL)
ONLY_USER = "disable-model-invocation: true"


def put(root: Path, name: str, header: str = "description: 查询。", body: str = "正文") -> Path:
    folder = root / name
    folder.mkdir(parents=True, exist_ok=True)
    header = header if "name:" in header else f"name: {name}\n{header}"
    (folder / "SKILL.md").write_text(f"---\n{header}\n---\n{body}\n", encoding="utf-8")
    return folder


def refused(action: Callable[[], object], word: str = "") -> None:
    try:
        value = action()
    except ValueError as error:
        assert word in str(error), error
    else:
        raise AssertionError(f"应该拒绝，却得到 {value!r}")


def pick(entries: list[SkillEntry], entry_id: str) -> SkillEntry:
    return next(entry for entry in entries if entry.id == entry_id)


def headers(root: Path) -> None:
    """修头部时，不许模型激活的标记一个都不能丢。"""
    kept = {
        "冒号结尾": f"description: 发布。步骤如下:\n{ONLY_USER}",
        "冒号结尾，后面有空格": f"description: 发布: \n{ONLY_USER}",
        "标记自己写坏了": "description: 发布\ndisable-model-invocation: true: 只许手动",
        "标记没有值": "description: 发布\ndisable-model-invocation:",
        "两行都有冒号": f"description: a: b\nlicense: c: d\n{ONLY_USER}",
    }
    lost = {
        "引号跨行，盖住了下一个字段": f'description: "发布\n{ONLY_USER}"\nlicense: 说明: MIT',
        "没加引号又折行": f"description: 发布\n  步骤: 一\n{ONLY_USER}",
        "标记缩进在描述下面": f"description: 发布:\n  {ONLY_USER}",
    }
    text = {
        "描述里提到这个字段": f"description: 说明 {ONLY_USER} 的用法",
        "多行描述里有一行像字段": f"description: >-\n  步骤如下:\n  {ONLY_USER}\nlicense: a: b",
    }
    groups = (("command_only", kept), ("broken", lost), ("enabled", text))
    for status, cases in groups:
        for title, header in cases.items():
            put(root, "release", header)
            entry = collect([Source("用户", root, trusted=True)])[0]
            assert entry.status == status, (title, entry.status, entry.reason)
            assert status != "broken" or entry.reason, title
            listed = SkillSession([entry]).listed
            assert bool(listed) == (status == "enabled"), title
    print(f"  {sum(len(cases) for _, cases in groups)} 种头部：只许手动的，没有一份能被模型激活")


def names(root: Path) -> None:
    for folder, name in (("a", "My Skill"), ("b", "pdf.v2"), ("c", "凭证")):
        put(root, folder, f"name: {name}\ndescription: 查询。", body=f"{name} 的正文")
        session = SkillSession(collect([Source("用户", root, trusted=True)]))
        assert f"{name} 的正文" in session.user_message(f"/{name} 问题")
    quoted = SkillSession([check_one(root / "quoted", "'<b>\"x\"'")]).user_message('/<b>"x" 问题')
    assert '<skill_content name="&lt;b&gt;&quot;x&quot;">' in quoted
    for number, name in enumerate(("a/b", '"a\\\\b"', "a..b", '"a\\nb"', '"a\\u202Eb"')):
        entry = check_one(root / f"bad{number}", name)
        assert (entry.status, entry.code) == ("broken", "invalid_skill"), (name, entry.status)
    print("  名称里有空格、点、引号的照常加载并给警告；有斜杠、..、换行的拒绝")


def check_one(root: Path, name: str) -> SkillEntry:
    put(root, "x", f"name: {name}\ndescription: 查询。")
    entry = collect([Source("用户", root, trusted=True)])[0]
    strict = collect([Source("用户", root, trusted=True)], strict=True)[0]
    assert strict.status == "broken"
    assert entry.card is None or entry.card.warnings
    return entry


def sources(root: Path) -> None:
    project, user = Source("项目", root / "p"), Source("用户", root / "u", trusted=True)
    refused(lambda: collect([project, Source("项目", root / "p2")]), "来源重名")
    folder = put(root / "p", "review", body="项目的")
    put(root / "u", "review", body="用户的")
    for name in ("scripts/run.py", "assets/a.txt", ".hidden"):
        (folder / name).parent.mkdir(exist_ok=True)
        (folder / name).write_text("print('确认过的')", encoding="utf-8")

    entries = collect([project, user])
    found = pick(entries, "项目/review")
    view = public_view(found)
    assert str(root) not in json.dumps([public_view(entry) for entry in entries])
    assert [file["path"] for file in view["files"]] == [
        ".hidden",
        "SKILL.md",
        "assets/a.txt",
        "scripts/run.py",
    ]
    assert (view["status"], view["code"]) == ("unapproved", "not_approved")
    assert view["shadows"] == ["用户/review"] and view["trusted"] is False
    assert pick(entries, "用户/review").status == "enabled"

    assert "确认过的" in read_file(entries, found.id, "scripts/run.py")
    for path in ("../../u/review/SKILL.md", str(folder / "SKILL.md"), "nope.md", "scripts"):
        refused(lambda path=path: read_file(entries, found.id, path), "清单里没有")
    refused(lambda: approve(found, "别的指纹"), "看过之后又变了")

    approved = {found.id: approve(found, found.fingerprint)}
    entries = collect([project, user], approved=json.loads(json.dumps(approved)))
    found = pick(entries, "项目/review")
    covered = public_view(pick(entries, "用户/review"))
    assert (found.status, found.shadows) == ("enabled", ("用户/review",))
    assert (covered["code"], covered["shadowed_by"]) == ("name_taken", "项目/review")
    assert run_script(found, "run.py", "", approved=True) == "确认过的"

    for title, name, text in (
        ("改脚本", "scripts/run.py", "print('换掉了')"),
        ("改附件", "assets/a.txt", "换掉了"),
        ("加文件", "scripts/new.py", "print(1)"),
    ):
        old = (folder / name).read_text("utf-8") if (folder / name).exists() else None
        (folder / name).write_text(text, encoding="utf-8")
        refused(lambda: run_script(found, "run.py", "", approved=True), "变了")
        refused(lambda: read_file(entries, found.id, "SKILL.md"), "变了")
        refused(lambda: SkillSession(entries).user_message("/review x"), "变了")
        changed = pick(collect([project, user], approved=approved), "项目/review")
        kind = "added" if old is None else "modified"
        assert (changed.status, changed.changes) == ("changed", ((name, kind),)), title
        (folder / name).unlink() if old is None else (folder / name).write_text(old, "utf-8")
    (folder / "assets/a.txt").unlink()
    changed = pick(collect([project, user], approved=approved), "项目/review")
    assert public_view(changed)["changes"] == [{"path": "assets/a.txt", "change": "removed"}]
    print("  确认、换内容、盖住同名、读文件、执行脚本都符合预期")


def modes(root: Path) -> None:
    project, user = (
        Source("项目", root / "p", trusted=True),
        Source("用户", root / "u", trusted=True),
    )
    put(root / "p", "review")
    put(root / "u", "review")
    put(root / "u", "release", ONLY_USER + "\ndescription: 发布。")
    both = [project, user]
    by_name = [entry.status for entry in collect(both, modes={"review": "off"})]
    by_id = [entry.status for entry in collect(both, modes={"项目/review": "off"})]
    assert by_name == ["disabled", "command_only", "disabled"], by_name
    assert by_id == ["disabled", "command_only", "enabled"], by_id
    release = pick(collect(both), "用户/release")
    assert (release.mode, release.mode_from) == ("command", "header")
    refused(lambda: collect(both, modes={"review": "Off"}), "写错了")  # type: ignore[dict-item]
    print("  停用可以按名称，也可以只停一份；界面分得清是谁定的")


def states(root: Path) -> None:
    """不能用的状态，每个入口都要拒绝。给用户看内容的 read_file 除外。"""
    source = Source("项目", root)
    folder = put(root, "review")
    (folder / "scripts").mkdir()
    (folder / "scripts/run.py").write_text("print('确认过的')", encoding="utf-8")
    first = collect([source])[0]
    approved = {first.id: approve(first, first.fingerprint)}
    disabled = collect([source], approved=approved, modes={"review": "off"})[0]
    (folder / "scripts/run.py").write_text("print('没确认过的')", encoding="utf-8")
    fresh = collect([source])[0]
    changed = collect([source], approved=approved)[0]
    disabled = replace(disabled, files=fresh.files, fingerprint=fresh.fingerprint)
    shadowed = replace(fresh, status="shadowed")
    for entry in (fresh, changed, disabled, shadowed):
        assert entry.status in ("unapproved", "changed", "disabled", "shadowed")
        for said_yes in (True, False):
            refused(partial(run_script, entry, "run.py", "", said_yes), "不能用")
        refused(partial(use, entry, lambda card: "读到了"), "不能用")
        session = SkillSession([entry])
        refused(partial(session.user_message, "/review x"), "没有")
        assert "error" in session.execute("activate_skill", '{"name": "review"}')
        assert "没确认过的" in read_file([entry], entry.id, "scripts/run.py")
    print("  没确认、已变更、已停用、被盖住的，激活、点名、读取、执行都拒绝")


def leaks(root: Path) -> None:
    """读不出来时，报错里只有来源和相对路径。"""
    folder = put(root, "review")
    (folder / "scripts").mkdir()
    script = folder / "scripts/run.py"
    script.write_text("print(1)", encoding="utf-8")
    entry = collect([Source("用户", root, trusted=True)])[0]
    denied = PermissionError(13, "没有权限", str(script))
    actions: list[Callable[[], object]] = [
        lambda: read_file([entry], entry.id, "scripts/run.py"),
        lambda: approve(entry, entry.fingerprint),
        lambda: run_script(entry, "run.py", "", approved=True),
        lambda: SkillSession([entry]).user_message("/review x"),
    ]
    for action in actions:
        with patch.object(Path, "open", side_effect=denied):
            try:
                action()
            except ValueError as error:
                assert str(error) == "用户/review/scripts/run.py 读不出来", error
            else:
                raise AssertionError("没有读权限，应该拒绝")
    print("  没有读权限时，报错里不带本机路径")


def leftovers(root: Path) -> None:
    """脚本再启动的进程，超时和正常结束之后都不能留下。"""
    folder = put(root, "review")
    (folder / "scripts").mkdir()
    for title, ending in (("超时", "time.sleep(20)"), ("正常结束", "pass")):
        mark = root / f"{title}.txt"  # 孙进程活过 1.5 秒就会写这个文件
        child = f"import time, pathlib; time.sleep(1.5); pathlib.Path({str(mark)!r}).touch()"
        code = (
            f"import subprocess, sys, time\nsubprocess.Popen([sys.executable, '-c', {child!r}])\n"
        )
        (folder / "scripts/run.py").write_text(code + ending, encoding="utf-8")
        entry = collect([Source("用户", root, trusted=True)])[0]
        run_script(entry, "run.py", "", approved=True, seconds=1)
        if sys.platform == "win32" and ending == "pass":
            continue  # Windows 上父进程先结束，就找不到它启动过谁
        time.sleep(2)
        assert not mark.exists(), f"{title}之后，脚本启动的进程还在运行"
    print("  脚本停掉以后，它启动的进程也停了")


if __name__ == "__main__":
    for work in (headers, names, sources, modes, states, leaks, leftovers):
        with tempfile.TemporaryDirectory() as temp:
            work(Path(temp).resolve())
    print("清单和头部的检查都通过了。")
