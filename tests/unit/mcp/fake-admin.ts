/* eslint-disable @typescript-eslint/no-explicit-any -- finti debolmente tipizzati di firebase-admin */
/**
 * Sostituto in memoria di firebase-admin (Firestore + Auth), quanto basta per i test del server MCP.
 * Preso dal CRM (src/lib/mcp/test/fake-admin.ts, a sua volta da Zero Garage) e adattato.
 */
type Data = Record<string, unknown>;

class Timestamp {
  constructor(private ms: number) {}
  static fromMillis(ms: number) { return new Timestamp(ms); }
  static now() { return new Timestamp(Date.now()); }
  toMillis() { return this.ms; }
  toDate() { return new Date(this.ms); }
}
class Increment { constructor(public by: number) {} }
class Delete {}
const FieldValue = { increment: (n: number) => new Increment(n), serverTimestamp: () => Timestamp.now(), delete: () => new Delete() };

function clone<T>(v: T): T {
  if (v instanceof Timestamp || v === null || typeof v !== 'object') return v;
  if (Array.isArray(v)) return v.map(clone) as T;
  return Object.fromEntries(Object.entries(v as Data).map(([k, x]) => [k, clone(x)])) as T;
}

function applyMerge(target: Data, patch: Data): Data {
  const out: Data = { ...target };
  for (const [k, v] of Object.entries(patch)) {
    if (v instanceof Delete) delete out[k];
    else if (v instanceof Increment) out[k] = ((out[k] as number) ?? 0) + v.by;
    else if (v && typeof v === 'object' && !(v instanceof Timestamp) && !Array.isArray(v)) out[k] = applyMerge((out[k] as Data) ?? {}, v as Data);
    else out[k] = clone(v);
  }
  return out;
}
/** Firestore update(): each top-level key replaces the field (no deep merge), FieldValue.delete() removes it. */
function applyUpdate(target: Data, patch: Data): Data {
  const out: Data = { ...target };
  for (const [k, v] of Object.entries(patch)) {
    if (v instanceof Delete) delete out[k];
    else if (v instanceof Increment) out[k] = ((out[k] as number) ?? 0) + v.by;
    else out[k] = clone(v);
  }
  return out;
}
function resolveIncrements(d: Data): Data {
  return Object.fromEntries(Object.entries(d).map(([k, v]) => [k, v instanceof Increment ? v.by
    : v && typeof v === 'object' && !(v instanceof Timestamp) && !Array.isArray(v) ? resolveIncrements(v as Data) : clone(v)]));
}

export function createFakeAdmin() {
  let autoId = 0;
  const store = new Map<string, Data>();
  const reads: string[] = [];
  const users = new Map<string, { uid: string; disabled?: boolean }>();
  const idTokens = new Map<string, Data>();

  const snap = (path: string, data: Data | undefined) => ({
    id: path.split('/').pop()!, exists: data !== undefined, ref: docRef(path), data: () => (data ? clone(data) : undefined),
  });
  const get = (path: string) => { reads.push(path); return snap(path, store.get(path)); };

  type Write = () => void;
  const ops = (w: (f: Write) => void) => ({
    set: (ref: { path: string }, data: Data, opts?: { merge?: boolean }) => w(() => store.set(ref.path, opts?.merge ? applyMerge(store.get(ref.path) ?? {}, data) : resolveIncrements(data))),
    update: (ref: { path: string }, data: Data) => w(() => {
      if (!store.has(ref.path)) throw new Error(`NOT_FOUND ${ref.path}`);
      store.set(ref.path, applyUpdate(store.get(ref.path)!, data));
    }),
    delete: (ref: { path: string }) => w(() => { store.delete(ref.path); }),
  });

  function docRef(path: string): any {
    return {
      path, id: path.split('/').pop(),
      get: async () => get(path),
      set: async (d: Data, o?: { merge?: boolean }) => ops(f => f()).set({ path }, d, o),
      update: async (d: Data) => ops(f => f()).update({ path }, d),
      delete: async () => { store.delete(path); },
      create: async (d: Data) => { if (store.has(path)) throw new Error('ALREADY_EXISTS'); store.set(path, resolveIncrements(d)); },
      collection: (name: string) => query(`${path}/${name}`, []),
    };
  }

  type Filter = { field: string; op: string; value: unknown };
  function query(colPath: string, filters: Filter[], order?: { field: string; dir: string }, lim?: number): any {
    const cmp = (a: unknown, b: unknown) => {
      const x = a instanceof Timestamp ? a.toMillis() : a, y = b instanceof Timestamp ? b.toMillis() : b;
      return (x as number) < (y as number) ? -1 : (x as number) > (y as number) ? 1 : 0;
    };
    const run = () => {
      const depth = colPath.split('/').length + 1;
      let docs = [...store.entries()].filter(([p]) => p.startsWith(colPath + '/') && p.split('/').length === depth);
      for (const f of filters) {
        docs = docs.filter(([, d]) => {
          const v = d[f.field];
          if (v === undefined) return false;
          const c = cmp(v, f.value);
          if (f.op === 'in') return (f.value as unknown[]).some(x => cmp(v, x) === 0);
          return f.op === '==' ? c === 0 : f.op === '<' ? c < 0 : f.op === '<=' ? c <= 0 : f.op === '>=' ? c >= 0 : f.op === '>' ? c > 0 : false;
        });
      }
      if (order) docs.sort((a, b) => cmp(a[1][order.field], b[1][order.field]) * (order.dir === 'desc' ? -1 : 1));
      if (lim !== undefined) docs = docs.slice(0, lim);
      reads.push(colPath);
      const out = docs.map(([p, d]) => snap(p, d));
      return { docs: out, empty: out.length === 0, size: out.length };
    };
    return {
      where: (field: string, op: string, value: unknown) => query(colPath, [...filters, { field, op, value }], order, lim),
      orderBy: (field: string, dir = 'asc') => query(colPath, filters, { field, dir }, lim),
      limit: (n: number) => query(colPath, filters, order, n),
      get: async () => run(),
      add: async (d: Data) => { const id = `auto${++autoId}`; store.set(`${colPath}/${id}`, resolveIncrements(d)); return docRef(`${colPath}/${id}`); },
      listDocuments: async () => run().docs.map(d => d.ref),
      doc: (id: string) => docRef(`${colPath}/${id}`),
    };
  }

  const db = {
    doc: (p: string) => docRef(p),
    collection: (p: string) => query(p, []),
    batch: () => {
      const pending: Write[] = [];
      return { ...ops(f => pending.push(f)), commit: async () => { pending.forEach(f => f()); } };
    },
    runTransaction: async <T>(fn: (tx: any) => Promise<T>): Promise<T> => {
      const pending: Write[] = [];
      const tx = { ...ops(f => pending.push(f)), get: async (ref: any) => (typeof ref.path === 'string' ? get(ref.path) : ref.get()) };
      const out = await fn(tx);
      pending.forEach(f => f());
      return out;
    },
  };

  const firestore = Object.assign(() => db, { Timestamp, FieldValue });
  const auth = () => ({
    verifyIdToken: async (t: string) => { const d = idTokens.get(t); if (!d) throw new Error('bad token'); return clone(d); },
    getUser: async (uid: string) => { const u = users.get(uid); if (!u) throw new Error('auth/user-not-found'); return u; },
    createCustomToken: async () => 'custom',
  });
  const admin = { initializeApp: () => {}, firestore, auth, app: () => ({}) };
  return { admin, db, store, reads, users, idTokens, Timestamp, FieldValue };
}
