import { options } from './model';
import type { Backup, Connection, Config, State } from './model';
export function exportConfig(state: State): Config {
  return {
    version: 1,
    connections: state.connections.map(({ id, protocol, name, url, username }) => ({
      id,
      protocol,
      name,
      url,
      username,
      status: '未测试',
    })),
    backups: state.backups,
    preferences: state.preferences,
  };
}
export function isHttpUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return (
      ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password && !url.search && !url.hash
    );
  } catch {
    return false;
  }
}
export function isRemotePath(path: string): boolean {
  return (
    path.startsWith('/') && !path.includes('\\') && !path.split('/').some((p) => ['.', '..'].includes(p))
  );
}
export function parseConfig(text: string): Config {
  const raw: unknown = JSON.parse(text);
  const object = (v: unknown): v is Record<string, unknown> =>
    typeof v === 'object' && v !== null && !Array.isArray(v);
  const string = (v: unknown): v is string => typeof v === 'string';
  const nonEmpty = (v: unknown): v is string => string(v) && v.trim().length > 0;
  const invalid = (): never => {
    throw new Error('配置格式无效：请导入本应用导出的版本 1 JSON 配置，并检查字段与连接关联。');
  };
  if (
    !object(raw) ||
    raw.version !== 1 ||
    !Array.isArray(raw.connections) ||
    !Array.isArray(raw.backups) ||
    !object(raw.preferences)
  )
    return invalid();
  const connections = raw.connections.map((v): Connection => {
    if (
      !object(v) ||
      !nonEmpty(v.id) ||
      !nonEmpty(v.name) ||
      !string(v.url) ||
      !isHttpUrl(v.url) ||
      (v.protocol !== undefined && v.protocol !== 'webdav' && v.protocol !== 'alist') ||
      (v.protocol === 'alist' && v.username !== undefined && !string(v.username)) ||
      (v.protocol !== 'alist' && !nonEmpty(v.username))
    )
      return invalid();
    return {
      id: v.id,
      protocol: v.protocol ?? 'webdav',
      name: v.name.trim(),
      url: v.url,
      username: String(v.username ?? '').trim(),
      status: '未测试',
    };
  });
  const backups = raw.backups.map((v): Backup => {
    if (
      !object(v) ||
      !nonEmpty(v.id) ||
      !nonEmpty(v.name) ||
      !nonEmpty(v.local) ||
      !string(v.connectionId) ||
      !connections.some((c) => c.id === v.connectionId) ||
      !string(v.remote) ||
      !isRemotePath(v.remote) ||
      !string(v.mode) ||
      !['实时', '定时', '手动'].includes(v.mode) ||
      !string(v.time) ||
      !/^([01]\d|2[0-3]):[0-5]\d$/.test(v.time) ||
      !string(v.exclude) ||
      typeof v.enabled !== 'boolean'
    )
      return invalid();
    return {
      id: v.id,
      name: v.name.trim(),
      local: v.local.trim(),
      connectionId: v.connectionId,
      remote: v.remote,
      mode: v.mode as Backup['mode'],
      time: v.time,
      exclude: v.exclude,
      enabled: v.enabled,
      color: string(v.color) && /^#[0-9a-f]{6}$/i.test(v.color) ? v.color : '#448eff',
    };
  });
  if (
    new Set(connections.map((c) => c.id)).size !== connections.length ||
    new Set(backups.map((b) => b.id)).size !== backups.length
  )
    return invalid();
  const p = raw.preferences;
  if (
    ['startup', 'tray', 'success', 'failure'].some((key) => typeof p[key] !== 'boolean') ||
    !options.concurrent.includes(p.concurrent as number) ||
    !options.limit.includes(p.limit as string) ||
    !options.history.includes(p.history as string)
  )
    return invalid();
  return {
    version: 1,
    connections,
    backups,
    preferences: {
      startup: p.startup as boolean,
      tray: p.tray as boolean,
      success: p.success as boolean,
      failure: p.failure as boolean,
      concurrent: p.concurrent as number,
      limit: p.limit as string,
      history: p.history as string,
    },
  };
}
