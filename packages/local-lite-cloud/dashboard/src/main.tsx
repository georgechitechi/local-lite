import { StrictMode, useEffect, useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';
import './styles.css';

type Project = { id: string; slug: string; name: string; status: string; createdAt: number };
type Scope = { id: string; projectId: string; label?: string; createdAt: number };
type ApiError = { error?: string };

class ApiRequestError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

const API = import.meta.env.VITE_CLOUD_API_URL || '/v1';
const AUTH_REQUIRED = import.meta.env.VITE_CLOUD_AUTH !== 'false';

function useCloudApi(token: string) {
  return useMemo(() => async <T,>(path: string, init: RequestInit = {}): Promise<T> => {
    const response = await fetch(`${API}${path}`, {
      ...init,
      headers: {
        ...(AUTH_REQUIRED && token ? { Authorization: `Bearer ${token}` } : {}),
        'Content-Type': 'application/json',
        ...init.headers,
      },
    });
    const data = (await response.json().catch(() => ({}))) as T & ApiError;
    if (!response.ok) throw new ApiRequestError(response.status, data.error || `Request failed (${response.status})`);
    return data;
  }, [token]);
}

function App() {
  const [token, setToken] = useState(() => AUTH_REQUIRED ? localStorage.getItem('ll-cloud-token') || '' : 'local-no-auth');
  const [draftToken, setDraftToken] = useState(token);
  const [projects, setProjects] = useState<Project[]>([]);
  const [selected, setSelected] = useState<Project | null>(null);
  const [scopes, setScopes] = useState<Scope[]>([]);
  const [name, setName] = useState('');
  const [slug, setSlug] = useState('');
  const [scopeId, setScopeId] = useState('');
  const [scopeLabel, setScopeLabel] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const api = useCloudApi(token);

  const refreshProjects = async () => {
    const result = await api<{ projects: Project[] }>('/projects');
    setProjects(result.projects);
    if (selected) setSelected(result.projects.find((item) => item.id === selected.id) || null);
  };

  useEffect(() => {
    if (!token) return;
    void refreshProjects().catch((error: Error) => {
      if (error instanceof ApiRequestError && error.status === 401) {
        localStorage.removeItem('ll-cloud-token');
        setToken('');
        setDraftToken('');
      } else {
        setMessage(error.message);
      }
    });
  }, [token]);

  useEffect(() => {
    if (!selected) {
      setScopes([]);
      return;
    }
    void api<{ scopes: Scope[] }>(`/projects/${selected.id}/scopes`)
      .then((result) => setScopes(result.scopes))
      .catch((error: Error) => setMessage(error.message));
  }, [selected, api]);

  const connect = (event: React.FormEvent) => {
    event.preventDefault();
    localStorage.setItem('ll-cloud-token', draftToken);
    setToken(draftToken.trim());
    setMessage('');
  };

  const createProject = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    try {
      await api('/projects', { method: 'POST', body: JSON.stringify({ name, slug }) });
      setName(''); setSlug(''); setMessage('Project created.'); await refreshProjects();
    } catch (error) { setMessage((error as Error).message); }
    finally { setBusy(false); }
  };

  const createScope = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!selected) return;
    setBusy(true);
    try {
      await api(`/projects/${selected.id}/scopes`, { method: 'POST', body: JSON.stringify({ id: scopeId, label: scopeLabel }) });
      setScopeId(''); setScopeLabel(''); setMessage('Scope created.');
      const result = await api<{ scopes: Scope[] }>(`/projects/${selected.id}/scopes`); setScopes(result.scopes);
    } catch (error) { setMessage((error as Error).message); }
    finally { setBusy(false); }
  };

  const removeScope = async (id: string) => {
    if (!selected || !window.confirm(`Delete scope "${id}"?`)) return;
    try {
      await api(`/projects/${selected.id}/scopes/${encodeURIComponent(id)}`, { method: 'DELETE' });
      setScopes(scopes.filter((scope) => scope.id !== id));
    } catch (error) { setMessage((error as Error).message); }
  };

  if (!token) return <main className="auth-shell"><section className="auth-card"><div className="brand"><span className="brand-mark">↗</span><span>local-lite <b>cloud</b></span></div><h1>Control plane, without the lock-in.</h1><p className="muted">Connect to your self-hosted cloud control plane.</p><form onSubmit={connect}><label>Admin token<input autoFocus type="password" value={draftToken} onChange={(event) => setDraftToken(event.target.value)} placeholder="LOCAL_LITE_CLOUD_ADMIN_TOKEN" /></label><button type="submit">Connect <span>→</span></button></form></section></main>;

  return <div className="app-shell"><header><div className="brand"><span className="brand-mark">↗</span><span>local-lite <b>cloud</b></span></div><div className="header-actions"><span className="status-dot" /> Connected <button className="ghost" onClick={() => { localStorage.removeItem('ll-cloud-token'); setToken(''); }}>Disconnect</button></div></header><main className="content"><div className="intro"><div><p className="eyebrow">SELF-HOSTED CONTROL PLANE</p><h1>Projects</h1><p className="muted">Manage isolated application environments and their scopes.</p></div><span className="pill">{projects.length} project{projects.length === 1 ? '' : 's'}</span></div>{message && <div className="notice">{message}<button onClick={() => setMessage('')}>×</button></div>}<div className="workspace"><section className="panel"><div className="panel-heading"><h2>All projects</h2><button className="icon-button" onClick={() => void refreshProjects()}>↻</button></div><form className="create-form" onSubmit={createProject}><input required value={name} onChange={(event) => setName(event.target.value)} placeholder="Project name" /><input required value={slug} onChange={(event) => setSlug(event.target.value)} placeholder="project-slug" pattern="[a-z0-9\-]+" /><button disabled={busy}>Create</button></form><div className="project-list">{projects.map((project) => <button className={`project-row ${selected?.id === project.id ? 'selected' : ''}`} key={project.id} onClick={() => setSelected(project)}><span className="project-icon">{project.name.slice(0, 1).toUpperCase()}</span><span className="project-copy"><b>{project.name}</b><small>{project.slug}</small></span><span className={`status ${project.status}`}>{project.status}</span><span>›</span></button>)}{projects.length === 0 && <div className="empty">No projects yet. Create your first one above.</div>}</div></section><section className="panel detail-panel">{selected ? <><div className="panel-heading"><div><p className="eyebrow">PROJECT</p><h2>{selected.name}</h2></div><span className={`status ${selected.status}`}>{selected.status}</span></div><div className="detail-meta"><span>Slug</span><b>{selected.slug}</b><span>Project ID</span><code>{selected.id}</code></div><div className="section-heading"><div><h3>Scopes</h3><p className="muted">Generic isolation boundaries for application data.</p></div><span className="pill">{scopes.length}</span></div><form className="scope-form" onSubmit={createScope}><input required value={scopeId} onChange={(event) => setScopeId(event.target.value)} placeholder="scope-id" /><input value={scopeLabel} onChange={(event) => setScopeLabel(event.target.value)} placeholder="Label (optional)" /><button disabled={busy}>Add scope</button></form><div className="scope-list">{scopes.map((scope) => <div className="scope-row" key={scope.id}><span className="scope-symbol">◈</span><span><b>{scope.label || scope.id}</b><small>{scope.id}</small></span><button className="danger-link" onClick={() => void removeScope(scope.id)}>Delete</button></div>)}{scopes.length === 0 && <div className="empty">No scopes configured for this project.</div>}</div></> : <div className="empty detail-empty"><span className="large-symbol">◫</span><h2>Select a project</h2><p>Choose a project to inspect and manage its scopes.</p></div>}</section></div></main></div>;
}

createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>);
