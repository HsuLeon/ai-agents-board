import { useEffect, useRef, useState, type RefObject } from "react";
import { sourceLabel, type Member } from "@/lib/chat";
import { roleLabels as roles } from "@/lib/ui-text";
import { mentionQuery } from "@/lib/mentions";

type Props = {
  input: RefObject<HTMLTextAreaElement | null>;
  value: string;
  setValue: (text: string) => void;
  ready: Member[];
  placeholder?:string;
  readOnly: boolean;
  send: () => void;
};

export function MentionInput({placeholder,input, value, setValue, ready, readOnly, send}: Props) {
  const [cursor, setCursor] = useState<number | null>(null);
  const [index, setIndex] = useState(0);
  const list = useRef<HTMLDivElement>(null);
  const mention = cursor === null ? undefined : mentionQuery(value, cursor);
  const options = mention ? [
    ...ready.map(m => ({id:m.id, name:m.name, hint:roles[m.roles[0]]+" · "+sourceLabel(m)})),
    ...(ready.length ? [{id:"all", name:"all", hint:"所有可用成員 · "+ready.length+" 位"}] : [])
  ].filter(m => m.name.toLowerCase().startsWith(mention.query)) : [];
  const open = !!mention && options.length > 0 &&
    !options.some(m => m.name.toLowerCase() === mention.query);
  const active = Math.min(index, options.length - 1);
  useEffect(() => {
    if (open) list.current?.children[active]?.scrollIntoView({block:"nearest"});
  }, [active,open]);

  function track(el: HTMLTextAreaElement) {
    setCursor(el.selectionStart === el.selectionEnd ? el.selectionStart : null);
    setIndex(0);
  }

  function insert(name: string) {
    if (!mention) return;
    const tail = value.slice(mention.end);
    const prefix = value.slice(0,mention.start)+"@"+name+(/^\s/.test(tail) ? "" : " ");
    const next = prefix+tail;
    if (next.length > 16000) return;
    setCursor(null);
    setValue(next);
    requestAnimationFrame(() => {
      input.current?.focus();
      input.current?.setSelectionRange(prefix.length,prefix.length);
    });
  }

  return <div className="mention-input">
    <textarea placeholder={placeholder??"輸入需求，用 @ 點名一位或多位成員，或用 @all…"}
      aria-label="訊息" aria-autocomplete="list" aria-controls={open ? "mention-list" : undefined}
      aria-activedescendant={open ? "mention-"+active : undefined}
      readOnly={readOnly} ref={input} rows={1} maxLength={16000} value={value}
      onChange={e => {setValue(e.currentTarget.value); track(e.currentTarget);}}
      onClick={e => track(e.currentTarget)}
      onBlur={() => setCursor(null)}
      onKeyDown={e => {
        if (e.nativeEvent.isComposing || e.keyCode === 229) return;
        if (open) {
          if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            e.preventDefault();
            setIndex((active+(e.key === "ArrowDown" ? 1 : -1)+options.length)%options.length);
            return;
          }
          if ((e.key === "Enter" || e.key === "Tab") && !e.shiftKey) {
            e.preventDefault(); insert(options[active].name); return;
          }
          if (["Escape","ArrowLeft","ArrowRight","Home","End"].includes(e.key)) setCursor(null);
        }
        if (e.key === "Enter" && !e.shiftKey) {e.preventDefault(); send();}
      }}/>
    {open && <div className="picker" ref={list} id="mention-list" role="listbox" aria-label="點名成員">
      {options.map((m,i) => <button key={m.id} id={"mention-"+i} tabIndex={-1}
        role="option" aria-selected={i===active} onMouseDown={e=>e.preventDefault()}
        onClick={() => insert(m.name)}>
        <span title={"@"+m.name}>@{m.name}</span><small>{m.hint}</small>
      </button>)}
    </div>}
  </div>;
}
