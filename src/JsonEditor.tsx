import { useLayoutEffect, useRef, useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { parseConfig } from "./configImport";
import type { EruvConfig } from "./mapData";

export function JsonEditor({ json, field, local, onSave, onCancel }: {
  json: string;
  field: "notes" | "vaadMembers" | "all";
  local: boolean;
  onSave: (config: EruvConfig) => void;
  onCancel: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const [source] = useState(json);
  const [original] = useState<EruvConfig>(() => JSON.parse(source));
  const [initial] = useState(() => JSON.stringify(original, null, 2));
  const [value, setValue] = useState(initial);
  const [rows, setRows] = useState(() => field === "all" ? [] : original[field]);
  const [error, setError] = useState("");
  const changed = field === "all" ? value !== initial : JSON.stringify(rows) !== JSON.stringify(original[field]);
  const item = field === "notes" ? "note" : "name";

  useLayoutEffect(() => {
    const modal = dialog.current!;
    modal.showModal();
    input.current?.focus();
    return () => modal.close();
  }, []);

  function jumpTo(key: string) {
    const area = input.current!;
    const name = JSON.stringify(key);
    const offset = value.indexOf(name + ":");
    if (offset < 0) return;
    area.focus();
    area.setSelectionRange(offset, offset + name.length);
    // Measure the wrapped lines without disturbing the textarea's undo history.
    const prefix = area.cloneNode(false) as HTMLTextAreaElement;
    prefix.style.cssText = "position:absolute; visibility:hidden; height:0; min-height:0; overflow:hidden";
    prefix.style.width = area.offsetWidth + "px";
    prefix.value = value.slice(0, offset);
    area.after(prefix);
    area.scrollTop = prefix.scrollHeight - area.clientHeight / 3;
    prefix.remove();
  }

  function cancel() {
    if (!changed || window.confirm("Discard your unsaved edits?")) onCancel();
  }

  function save() {
    if (source !== json) {
      setError("The map changed while you were editing. Copy your edits and reopen the editor.");
      return;
    }
    try {
      onSave(field === "all" ? parseConfig(value) : { ...original, [field]: rows });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to read JSON.");
    }
  }

  return <dialog ref={dialog} className="json-editor" aria-labelledby="json-title"
    onCancel={event => { event.preventDefault(); cancel(); }}
    onKeyDown={event => event.stopPropagation()}>
    <header>
      <h2 id="json-title">{field === "all" ? "Advanced JSON editor" : field === "notes" ? "Boundary notes" : "Vaad names"}</h2>
      {field === "all" && <select aria-label="Jump to field" value="" onChange={event => jumpTo(event.target.value)}>
        <option value="" disabled>Jump to field…</option>
        {Object.keys(original).map(key => <option key={key}>{key}</option>)}
      </select>}
    </header>
    {field === "notes" && <p>Use **double asterisks** to make text bold.</p>}
    {field === "all" ? <>
      <p>This JSON is public. Leave out private information.</p>
      <textarea ref={input} aria-label="Map JSON" spellCheck={false} autoCapitalize="off" autoCorrect="off"
        value={value} aria-invalid={!!error} onChange={event => {
          setValue(event.target.value);
          setError("");
        }}/>
    </> : <div className="json-list">
      {rows.map((text, index) => <div key={index}>
        <textarea dir="auto" aria-label={item + " " + (index + 1)} rows={field === "notes" ? 3 : 1}
          maxLength={10000} value={text} onChange={event => {
            const next = event.target.value;
            setRows(rows.map((row, i) => i === index ? next : row));
          }}/>
        <button type="button" aria-label={"Remove " + item + " " + (index + 1)}
          onClick={() => setRows(rows.filter((_, i) => i !== index))}><Trash2 size={16}/></button>
      </div>)}
      <button type="button" disabled={rows.length >= 100} onClick={() => {
        setRows([...rows, ""]);
        requestAnimationFrame(() => dialog.current?.querySelector<HTMLTextAreaElement>(".json-list div:last-of-type textarea")?.focus());
      }}><Plus size={15}/> Add {item}</button>
    </div>}
    {error && <p role="alert">{error}</p>}
    <footer>
      <span>{local ? "Export JSON to keep a local copy." : "Use Save & Publish after reviewing the draft."}</span>
      <button type="button" onClick={cancel}>Cancel</button>
      <button type="button" className="primary-action" disabled={!changed || rows.some(row => !row.trim())} onClick={save}>
        {local ? "Apply changes" : "Save to draft"}
      </button>
    </footer>
  </dialog>;
}
