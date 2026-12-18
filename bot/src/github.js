// Запись в репозиторий одним коммитом: Markdown-файл записи и, если есть, обложка.

const API = 'https://api.github.com';

async function gh(env, method, path, body) {
  if (!env.GITHUB_TOKEN) throw new Error('Не задан GITHUB_TOKEN');
  const res = await fetch(`${API}/repos/${env.GITHUB_REPO}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${env.GITHUB_TOKEN}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'fck-catalog-bot',
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (res.status === 404 && method === 'GET') return null;
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    const err = new Error(`GitHub ${method} ${path}: ${res.status} ${text.slice(0, 200)}`);
    err.status = res.status;
    throw err;
  }
  return res.status === 204 ? null : res.json();
}

/** Имена файлов, которые уже есть в папке (без расширения). */
export async function listNames(env, dir) {
  const branch = env.GITHUB_BRANCH || 'main';
  const items = await gh(env, 'GET', `/contents/${dir}?ref=${encodeURIComponent(branch)}`);
  return new Set((items || []).map((i) => i.name.replace(/\.[^.]+$/, '')));
}

export function uniqueName(base, taken, year) {
  if (!taken.has(base)) return base;
  if (year && !taken.has(`${base}-${year}`)) return `${base}-${year}`;
  for (let i = 2; ; i++) if (!taken.has(`${base}-${i}`)) return `${base}-${i}`;
}

export function toBase64(bytes) {
  let bin = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  return btoa(bin);
}

/**
 * files: [{ path, text } | { path, base64 }]
 * Возвращает sha коммита.
 */
export async function commitFiles(env, files, message) {
  const branch = env.GITHUB_BRANCH || 'main';
  const tree = [];
  for (const f of files) {
    const blob = await gh(env, 'POST', '/git/blobs', f.base64 != null
      ? { content: f.base64, encoding: 'base64' }
      : { content: f.text, encoding: 'utf-8' });
    tree.push({ path: f.path, mode: '100644', type: 'blob', sha: blob.sha });
  }
  // Если кто-то успел закоммитить между чтением и записью, пробуем ещё раз.
  for (let attempt = 0; attempt < 3; attempt++) {
    const ref = await gh(env, 'GET', `/git/ref/heads/${branch}`);
    if (!ref) throw new Error(`Ветка ${branch} не найдена`);
    const parent = await gh(env, 'GET', `/git/commits/${ref.object.sha}`);
    const newTree = await gh(env, 'POST', '/git/trees', { base_tree: parent.tree.sha, tree });
    const commit = await gh(env, 'POST', '/git/commits', { message, tree: newTree.sha, parents: [ref.object.sha] });
    try {
      await gh(env, 'PATCH', `/git/refs/heads/${branch}`, { sha: commit.sha });
      return commit.sha;
    } catch (e) {
      if (e.status !== 422 || attempt === 2) throw e;
    }
  }
}
