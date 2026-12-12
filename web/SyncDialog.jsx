import React, { useEffect, useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  Check,
  Github,
  LoaderCircle,
  RefreshCw,
} from "lucide-react";
import { Modal } from "./Dialogs.jsx";
import { api, send } from "./api.js";

export default function SyncDialog({ onClose, onSynced }) {
  const [repository, setRepository] = useState("");
  const [branch, setBranch] = useState("");
  const [lastSync, setLastSync] = useState(null);
  const [plan, setPlan] = useState(null);
  const [resolutions, setResolutions] = useState({});
  const [confirmed, setConfirmed] = useState(false);
  const [commitMessage, setCommitMessage] = useState("");
  const [result, setResult] = useState(null);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    api("/sync")
      .then((s) => {
        if (!active) return;
        setRepository(s.config?.repository || "");
        setBranch(s.config?.branch || "");
        setLastSync(s.lastSync);
      })
      .catch((e) => { if (active) setError(e.message); })
      .finally(() => { if (active) setBusy(false); });
    return () => { active = false; };
  }, []);
  const changed = () => {
    setPlan(null);
    setResult(null);
    setConfirmed(false);
    setCommitMessage("");
  };
  async function preview() {
    setBusy(true);
    setError("");
    setResult(null);
    setPlan(null);
    setConfirmed(false);
    setResolutions({});
    try {
      await send("/sync/config", { repository, branch }, "PUT");
      setPlan(await send("/sync/preview", {}));
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  async function apply() {
    setBusy(true);
    setError("");
    try {
      const value = await send("/sync/apply", {
        planId: plan.id,
        confirmUpload: confirmed,
        resolutions,
        ...(uploads > 0 && commitMessage.trim() && { commitMessage: commitMessage.trim() }),
      });
      setResult(value);
      setLastSync(value.syncedAt);
      setPlan(null);
      setCommitMessage("");
      onSynced();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  const rows = plan?.rows.filter((r) => r.action !== "unchanged") || [];
  const conflicts = rows.filter((r) => r.action === "conflict");
  const uploads = rows.filter(
    (r) =>
      r.action === "upload" ||
      (r.action === "conflict" && resolutions[r.path] === "local"),
  ).length;
  const unresolved = conflicts.some((r) => !resolutions[r.path]);
  return (
    <Modal title="Sync with GitHub" onClose={onClose} wide>
      <p className="dialog-intro">
        Keep PDFs, annotations, full discussions, and folders in your GitHub
        repository. Preview changes before syncing. Sync runs only when you
        start it.
      </p>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          preview();
        }}
      >
        <label className="field-label" htmlFor="sync-repo">
          GitHub repository
        </label>
        <input
          id="sync-repo"
          className="full-input"
          placeholder="https://github.com/owner/paper-library"
          value={repository}
          disabled={busy}
          onChange={(e) => {
            setRepository(e.target.value);
            changed();
          }}
        />
        <label className="field-label" htmlFor="sync-branch">
          Branch{" "}
          <span className="muted">optional; uses the repository default</span>
        </label>
        <input
          id="sync-branch"
          className="full-input"
          placeholder="Default branch"
          value={branch}
          disabled={busy}
          onChange={(e) => {
            setBranch(e.target.value);
            changed();
          }}
        />
        <div className="sync-toolbar">
          <span>
            {lastSync
              ? `Last synced ${new Date(lastSync).toLocaleString()}`
              : "Not synced yet"}
          </span>
          <button
            className="button secondary"
            disabled={busy || !repository.trim()}
          >
            {busy ? (
              <LoaderCircle size={15} className="spin" />
            ) : (
              <RefreshCw size={15} />
            )}{" "}
            Preview changes
          </button>
        </div>
      </form>
      {error && (
        <div className="inline-error" role="alert">
          {error}
        </div>
      )}
      {result && (
        <div className="sync-success" role="status">
          <Check size={18} /> Synced {result.uploaded} uploads and{" "}
          {result.downloaded} downloads.
          <a
            href={`https://github.com/${result.repository}`}
            target="_blank"
            rel="noreferrer"
          >
            View repository
          </a>
        </div>
      )}
      {plan && (
        <>
          <div className="sync-summary">
            <span className="sync-target">{plan.config.repository} · {plan.branch}</span>
            <strong>
              {plan.private === null ? "Repository visibility not reported by Git" : plan.private ? "Private repository" : "Public repository"}
            </strong>
            <span>
              {plan.summary.upload} uploads · {plan.summary.download} downloads
              · {plan.summary.conflict} conflicts
            </span>
          </div>
          {plan.private === false && (
            <p className="inline-error">
              This repository is public. Published PDFs, annotations, and
              discussions will be visible to everyone.
            </p>
          )}
          {plan.blocked.length > 0 && (
            <div className="inline-error">
              {plan.blocked.map((item, i) => (
                <p key={i}>{item}</p>
              ))}
            </div>
          )}
          {rows.length ? (
            <div className="sync-table-wrap">
              <table className="sync-table">
                <thead>
                  <tr>
                    <th>Paper or folder</th>
                    <th>Content</th>
                    <th>Change</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row) => (
                    <tr key={row.path}>
                      <td>{row.title}</td>
                      <td>
                        {row.kind}
                        <small>{(row.size / 1024).toFixed(0)} KiB</small>
                      </td>
                      <td>
                        {row.action === "conflict" ? (
                          <select
                            aria-label={`Resolve ${row.title} ${row.kind}`}
                            value={resolutions[row.path] || ""}
                            onChange={(e) => {
                              setResolutions({
                                ...resolutions,
                                [row.path]: e.target.value,
                              });
                              setConfirmed(false);
                            }}
                          >
                            <option value="">Choose a version</option>
                            <option value="local">Keep local · upload</option>
                            <option value="remote">
                              Keep GitHub · download
                            </option>
                          </select>
                        ) : (
                          <span>
                            {row.action === "upload" ? (
                              <ArrowUp size={14} />
                            ) : (
                              <ArrowDown size={14} />
                            )}{" "}
                            {row.action === "upload" ? "Upload" : "Download"}
                          </span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="sync-up-to-date">Your library is up to date.</p>
          )}
          {uploads > 0 && (
            <>
              <label className="field-label" htmlFor="sync-commit-message">
                Commit message <span className="muted">optional</span>
              </label>
              <textarea
                id="sync-commit-message"
                className="full-input"
                rows={2}
                placeholder="Sync Paperbraid papers and discussions"
                value={commitMessage}
                onChange={(event) => setCommitMessage(event.target.value)}
                disabled={busy}
              />
              <label className="sync-confirm">
                <input
                  type="checkbox"
                  checked={confirmed}
                  disabled={busy}
                  onChange={(e) => setConfirmed(e.target.checked)}
                />
                <span>
                  I approve creating a commit and publishing {uploads} {uploads === 1 ? "file" : "files"}
                  {" "}to {plan.config.repository}.
                </span>
              </label>
            </>
          )}
          {!!rows.length && (
            <div className="dialog-actions">
              <button
                className="button primary"
                disabled={
                  busy ||
                  unresolved ||
                  plan.blocked.length > 0 ||
                  (uploads > 0 && !confirmed)
                }
                onClick={apply}
              >
                {busy ? (
                  <LoaderCircle size={15} className="spin" />
                ) : (
                  <Github size={15} />
                )}{" "}
                {uploads ? "Publish & sync" : "Download changes"}
              </button>
            </div>
          )}
        </>
      )}
      <p className="small-hint">
        Uses Git and your existing Git credentials. Replaced local annotations are backed up.
        Changes made on both devices require a version choice; neither version
        is silently overwritten.
      </p>
    </Modal>
  );
}
