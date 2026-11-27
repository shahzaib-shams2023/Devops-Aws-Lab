/**
 * TaskFlow Minimal UI (Tier 1: Presentation Layer)
 * -----------------------------------------------------------------------------
 * Intentionally simple single-page React client.
 * Communicates strictly over HTTP JSON APIs (`/api/tasks` and `/health`) —
 * the frontend never talks directly to PostgreSQL.
 */

import { useEffect, useState } from 'react';

async function apiRequest(url, options = {}) {
  const response = await fetch(url, {
    headers: { 'Content-Type': 'application/json', ...options.headers },
    ...options
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data.error || `Request failed (${response.status})`);
  }
  return data;
}

export default function App() {
  const [tasks, setTasks] = useState([]);
  const [activities, setActivities] = useState([]);
  const [cacheStatus, setCacheStatus] = useState('—');
  const [health, setHealth] = useState({ status: 'checking', dependencies: {} });
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [editingId, setEditingId] = useState(null);
  const [editTitle, setEditTitle] = useState('');
  const [editDescription, setEditDescription] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  async function loadAll() {
    setError('');
    try {
      const [tasksRes, activitiesRes] = await Promise.all([
        apiRequest('/api/tasks'),
        apiRequest('/api/tasks/activities')
      ]);
      setTasks(tasksRes.tasks || []);
      setCacheStatus(tasksRes.meta?.cacheStatus || 'BYPASS');
      setActivities(activitiesRes.activities || []);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }

    // Check /health separately so degraded DB status still renders cleanly.
    try {
      const res = await fetch('/health');
      const data = await res.json();
      setHealth(data);
    } catch {
      setHealth({ status: 'unreachable', dependencies: { database: 'unknown' } });
    }
  }

  useEffect(() => {
    loadAll();
  }, []);

  async function handleCreate(e) {
    e.preventDefault();
    setError('');
    try {
      await apiRequest('/api/tasks', {
        method: 'POST',
        body: JSON.stringify({ title, description })
      });
      setTitle('');
      setDescription('');
      await loadAll();
    } catch (err) {
      setError(err.message);
    }
  }

  async function handleToggleComplete(task) {
    setError('');
    try {
      await apiRequest(`/api/tasks/${task.id}/complete`, {
        method: 'PATCH',
        body: JSON.stringify({ completed: !task.completed })
      });
      await loadAll();
    } catch (err) {
      setError(err.message);
    }
  }

  function startEdit(task) {
    setEditingId(task.id);
    setEditTitle(task.title);
    setEditDescription(task.description || '');
  }

  async function handleSaveEdit(id) {
    setError('');
    try {
      await apiRequest(`/api/tasks/${id}`, {
        method: 'PUT',
        body: JSON.stringify({ title: editTitle, description: editDescription })
      });
      setEditingId(null);
      await loadAll();
    } catch (err) {
      setError(err.message);
    }
  }

  async function handleDelete(id) {
    setError('');
    try {
      await apiRequest(`/api/tasks/${id}`, { method: 'DELETE' });
      await loadAll();
    } catch (err) {
      setError(err.message);
    }
  }

  return (
    <main className="container">
      <header className="header">
        <div>
          <h1>TaskFlow</h1>
          <p className="subtitle">Local DevOps & AWS Learning Lab</p>
        </div>
        <div className={`status-badge status-${health.status}`}>
          API: {health.status} | DB: {health.dependencies?.database || 'unknown'} | Redis:{' '}
          {health.dependencies?.redis || 'unknown'} | Kafka:{' '}
          {health.dependencies?.kafka || 'unknown'}
        </div>
      </header>

      {error && <div className="error-banner">{error}</div>}

      <section className="card">
        <h2>Create Task</h2>
        <form onSubmit={handleCreate} className="task-form">
          <input
            type="text"
            placeholder="Task title (required)"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            required
          />
          <input
            type="text"
            placeholder="Short description (optional)"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
          />
          <button type="submit">Add Task</button>
        </form>
      </section>

      <section className="card">
        <div className="section-row">
          <h2>
            Tasks ({tasks.length}) <span className="muted">· Cache: {cacheStatus}</span>
          </h2>
          <button type="button" className="secondary" onClick={loadAll}>
            Refresh
          </button>
        </div>

        {loading ? (
          <p className="muted">Loading tasks...</p>
        ) : tasks.length === 0 ? (
          <p className="muted">No tasks yet. Create one above.</p>
        ) : (
          <ul className="task-list">
            {tasks.map((task) => (
              <li key={task.id} className={task.completed ? 'task-item done' : 'task-item'}>
                {editingId === task.id ? (
                  <div className="edit-row">
                    <input
                      type="text"
                      value={editTitle}
                      onChange={(e) => setEditTitle(e.target.value)}
                    />
                    <input
                      type="text"
                      value={editDescription}
                      onChange={(e) => setEditDescription(e.target.value)}
                    />
                    <button type="button" onClick={() => handleSaveEdit(task.id)}>
                      Save
                    </button>
                    <button type="button" className="secondary" onClick={() => setEditingId(null)}>
                      Cancel
                    </button>
                  </div>
                ) : (
                  <>
                    <div className="task-main">
                      <input
                        type="checkbox"
                        checked={task.completed}
                        onChange={() => handleToggleComplete(task)}
                      />
                      <div>
                        <strong>{task.title}</strong>
                        {task.description && <p className="task-desc">{task.description}</p>}
                      </div>
                    </div>
                    <div className="task-actions">
                      <button type="button" className="secondary" onClick={() => startEdit(task)}>
                        Edit
                      </button>
                      <button type="button" className="danger" onClick={() => handleDelete(task.id)}>
                        Delete
                      </button>
                    </div>
                  </>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="card">
        <h2>Task Activity / History</h2>
        {activities.length === 0 ? (
          <p className="muted">No activity recorded yet.</p>
        ) : (
          <ul className="activity-list">
            {activities.map((entry) => (
              <li key={entry.id}>
                <span className="action-tag">{entry.action}</span>{' '}
                <strong>{entry.task_title}</strong> — {entry.details}{' '}
                <span className="muted">
                  ({new Date(entry.created_at).toLocaleTimeString()})
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </main>
  );
}

