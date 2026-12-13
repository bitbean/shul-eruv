import React, { useEffect, useState } from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import { auth, loadMap, local, login, logout, request, type Access, type PublishedMap } from "./publishing";
import "./styles.css";
import "./publishing.css";

const initial = loadMap();

function MapPage() {
  const [published, setPublished] = useState<PublishedMap>();
  const [failed, setFailed] = useState(false);
  const [access, setAccess] = useState<Access>();
  const [checking, setChecking] = useState(!local);
  const [error, setError] = useState("");
  const [signedIn, setSignedIn] = useState(false);

  useEffect(() => {
    initial.then(setPublished).catch(() => setFailed(true));
    if (local) return;
    let generation = 0;
    const unsubscribe = auth.onAuthStateChanged(async user => {
      const attempt = ++generation;
      setSignedIn(!!user);
      setAccess(undefined);
      setError("");
      setChecking(!!user);
      if (!user) return;
      try {
        const result = await request<Access>({ action: "access" }, user);
        if (generation === attempt) setAccess(result);
      } catch (e) {
        if (generation === attempt) setError(e instanceof Error ? e.message : "Access check failed.");
      } finally {
        if (generation === attempt) setChecking(false);
      }
    });
    return () => { generation++; unsubscribe(); };
  }, []);

  if (!published) return <main className="map-loading" role="status">
    {failed ? <>The current map is unavailable. <button onClick={() => location.reload()}>Retry</button></> : "Loading map…"}
  </main>;

  function signIn() {
    setChecking(true);
    login().catch(() => {
      setError("Google sign-in didn’t finish. Allow pop-ups and try again.");
      setChecking(false);
    });
  }

  const account = !local && <div className="map-account full-action">
    {access && <span>{access.email} · {access.role}</span>}
    {error && <span role="alert">{error}</span>}
    {signedIn
      ? <button onClick={() => void logout().then(() => location.reload())}>Sign out</button>
      : <button disabled={checking} onClick={signIn}>{checking ? "Checking access…" : "Sign in with Google to edit"}</button>}
  </div>;
  return <App key={access?.email ?? "public"} initial={published} access={access} account={account} />;
}

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode><MapPage /></React.StrictMode>,
);
