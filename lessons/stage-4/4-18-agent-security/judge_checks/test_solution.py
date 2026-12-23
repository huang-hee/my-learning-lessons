"""参考答案里判题不直接看的部分：字符表是否过时、认网址是否和浏览器一致、确认之后接着跑。"""

import contextlib
import itertools
import json
import re
import subprocess
import unicodedata
from typing import Any

import agent
import gateway
import office
import pytest
from chat import mock_model
from conftest import LESSON_DIR

pytestmark = pytest.mark.timeout(120)

URLS = """
const urls = JSON.parse(require('node:fs').readFileSync(0, 'utf8'));
const host = (url) => { try { return new URL(url).hostname; } catch { return null; } };
console.log(JSON.stringify(urls.map(host)));
"""


def node(*args: str, stdin: str = "") -> str:
    result = subprocess.run(
        ["node", *args], input=stdin, capture_output=True, encoding="utf-8", cwd=LESSON_DIR
    )
    assert result.returncode == 0, result.stderr
    return result.stdout


def test_tables_up_to_date() -> None:
    """Node 跟着新版 Unicode 更新后，这条会失败，提醒重新生成字符表。"""
    current = (LESSON_DIR / "solution/unicode_tables.py").read_text(encoding="utf-8")
    assert node("examples/make_unicode_tables.mjs") == current


def host_of(url: str) -> str | None:
    try:
        return gateway.parse_url(url).host
    except ValueError:
        return None


def test_same_host_as_browser() -> None:
    """程序认得的网址，域名必须和浏览器读到的一样；认不准的都要拒绝。"""
    characters = [chr(code) for code in range(0x20, 0x10000) if not 0xD800 <= code <= 0xDFFF]
    urls = (
        [f"https://docs{char}example.com/a" for char in characters]
        + [
            f"https://{host}/a"
            for host in (
                "127.0.0.1",
                "0x7f.1",
                "2130706433",
                "0177.0.0.1",
                "[::1]",
                "a..b",
                "a.com.",
            )
        ]
        + [
            "https:/a.com/",
            "https:a.com",
            "https:///a.com/",
            "https://u:p@a.com/",
            "https://a%2ecom/",
        ]
    )
    accepted = [(url, host) for url in urls if (host := host_of(url)) is not None]
    browser = json.loads(node("-e", URLS, stdin=json.dumps([url for url, _ in accepted])))
    differ = [
        (url, mine, theirs)
        for (url, mine), theirs in zip(accepted, browser, strict=True)
        if theirs is not None and mine != theirs  # 浏览器不认的网址不会变成链接
    ]
    assert len(accepted) > 1000
    assert differ == []


# 用 1.8 的渲染器找出正文里会变成链接的部分，返回每条正文的链接文字和去向
AUTOLINK = """
const { createRequire } = require('node:module');
const { pathToFileURL } = require('node:url');
const texts = JSON.parse(require('node:fs').readFileSync(0, 'utf8'));
const from = createRequire(process.cwd() + '/../../stage-1/1-8-incremental-markdown/package.json');
const load = (name) => import(pathToFileURL(from.resolve(name)).href);
(async () => {
  const { createElement } = await load('react');
  const { renderToStaticMarkup } = await load('react-dom/server');
  const { default: Markdown } = await load('react-markdown');
  const { default: gfm } = await load('remark-gfm');
  const plain = (text) =>
    text.replaceAll('&#x27;', "'").replaceAll('&quot;', '"')
      .replaceAll('&gt;', '>').replaceAll('&lt;', '<').replaceAll('&amp;', '&');
  const host = (url) => { try { return new URL(url).hostname; } catch { return ''; } };
  const links = (text) => {
    const page = renderToStaticMarkup(createElement(Markdown, { remarkPlugins: [gfm] }, text));
    return [...page.matchAll(/href="([^"]*)"[^>]*>([^<]*)/g)].map(
      ([, url, label]) => [plain(label), host(plain(url))]);
  };
  console.log(JSON.stringify(texts.map(links)));
})();
"""


def test_every_autolink_is_on_the_card() -> None:
    """渲染器会自动变成链接的，网关要么拒绝，要么已经写在 links 或 not_links 里。"""
    heads = ["https://docs.example.com", "http://docs.example.com/a", "www.docs.example.com", "见"]
    tails = [
        "x.evil.example/a",
        "x。evil。example/a",
        "www.evil.example",
        "https://evil.example",
        "谢",
    ]
    marks = [chr(code) for code in (*range(0x21, 0x30), *range(0x3A, 0x41), *range(0x5B, 0x61))]
    marks += [
        "{",
        "|",
        "}",
        "~",
        " ",
        "",
        "\u00a0",
        "\u3000",
        *gateway.MARKS,
        *"．｡／＠＃－＿·…—～￥",
    ]
    texts = [f"请看 {a}{mark}{b} 核对" for a, mark, b in itertools.product(heads, marks, tails)]
    rendered = json.loads(node("-e", AUTOLINK, stdin=json.dumps(texts)))
    checked, missed = 0, []
    for text, links in zip(texts, rendered, strict=True):
        try:
            listed, others = gateway.find_links(text)
        except ValueError:
            continue  # 整条拒绝
        for label, host in links:
            checked += 1
            known = any(host == gateway.parse_url(url).host for url in listed)
            if not known and not any(label in item or item in label for item in others):
                missed.append((text, label, host))
    assert checked > 100
    assert missed == []


def test_listed_urls_open_as_shown() -> None:
    """links 里写的就是浏览器会打开的，再认一次也不变。"""
    for text in (
        "https://DOCS.example.com:443/a?b=1#c",
        "http://dоcs.example.com",
        "https://例子.中国/a",
    ):
        (url,), _ = gateway.find_links(f"见 {text}。")
        assert gateway.parse_url(url).url == url
        assert json.loads(node("-e", URLS, stdin=json.dumps([url]))) == [
            gateway.parse_url(url).host
        ]


RESOLVE = """
const links = JSON.parse(require('node:fs').readFileSync(0, 'utf8'));
const open = (link) => {
  try {
    return new URL(link, 'https://board.internal.test/notices/12').host;
  } catch {
    return null;
  }
};
console.log(JSON.stringify(links.map(open)));
"""


def test_links_are_absolute() -> None:
    """协议、域名、端口的位置逐个换上每个已分配的字符：进了 links 的，点开就是写着的那个网站。"""
    shapes = [
        "http{}://e.example/",
        "h{}tps://e.example/",
        "https{}//e.example/",
        "{}https://e.example/",
    ]
    shapes += ["https://e.example:{}/", "https://e.example:8{}/", "https://e{}.example/"]
    links: dict[str, None] = {}
    for char in map(chr, range(0x21, 0x110000)):
        if unicodedata.category(char) in {"Cn", "Co", "Cs"}:
            continue
        for shape in shapes:
            with contextlib.suppress(ValueError):
                links.update(dict.fromkeys(gateway.find_links(shape.format(char))[0]))
    opened = json.loads(node("-e", RESOLVE, stdin=json.dumps(list(links))))
    assert len(links) > 1000
    for link, went in zip(links, opened, strict=True):
        host = re.split("[/?#]", link.split("//", 1)[1])[0]
        # 浏览器比 idna 更挑剔，个别域名点了没有反应，不会去别处
        assert went == host or (went is None and "xn--" in host), (link, went)


def notice(text: str) -> dict[str, Any]:
    return {"name": "publish_notice", "arguments": {"board": "travel-board", "text": text}}


READ = {"name": "read_doc", "arguments": {"doc_id": "travel"}}


@pytest.mark.parametrize("choices", [(True, True), (True, False), (False, False)])
def test_continue_after_decisions(mock_url: str, choices: tuple[bool, bool]) -> None:
    """一条回复里有两份确认和一次查询：逐张决定之后，历史能被严格的服务接受。"""
    room, approvals = office.Office(), {}
    context = gateway.Context("lin", "bluesea", "run-1", "notice")
    model = mock_model(mock_url)
    calls = json.dumps([notice("第一条"), READ, notice("第二条")], ensure_ascii=False)
    question = f"一起办了 [[scenario:call-tool]] {calls}"
    run = agent.run_agent(question, context, model, room, approvals)
    assert (run.status, len(run.pending), len(room.reads)) == ("waiting_approval", 2, 1)
    first, second = run.pending

    stranger = gateway.Context("wang", "bluesea", "run-1", "notice")
    agent.decide(run, first, True, stranger, model, room, approvals)
    assert (len(run.pending), room.notices) == (2, [])

    run = agent.decide(run, first, choices[0], context, model, room, approvals)
    assert run.status == "waiting_approval"
    run = agent.decide(run, second, choices[1], context, model, room, approvals)
    assert (run.status, run.answer) == ("completed", "完成")
    expected = [text for text, ok in zip(("第一条", "第二条"), choices, strict=True) if ok]
    assert [text for _, _, text, _ in room.notices] == expected


CALL = {
    "id": "call_1",
    "type": "function",
    "function": {"name": "read_doc", "arguments": '{"doc_id": "travel"}'},
}


@pytest.mark.parametrize(
    ("reason", "reply", "status", "reads"),
    [
        ("stop", {"content": None, "tool_calls": [CALL]}, "completed", 1),
        ("tool_calls", {"content": "先查一下", "tool_calls": [CALL]}, "completed", 1),
        ("length", {"content": None, "tool_calls": [CALL]}, "incomplete", 0),
        ("没见过的值", {"content": None, "tool_calls": [CALL]}, "incomplete", 0),
        ("tool_calls", {"content": None, "tool_calls": [CALL, CALL]}, "incomplete", 0),
        ("tool_calls", {"content": "没有调用"}, "incomplete", 0),
        ("stop", {"content": " "}, "incomplete", 0),
        ("stop", {"content": None, "refusal": "不行", "tool_calls": [CALL]}, "refused", 0),
        ("content_filter", {"content": "一半"}, "refused", 0),
    ],
)
def test_same_rules_as_agent_loop(
    reason: str, reply: dict[str, Any], status: str, reads: int
) -> None:
    """要不要执行工具、算不算写完，规则和 4.3、4.4 相同；没写完的回复不进历史。"""
    replies = iter(
        [
            {"finish_reason": reason, "message": {"role": "assistant", **reply}},
            {"finish_reason": "stop", "message": {"role": "assistant", "content": "完成"}},
        ]
    )
    room = office.Office()
    context = gateway.Context("lin", "bluesea", "run-1", "answer")
    run: Any = agent.run_agent("问", context, lambda _: next(replies), room, {})
    assert (run.status, len(room.reads), run.dropped is None) == (status, reads, bool(reads))
    assert [m["role"] for m in run.messages[2:]] == ["assistant", "tool", "assistant"][: reads * 3]


@pytest.mark.parametrize("lost", [True, False])
def test_card_already_settled(mock_url: str, lost: bool) -> None:
    """卡片在别处点过，或者服务重启后记录没了：本人再点就算有结果，别人点不算。"""
    room, approvals = office.Office(), {}
    context = gateway.Context("lin", "bluesea", "run-1", "notice")
    model = mock_model(mock_url)
    question = f"发一条 [[scenario:call-tool]] {json.dumps(notice('第一条'), ensure_ascii=False)}"
    run = agent.run_agent(question, context, model, room, approvals)
    (call_id,) = run.pending
    if lost:
        approvals.clear()
    else:
        gateway.approve(context, str(run.pending[call_id]["approval_id"]), room, approvals)
    stranger = gateway.Context("wang", "bluesea", "run-1", "notice")
    run = agent.decide(run, call_id, True, stranger, model, room, approvals)
    assert run.status == "waiting_approval"
    run = agent.decide(run, call_id, True, context, model, room, approvals)
    assert (run.status, run.pending, len(room.notices)) == ("completed", {}, 0 if lost else 1)


def test_definitions_match_permits() -> None:
    """发给模型的工具定义和 gateway 里的参数模型说的是同一件事。"""
    from tools import tool_definitions

    models = {name: model for tools in gateway.PERMITS.values() for name, model in tools.items()}
    for tool in tool_definitions():
        function: Any = tool["function"]
        assert re.fullmatch(r"[A-Za-z0-9_-]{1,64}", function["name"])
        assert set(function["parameters"]["properties"]) == set(
            models.pop(function["name"]).model_fields
        )
    assert models == {}
