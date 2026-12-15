import { splitInlineCode } from './lesson-utils.ts';

/** 显示作者在字符串里写的文字，反引号部分显示为行内代码 */
export function InlineText({ text }: { text: string }) {
  return (
    <>
      {splitInlineCode(text).map((segment, index) =>
        segment.code ? (
          <code key={index} className="mll-inline-code">
            {segment.text}
          </code>
        ) : (
          segment.text
        ),
      )}
    </>
  );
}
