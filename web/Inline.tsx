import { useEffect, useLayoutEffect, useRef, useState } from "react";

type Props = {
  value: string;
  /** 这一格是什么，给读屏软件用 */
  label: string;
  className?: string;
  placeholder?: string;
  /** 作者写的用宋体，AI 整理的用楷体 */
  mine?: boolean;
  /** 没存成时返回 false，换回原来的文字 */
  onSave: (value: string) => Promise<boolean>;
};

const GROWS = CSS.supports("field-sizing", "content");

/** 点一下就能改的文字。回车或点别处保存，Esc 放弃 */
export function Inline({ value, label, className = "", placeholder, mine = false, onSave }: Props) {
  const [text, setText] = useState(value);
  const box = useRef<HTMLTextAreaElement>(null);
  const cancelled = useRef(false);
  useEffect(() => setText(value), [value]);
  useLayoutEffect(() => {
    if (GROWS) return;
    box.current!.style.height = "auto";
    box.current!.style.height = `${box.current!.scrollHeight}px`;
  }, [text]);

  return (
    <textarea
      ref={box}
      rows={1}
      className={`inline ${className}`}
      data-mine={mine || undefined}
      aria-label={label}
      placeholder={placeholder}
      value={text}
      maxLength={200}
      onChange={({ target }) => setText(target.value.replace(/\n/g, ""))}
      onKeyDown={(event) => {
        // 输入法组字时的回车是选字，不是保存
        if (event.nativeEvent.isComposing) return;
        if (event.key === "Enter") event.preventDefault();
        if (event.key === "Escape") cancelled.current = true;
        if (event.key === "Enter" || event.key === "Escape") event.currentTarget.blur();
      }}
      onBlur={async () => {
        const next = text.trim();
        const changed = !cancelled.current && next !== "" && next !== value; // 清空不等于删掉，删掉有单独的按钮
        cancelled.current = false;
        if (!changed || !(await onSave(next))) setText(value);
      }}
    />
  );
}
