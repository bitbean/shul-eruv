import { useState } from "react";
import { request, type Access, type Publication, type PublishedMap } from "./publishing";
import type { EruvConfig } from "./mapData";

type Member = Access & { owner: boolean };
type Revision = Publication & { author: string; publishedAt: string };

export function Management({ access, load, version }: {
  access: Access; load: (config: EruvConfig, label: string) => void; version: number;
}) {
  const [members, setMembers] = useState<Member[]>([]);
  const [history, setHistory] = useState<Revision[]>([]);
  const [more, setMore] = useState(false);
  const [email, setEmail] = useState("");
  const [role, setRole] = useState("editor");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function run(fn: () => Promise<void>) {
    setBusy(true);
    setError("");
    try { await fn(); }
    catch (e) { setError(e instanceof Error ? e.message : "Request failed."); }
    finally { setBusy(false); }
  }
  async function users() {
    setMembers((await request<{users: Member[]}>({action:"users"})).users);
  }
  function change(address: string, next: string | null) {
    if (next === null && !confirm("Remove editing access for " + address + "?")) return;
    if (next === "admin" && !confirm("Allow " + address + " to manage users and publish?")) return;
    void run(async () => {
      await request({action:"setRole", email: address, role: next});
      setEmail("");
      setRole("editor");
      await users();
    });
  }
  function revisions(before?: number) {
    void run(async () => {
      const { versions } = await request<{versions:Revision[]}>({action:"history", before});
      setHistory(before ? [...history, ...versions] : versions);
      setMore(versions.length === 20);
    });
  }
  function restore(n: number) {
    if (!confirm("Replace your current edits with version " + n + "? Review the draft before publishing.")) return;
    void run(async () => {
      const old = await request<PublishedMap>({action:"version", version:n});
      load(old.config, "Loaded version " + n + " as a draft.");
    });
  }
  return <div className="management">
    {access.role === "admin" && <details onToggle={e => { if (e.currentTarget.open) void run(users); }}>
      <summary>Manage users</summary>
      <form onSubmit={e => { e.preventDefault(); change(email, role); }}>
        <input required type="email" placeholder="Google account email" aria-label="Google account email" value={email} onChange={e => setEmail(e.target.value)}/>
        <select aria-label="New user role" value={role} onChange={e => setRole(e.target.value)}>
          <option value="editor">Editor</option><option value="admin">Admin</option>
        </select>
        <button disabled={busy}>Add user</button>
      </form>
      {members.map(m => <div className="management-row" key={m.email}>
        <span>{m.email}</span>
        {m.owner || m.email === access.email ? <strong>Admin{m.owner && " · owner"}</strong> : <>
          <select disabled={busy} aria-label={"Role for "+m.email} value={m.role} onChange={e => change(m.email, e.target.value)}>
            <option value="editor">Editor</option><option value="admin">Admin</option>
          </select>
          <button disabled={busy} onClick={() => change(m.email,null)}>Remove</button>
        </>}
      </div>)}
    </details>}
    <details key={version} onToggle={e => { if (e.currentTarget.open) revisions(); }}>
      <summary>Version history</summary>
      {history.map(v => <div className="management-row" key={v.version}>
        <span><strong>v{v.version}</strong> · {v.dates ? <>
          {v.dates.english} · {new Date(v.publishedAt).toLocaleTimeString("en-US", {timeZone: "America/New_York"})}
          <br/><bdi lang="he" dir="rtl">{v.dates.hebrew}</bdi>
        </> : new Date(v.publishedAt).toLocaleString()}<br/>{v.author}</span>
        <button disabled={busy} onClick={() => restore(v.version)}>Load draft</button>
      </div>)}
      {more && <button disabled={busy} onClick={() => revisions(history[history.length-1].version)}>Older versions</button>}
    </details>
    {busy && <span role="status">Loading…</span>}
    {error && <span role="alert">{error}</span>}
  </div>;
}
