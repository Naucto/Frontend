/** The local Backend as the development tools (`seed-content`, `landing-clips`) call it. */
import { getOptionalEnv } from './env';

export const API = getOptionalEnv('NAUCTO_API', 'http://localhost:3000');

/**
 * Throws unless `url` names this machine. The tools that write to the Backend delete and rewrite
 * games by name, which is what a fixture wants and never what a shared server holds.
 */
export function assertLocal(url: string, tool: string): void {
  const { hostname } = new URL(url);
  if (!['localhost', '127.0.0.1', '[::1]'].includes(hostname)) {
    throw new Error(`${tool} refuses to run against ${url}: it is a local development tool.`);
  }
}

interface ApiInit extends Omit<RequestInit, 'headers'> {
  token?: string;
  json?: unknown;
  /** A record rather than `HeadersInit`, so it can be spread without becoming a list of indices. */
  headers?: Record<string, string>;
}

export async function api<T>(path: string, init: ApiInit = {}): Promise<T> {
  const { token, json, headers, ...rest } = init;
  const res = await fetch(`${API}${path}`, {
    ...rest,
    body: json === undefined ? rest.body : JSON.stringify(json),
    headers: {
      ...(json === undefined ? {} : { 'content-type': 'application/json' }),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...headers,
    },
  });
  if (!res.ok) {
    throw new Error(`${String(res.status)} ${init.method ?? 'GET'} ${path}: ${await res.text()}`);
  }
  const text = await res.text();
  return (text ? JSON.parse(text) : null) as T;
}

export interface ProjectRow {
  id: string;
  name: string;
}

export async function findOwn(token: string, name: string): Promise<ProjectRow | undefined> {
  const mine = await api<{ projects: ProjectRow[] }>('/projects?limit=100', { token });
  return mine.projects.find((project) => project.name === name);
}
