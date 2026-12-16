"""本课配图共用的版式：在 diagram-kit 的 drawio_kit 上放大字号。

课文正文栏只有 680px 宽，画布约 1000px 宽的图会缩到七成显示，drawio_kit 默认的 11～13 号字缩小后看不清。
这里把节点、连线标签、说明面板、时序消息的字号统一放大，各图脚本只用 LessonDiagram，不直接改字号。
运行前把环境变量 DIAGRAM_KIT_SCRIPTS 设为 drawio_kit.py 所在目录。
"""

import os
import sys
from html import escape

sys.path.insert(0, os.environ["DIAGRAM_KIT_SCRIPTS"])
import drawio_kit  # noqa: E402
from drawio_kit import FONT, TOKENS, Diagram, Seq, text_width, wrap_lines  # noqa: E402

# 小字（连线标签、面板、图例、时序消息）
SMALL = 15
TOKENS.update(
    title_size=26,
    subtitle_size=16,
    band_size=16,
    node_size=17,
    sub_size=14,
    edge_label_size=SMALL,
    panel_size=SMALL,
)


class LessonSeq(Seq):
    """时序图：消息、自调用、说明卡片、片段标签改用 SMALL 号字。"""

    def _label(self, cx, maxw, text, top):
        t = self.d.t
        lines = wrap_lines(text, SMALL, maxw)
        h = lines * (SMALL + 6)
        w = min(maxw, max(text_width(s, SMALL) for s in text.split("\n")) + 8)
        ws = "wrap" if lines > text.count("\n") + 1 else "nowrap"
        self.d.vertex(
            escape(text).replace("\n", "<br>"),
            f"text;html=1;whiteSpace={ws};align=center;verticalAlign=bottom;"
            f"fontFamily={FONT};fontSize={SMALL};fontColor={t.text};spacing=0;",
            cx - w / 2,
            top,
            w,
            h,
        )
        return h

    def self_msg(self, a, text, number=True, maxw=None):
        t = self.d.t
        x = self.x[a]
        maxw = maxw or int(self.gap * 1.3)
        h = wrap_lines(text, SMALL, maxw) * (SMALL + 6)
        y = self.y + 6
        self.d.line(x, y, x, y + 24, arrow="block", points=[(x + 32, y), (x + 32, y + 24)])
        self.d.vertex(
            escape(text).replace("\n", "<br>"),
            f"text;html=1;whiteSpace=wrap;align=left;verticalAlign=middle;fontFamily={FONT};"
            f"fontSize={SMALL};fontColor={t.text};spacing=0;",
            x + 42,
            y + 12 - h / 2,
            maxw,
            h,
        )
        if number:
            self._num(x, y)
        self.y = y + max(24, 12 + h / 2) + 26
        return y

    def note(self, a, b, text, kind="note", pad=70, width=None):
        t = self.d.t
        xa, xb = sorted((self.x[a], self.x[b]))
        left, w = ((xa + xb) / 2 - width / 2, width) if width else (xa - pad, xb - xa + 2 * pad)
        h = wrap_lines(text, SMALL, w - 24) * (SMALL + 6) + 18
        top = self.y
        # 字色跟着角色走：key 是深底，配它的浅色字
        fill, stroke, font = t.roles[kind]
        st = (
            f"rounded=1;arcSize=6;absoluteArcSize=1;whiteSpace=wrap;html=1;fillColor={fill};strokeColor={stroke};"
            f"fontColor={font};fontFamily={FONT};fontSize={SMALL};align=center;verticalAlign=middle;spacing=8;"
        )
        self.d.vertex(escape(text).replace("\n", "<br>"), st, left, top, w, h)
        self.y = top + h + 24
        return top

    def _cond(self, left, top, kind, cond, divider=False):
        d, t = self.d, self.d.t
        if not divider:
            tw = text_width(kind, SMALL - 1) + 20
            d.vertex(
                escape(kind),
                f"shape=mxgraph.sysml.package;html=1;labelX={tw};align=left;spacingLeft=8;rounded=0;"
                f"fillColor={t.ramp[0]};strokeColor={t.line};strokeWidth=1;fontFamily={FONT};fontSize={SMALL - 1};"
                f"fontStyle=1;fontColor={t.text};verticalAlign=middle;",
                left,
                top,
                tw,
                26,
            )
            if cond:
                d.text(left + tw + 8, top + 2, text_width(cond, SMALL) + 20, 22, f"[{cond}]", size=SMALL, color=t.muted)
        else:
            d.text(left + 10, top + 4, text_width(cond, SMALL) + 20, 22, f"[{cond}]", size=SMALL, color=t.muted)


class LessonDiagram(Diagram):
    """说明面板、图例、读图行改用 SMALL 号字。"""

    def panel(self, x, y, w, title, lines, kind="note", h=None):
        t = self.t
        n = sum(wrap_lines(s, SMALL, w - 32) for s in lines)
        h = h or (50 + n * (SMALL + 9))
        fill, stroke, _ = t.roles[kind]
        self.vertex("", f"rounded=1;arcSize=8;absoluteArcSize=1;fillColor={fill};strokeColor={stroke};strokeWidth=1;", x, y, w, h)
        body = f'<b style="font-size:{SMALL + 1}px">{escape(title)}</b>' + "".join(
            f'<div style="margin-top:6px">{escape(s)}</div>' for s in lines
        )
        self.vertex(
            body,
            f"text;html=1;whiteSpace=wrap;align=left;verticalAlign=top;fontFamily={FONT};fontSize={SMALL};"
            f"fontColor={t.text};spacing=0;",
            x + 16,
            y + 14,
            w - 32,
            h - 24,
        )
        return y + h

    def legend(self, x, y, items, gap=28):
        t = self.t
        cx = x
        for kind, lab in items:
            if kind.startswith("edge"):
                self.line(cx, y + 11, cx + 36, y + 11, dashed="dashed" in kind, arrow="block",
                          width=TOKENS["key_edge_width"] if kind == "edge-key" else None)
                sw = 36
            else:
                fill, stroke, _ = t.roles[kind]
                self.vertex("", f"rounded=1;arcSize=4;absoluteArcSize=1;fillColor={fill};strokeColor={stroke};", cx, y + 3, 24, 16)
                sw = 24
            tw = text_width(lab, SMALL) + 6
            self.text(cx + sw + 8, y, tw, 22, lab, size=SMALL, color=t.muted)
            cx += sw + 8 + tw + gap
        return cx

    def table(self, x, y, w, title, rows, role="lav", sub=None, row_h=30, head_h=48):
        """表格卡片：表头是表名，每行一列；字号比 drawio_kit 默认的大。rows 同 drawio_kit.table。"""
        t = self.t
        fill, stroke, font = t.roles[role]
        body_h = sum(10 if (isinstance(r, tuple) and r[1] == "sep") else row_h for r in rows) + 12
        h = head_h + body_h
        outer = self.vertex("", f"rounded=1;arcSize=8;absoluteArcSize=1;fillColor={t.bg};strokeColor={stroke};strokeWidth=1;", x, y, w, h)
        self.vertex("", f"rounded=1;arcSize=8;absoluteArcSize=1;fillColor={fill};strokeColor=none;", x + 1, y + 1, w - 2, head_h)
        self.vertex("", f"rounded=0;fillColor={fill};strokeColor=none;", x + 1, y + head_h - 8, w - 2, 8)
        head = f"<b>{escape(title)}</b>" + (f'<br><span style="font-size:{SMALL}px">{escape(sub)}</span>' if sub else "")
        self.vertex(head, f"text;html=1;whiteSpace=wrap;align=center;verticalAlign=middle;fontFamily={FONT};fontSize=18;fontColor={font};", x, y, w, head_h)
        cy = y + head_h + 6
        for r in rows:
            txt, kind = (r, None) if isinstance(r, str) else r
            if kind == "sep":
                self.line(x + 10, cy + 5, x + w - 10, cy + 5, color=stroke, width=1)
                cy += 10
                continue
            st = f"text;html=1;align=left;verticalAlign=middle;fontFamily={FONT};fontSize=16;spacingLeft=14;"
            st += {"pk": f"fontStyle=1;fontColor={t.text};", "fk": f"fontColor={t.text};fontStyle=2;", "muted": f"fontColor={t.muted};"}.get(kind, f"fontColor={t.text};")
            self.vertex(escape(txt), st, x, cy, w, row_h)
            cy += row_h
        return outer

    def footer(self, x, y, s, w=1100):
        return self.text(x, y, min(w, text_width(s, SMALL) + 24), 24, s, size=SMALL, color=self.t.muted)

    def seq(self, parts, x0=60, y0=120, gap=200, head_w=160, head_h=54, groups=None):
        return LessonSeq(self, parts, x0, y0, gap, head_w, head_h, groups)


def export(d, path_without_ext, min_side=4000):
    """保存 .drawio 并导出长边不低于 min_side 的 PNG（内嵌可编辑的 XML）。"""
    d.save(path_without_ext + ".drawio")
    d.export(path_without_ext + ".drawio", path_without_ext + ".png", scale=d.scale_for(min_side))


__all__ = ["LessonDiagram", "export", "drawio_kit", "SMALL"]
