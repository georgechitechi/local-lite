import { StrictMode, useEffect, useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';
import './styles.css';

type Project = {
  id: string;
  slug: string;
  name: string;
  status: string;
  createdAt: number;
};
type Scope = {
  id: string;
  projectId: string;
  label?: string;
  createdAt: number;
};
type ApiError = { error?: string };
class ApiRequestError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}
const API = import.meta.env.VITE_CLOUD_API_URL || '/v1';
const AUTH_REQUIRED = import.meta.env.VITE_CLOUD_AUTH !== 'false';

function useApi(token: string) {
  return useMemo(
    () =>
      async <T,>(path: string, init: RequestInit = {}) => {
        const response = await fetch(`${API}${path}`, {
          ...init,
          headers: {
            ...(AUTH_REQUIRED && token
              ? { Authorization: `Bearer ${token}` }
              : {}),
            'Content-Type': 'application/json',
            ...init.headers,
          },
        });
        const data = (await response.json().catch(() => ({}))) as T & ApiError;
        if (!response.ok)
          throw new ApiRequestError(
            response.status,
            data.error || `Request failed (${response.status})`,
          );
        return data as T;
      },
    [token],
  );
}
function Icon({ name }: { name: string }) {
  const paths: Record<string, string> = {
    grid: 'M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z',
    layers: 'M12 3 3 8l9 5 9-5-9-5Zm-9 9 9 5 9-5M3 16l9 5 9-5',
    activity: 'M3 12h4l2-7 4 14 2-7h6',
    settings: 'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8Zm0-5v2m0 14v2M3 12h2m14 0h2',
    plus: 'M12 5v14M5 12h14',
    arrow: 'M5 12h13m-6-6 6 6-6 6',
    back: 'M19 12H5m6 6-6-6 6-6',
    search: 'm21 21-4.4-4.4m2.4-5.1a7.5 7.5 0 1 1-15 0',
  };
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d={paths[name] || paths.grid} />
    </svg>
  );
}
function Brand() {
  return (
    <div className="brand">
      <span className="logo-mark">ll</span>
      <span>
        local-lite <strong>cloud</strong>
      </span>
    </div>
  );
}
function Metric({
  label,
  value,
  detail,
  icon,
  accent,
}: {
  label: string;
  value: string | number;
  detail: string;
  icon: string;
  accent?: boolean;
}) {
  return (
    <div className="metric">
      <div className={`metric-icon ${accent ? 'accent' : ''}`}>
        <Icon name={icon} />
      </div>
      <div>
        <p>{label}</p>
        <strong>{value}</strong>
        <small>{detail}</small>
      </div>
    </div>
  );
}
function Sidebar({
  projects,
  onProjects,
  onSignOut,
}: {
  projects: Project[];
  onProjects: () => void;
  onSignOut: () => void;
}) {
  return (
    <aside className="sidebar">
      <Brand />
      <div className="workspace-switcher">
        <span className="workspace-avatar">L</span>
        <span>
          <small>WORKSPACE</small>
          <b>Local development</b>
        </span>
        <span className="chevron">⌄</span>
      </div>
      <nav>
        <p className="nav-label">MANAGE</p>
        <button className="nav-item active">
          <Icon name="grid" /> Overview
        </button>
        <button className="nav-item" onClick={onProjects}>
          <Icon name="layers" /> Projects{' '}
          <span className="nav-count">{projects.length}</span>
        </button>
        <button className="nav-item">
          <Icon name="activity" /> Activity
        </button>
        <p className="nav-label second">SYSTEM</p>
        <button className="nav-item">
          <Icon name="settings" /> Settings
        </button>
      </nav>
      <div className="sidebar-bottom">
        <div className="connection">
          <span className="online-dot" />
          <span>
            <b>Connected</b>
            <small>Local API · 8787</small>
          </span>
        </div>
        <button className="user-row" onClick={onSignOut}>
          <span className="user-avatar">A</span>
          <span>
            <b>Admin</b>
            <small>{AUTH_REQUIRED ? 'Sign out' : 'Local mode'}</small>
          </span>
          <span>•••</span>
        </button>
      </div>
    </aside>
  );
}
function ProjectDetail({
  project,
  scopes,
  scopeId,
  scopeLabel,
  setScopeId,
  setScopeLabel,
  createScope,
  removeScope,
  busy,
  onBack,
}: {
  project: Project;
  scopes: Scope[];
  scopeId: string;
  scopeLabel: string;
  setScopeId: (value: string) => void;
  setScopeLabel: (value: string) => void;
  createScope: (event: React.FormEvent) => void;
  removeScope: (id: string) => void;
  busy: boolean;
  onBack: () => void;
}) {
  return (
    <>
      <button className="back-link" onClick={onBack}>
        <Icon name="back" /> Back to projects
      </button>
      <section className="detail-heading">
        <div>
          <p className="kicker">PROJECT</p>
          <h1>{project.name}</h1>
          <p>
            Manage configuration and isolation boundaries for this environment.
          </p>
        </div>
        <span className="status-badge large">
          <i />
          {project.status}
        </span>
      </section>
      <section className="detail-cards">
        <div>
          <small>Project slug</small>
          <b>{project.slug}</b>
        </div>
        <div>
          <small>Project ID</small>
          <code>{project.id}</code>
        </div>
        <div>
          <small>Created</small>
          <b>{new Date(project.createdAt).toLocaleDateString()}</b>
        </div>
      </section>
      <section className="panel scopes-panel">
        <div className="panel-title">
          <div>
            <h2>Scopes</h2>
            <p>Generic isolation boundaries for application data.</p>
          </div>
          <span className="count-pill">{scopes.length}</span>
        </div>
        <form className="inline-form" onSubmit={createScope}>
          <input
            required
            value={scopeId}
            onChange={(event) => setScopeId(event.target.value)}
            placeholder="scope-id"
          />
          <input
            value={scopeLabel}
            onChange={(event) => setScopeLabel(event.target.value)}
            placeholder="Label (optional)"
          />
          <button className="primary" disabled={busy}>
            <Icon name="plus" /> Add scope
          </button>
        </form>
        <div className="scope-table">
          {scopes.map((scope) => (
            <div className="scope-row" key={scope.id}>
              <span className="scope-icon">◈</span>
              <span>
                <b>{scope.label || scope.id}</b>
                <small>{scope.id}</small>
              </span>
              <span className="scope-date">
                {new Date(scope.createdAt).toLocaleDateString()}
              </span>
              <button
                className="danger-link"
                onClick={() => removeScope(scope.id)}
              >
                Delete
              </button>
            </div>
          ))}
          {scopes.length === 0 && (
            <div className="empty-table compact">
              <span className="empty-icon">◈</span>
              <b>No scopes configured</b>
              <span>Add a scope to isolate application data.</span>
            </div>
          )}
        </div>
      </section>
    </>
  );
}

function App() {
  const [token, setToken] = useState(() =>
    AUTH_REQUIRED
      ? localStorage.getItem('ll-cloud-token') || ''
      : 'local-no-auth',
  );
  const [draftToken, setDraftToken] = useState(token);
  const [projects, setProjects] = useState<Project[]>([]);
  const [selected, setSelected] = useState<Project | null>(null);
  const [scopes, setScopes] = useState<Scope[]>([]);
  const [search, setSearch] = useState('');
  const [showCreate, setShowCreate] = useState(false);
  const [name, setName] = useState('');
  const [slug, setSlug] = useState('');
  const [scopeId, setScopeId] = useState('');
  const [scopeLabel, setScopeLabel] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const api = useApi(token);
  const refreshProjects = async () => {
    const result = await api<{ projects: Project[] }>('/projects');
    setProjects(result.projects);
    if (selected)
      setSelected(
        result.projects.find((item) => item.id === selected.id) || null,
      );
  };
  const refreshScopes = async (project: Project) => {
    const result = await api<{ scopes: Scope[] }>(
      `/projects/${project.id}/scopes`,
    );
    setScopes(result.scopes);
  };
  useEffect(() => {
    if (!token) return;
    void refreshProjects().catch((error: Error) => {
      if (error instanceof ApiRequestError && error.status === 401) {
        localStorage.removeItem('ll-cloud-token');
        setToken('');
        setDraftToken('');
      } else setMessage(error.message);
    });
  }, [token]);
  useEffect(() => {
    if (selected)
      void refreshScopes(selected).catch((error: Error) =>
        setMessage(error.message),
      );
    else setScopes([]);
  }, [selected]);
  const filtered = projects.filter((project) =>
    `${project.name} ${project.slug}`
      .toLowerCase()
      .includes(search.toLowerCase()),
  );
  const connect = (event: React.FormEvent) => {
    event.preventDefault();
    localStorage.setItem('ll-cloud-token', draftToken.trim());
    setToken(draftToken.trim());
  };
  const createProject = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    try {
      await api('/projects', {
        method: 'POST',
        body: JSON.stringify({ name, slug }),
      });
      setName('');
      setSlug('');
      setShowCreate(false);
      setMessage('Project created.');
      await refreshProjects();
    } catch (error) {
      setMessage((error as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const createScope = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!selected) return;
    setBusy(true);
    try {
      await api(`/projects/${selected.id}/scopes`, {
        method: 'POST',
        body: JSON.stringify({ id: scopeId, label: scopeLabel }),
      });
      setScopeId('');
      setScopeLabel('');
      await refreshScopes(selected);
    } catch (error) {
      setMessage((error as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const removeScope = async (id: string) => {
    if (!selected || !window.confirm(`Delete scope "${id}"?`)) return;
    try {
      await api(`/projects/${selected.id}/scopes/${encodeURIComponent(id)}`, {
        method: 'DELETE',
      });
      await refreshScopes(selected);
    } catch (error) {
      setMessage((error as Error).message);
    }
  };
  if (!token)
    return (
      <main className="auth-shell">
        <section className="auth-card">
          <Brand />
          <div className="auth-copy">
            <p className="kicker">SELF-HOSTED CONTROL PLANE</p>
            <h1>
              Build your cloud,
              <br />
              <em>your way.</em>
            </h1>
            <p>
              Manage projects, scopes, and infrastructure from one focused
              workspace.
            </p>
          </div>
          <form onSubmit={connect}>
            <label>
              Admin token
              <input
                autoFocus
                type="password"
                value={draftToken}
                onChange={(event) => setDraftToken(event.target.value)}
                placeholder="LOCAL_LITE_CLOUD_ADMIN_TOKEN"
              />
            </label>
            <button className="primary wide">
              Continue <Icon name="arrow" />
            </button>
          </form>
        </section>
      </main>
    );
  return (
    <div className="app-shell">
      <Sidebar
        projects={projects}
        onProjects={() => setSelected(null)}
        onSignOut={() => {
          localStorage.removeItem('ll-cloud-token');
          setToken('');
        }}
      />
      <main className="main-area">
        <header className="topbar">
          <div className="breadcrumbs">
            <span>Workspace</span>
            <b>/</b>
            <strong>{selected ? selected.name : 'Overview'}</strong>
          </div>
          <div className="top-actions">
            <span className="version">v0.1.0</span>
            <button className="help">?</button>
            <button
              className="primary small"
              onClick={() => setShowCreate(true)}
            >
              <Icon name="plus" /> New project
            </button>
          </div>
        </header>
        <div className="page-content">
          {selected ? (
            <ProjectDetail
              project={selected}
              scopes={scopes}
              scopeId={scopeId}
              scopeLabel={scopeLabel}
              setScopeId={setScopeId}
              setScopeLabel={setScopeLabel}
              createScope={createScope}
              removeScope={removeScope}
              busy={busy}
              onBack={() => setSelected(null)}
            />
          ) : (
            <>
              <section className="page-heading">
                <div>
                  <p className="kicker">OVERVIEW</p>
                  <h1>Good to see you.</h1>
                  <p>
                    Here’s what’s happening across your local cloud workspace.
                  </p>
                </div>
                <button className="primary" onClick={() => setShowCreate(true)}>
                  <Icon name="plus" /> Create project
                </button>
              </section>
              {message && (
                <div className="notice">
                  {message}
                  <button onClick={() => setMessage('')}>×</button>
                </div>
              )}
              <section className="metrics">
                <Metric
                  label="Total projects"
                  value={projects.length}
                  detail="Across this workspace"
                  icon="layers"
                />
                <Metric
                  label="Active projects"
                  value={
                    projects.filter((project) => project.status === 'active')
                      .length
                  }
                  detail="Ready to receive traffic"
                  icon="activity"
                  accent
                />
                <Metric
                  label="API status"
                  value="Healthy"
                  detail="127.0.0.1:8787"
                  icon="grid"
                  accent
                />
              </section>
              <section className="panel">
                <div className="panel-title">
                  <div>
                    <h2>Projects</h2>
                    <p>Application environments connected to your cloud.</p>
                  </div>
                  <button
                    className="text-button"
                    onClick={() => void refreshProjects()}
                  >
                    Refresh ↻
                  </button>
                </div>
                <div className="table-toolbar">
                  <div className="search">
                    <Icon name="search" />
                    <input
                      value={search}
                      onChange={(event) => setSearch(event.target.value)}
                      placeholder="Search projects..."
                    />
                  </div>
                  <span className="table-meta">
                    {filtered.length} result{filtered.length === 1 ? '' : 's'}
                  </span>
                </div>
                <div className="project-table">
                  <div className="table-head">
                    <span>Project</span>
                    <span>Status</span>
                    <span>Created</span>
                    <span />
                  </div>
                  {filtered.map((project) => (
                    <button
                      className="table-row"
                      key={project.id}
                      onClick={() => setSelected(project)}
                    >
                      <span className="project-cell">
                        <span className="project-avatar">
                          {project.name.slice(0, 1).toUpperCase()}
                        </span>
                        <span>
                          <b>{project.name}</b>
                          <small>{project.slug}</small>
                        </span>
                      </span>
                      <span>
                        <span className="status-badge">
                          <i />
                          {project.status}
                        </span>
                      </span>
                      <span className="date-cell">
                        {new Date(project.createdAt).toLocaleDateString()}
                      </span>
                      <span className="row-arrow">→</span>
                    </button>
                  ))}
                  {filtered.length === 0 && (
                    <div className="empty-table">
                      <span className="empty-icon">◌</span>
                      <b>No projects yet</b>
                      <span>
                        Create a project to start managing your cloud workspace.
                      </span>
                      <button
                        className="text-button"
                        onClick={() => setShowCreate(true)}
                      >
                        Create your first project →
                      </button>
                    </div>
                  )}
                </div>
              </section>
            </>
          )}
        </div>
      </main>
      {showCreate && (
        <div
          className="modal-backdrop"
          onMouseDown={(event) =>
            event.target === event.currentTarget && setShowCreate(false)
          }
        >
          <form className="modal" onSubmit={createProject}>
            <div className="modal-head">
              <div>
                <p className="kicker">NEW RESOURCE</p>
                <h2>Create project</h2>
              </div>
              <button
                type="button"
                className="close"
                onClick={() => setShowCreate(false)}
              >
                ×
              </button>
            </div>
            <p className="modal-copy">
              Create an isolated project environment for your application.
            </p>
            <label>
              Project name
              <input
                required
                autoFocus
                value={name}
                onChange={(event) => setName(event.target.value)}
                placeholder="My application"
              />
            </label>
            <label>
              Project slug
              <input
                required
                value={slug}
                onChange={(event) => setSlug(event.target.value)}
                placeholder="my-application"
                pattern="[a-z0-9\-]+"
              />
            </label>
            <div className="modal-actions">
              <button
                type="button"
                className="secondary"
                onClick={() => setShowCreate(false)}
              >
                Cancel
              </button>
              <button className="primary" disabled={busy}>
                Create project <Icon name="arrow" />
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
