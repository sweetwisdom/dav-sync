import { createInitialState, failedCount, isActive, options } from './model';
import type { Backup, Connection, DemoConfig, DemoState, Preferences, Task } from './model';

export type Action =
  | { type: 'saveConnection'; value: Connection }
  | { type: 'deleteConnection'; id: string }
  | { type: 'saveBackup'; value: Backup }
  | { type: 'deleteBackup'; id: string }
  | { type: 'start'; task: Task }
  | { type: 'toggle'; id: string }
  | { type: 'cancel'; id: string }
  | { type: 'retry'; id?: string }
  | { type: 'tick' }
  | { type: 'preferences'; value: Preferences }
  | { type: 'mkdir'; connectionId: string; path: string; name: string }
  | { type: 'import'; config: DemoConfig };

function upsert<T extends { id: string }>(items: T[], value: T): T[] {
  return items.some((i) => i.id === value.id)
    ? items.map((i) => (i.id === value.id ? value : i))
    : [...items, value];
}
export function demoReducer(state: DemoState, action: Action): DemoState {
  const log = (text: string) =>
    [`${new Date().toLocaleTimeString('zh-CN', { hour12: false })} [DEMO] ${text}`, ...state.logs].slice(
      0,
      200,
    );
  switch (action.type) {
    case 'saveConnection':
      return {
        ...state,
        connections: upsert(state.connections, action.value),
        logs: log(`已保存连接：${action.value.name}`),
      };
    case 'deleteConnection':
      if (state.backups.some((b) => b.connectionId === action.id)) return state;
      return {
        ...state,
        connections: state.connections.filter((c) => c.id !== action.id),
        logs: log('已删除连接配置；远程数据不受影响。'),
      };
    case 'saveBackup':
      return {
        ...state,
        backups: upsert(state.backups, action.value),
        tasks: state.tasks.map((t) =>
          t.backupId === action.value.id &&
          !action.value.enabled &&
          ['等待中', '扫描中', '上传中'].includes(t.status)
            ? { ...t, status: '已暂停', resumeStatus: t.status }
            : t,
        ),
        logs: log(`已保存备份：${action.value.name}`),
      };
    case 'deleteBackup':
      if (state.tasks.some((t) => t.backupId === action.id && isActive(t))) return state;
      return {
        ...state,
        backups: state.backups.filter((b) => b.id !== action.id),
        logs: log('已删除备份配置；保留历史与远程文件。'),
      };
    case 'start':
      if (state.tasks.some((t) => t.backupId === action.task.backupId && isActive(t))) return state;
      return {
        ...state,
        tasks: [action.task, ...state.tasks],
        logs: log(`开始模拟备份：${action.task.name}`),
      };
    case 'toggle':
      return {
        ...state,
        tasks: state.tasks.map((t) => {
          if (t.id !== action.id || !isActive(t)) return t;
          if (t.status === '已暂停') {
            if (!state.backups.find((b) => b.id === t.backupId)?.enabled) return t;
            return { ...t, status: t.resumeStatus ?? '上传中', resumeStatus: undefined };
          }
          return { ...t, status: '已暂停', resumeStatus: t.status };
        }),
        logs: log('已切换模拟任务暂停状态。'),
      };
    case 'cancel':
      return {
        ...state,
        tasks: state.tasks.map((t) => (t.id === action.id && isActive(t) ? { ...t, status: '已取消' } : t)),
        logs: log('已取消模拟任务；已上传文件保留。'),
      };
    case 'retry': {
      const retried = state.tasks.filter(
        (t) =>
          failedCount(t) > 0 &&
          (!action.id || t.id === action.id) &&
          !state.tasks.some((other) => other.backupId === t.backupId && isActive(other)),
      );
      if (!retried.length) return state;
      const tasks = retried.map((t): Task => ({
        ...t,
        status: '等待中',
        progress: 0,
        elapsed: 0,
        startedAt: Date.now(),
        files: t.files.map((f) => (f.status === '失败' ? { ...f, status: '等待', error: undefined } : f)),
      }));
      return {
        ...state,
        tasks: [...tasks, ...state.tasks.filter((t) => !retried.includes(t))],
        logs: log('正在模拟重试失败文件，保留其他文件的结果。'),
      };
    }
    case 'tick': {
      const tasks = state.tasks.map((t): Task => {
        if (t.status === '等待中') return { ...t, status: '扫描中', elapsed: t.elapsed + 1 };
        if (t.status === '扫描中') return { ...t, status: '上传中', elapsed: t.elapsed + 1 };
        if (t.status !== '上传中') return t;
        const progress = Math.min(100, t.progress + (t.step ?? 4));
        const finished = Math.floor((t.files.length * progress) / 100);
        const files = t.files.map((f, i) =>
          i < finished && f.status === '等待' ? { ...f, status: '成功' as const } : f,
        );
        return {
          ...t,
          progress,
          files,
          elapsed: t.elapsed + 1,
          status: progress === 100 ? '已完成' : '上传中',
        };
      });
      const completed = tasks.filter((t, i) => t.status === '已完成' && state.tasks[i]?.status === '上传中');
      return {
        ...state,
        tasks,
        logs: completed.length
          ? log(`${completed.map((t) => t.name).join('、')}：模拟备份完成。`)
          : state.logs,
      };
    }
    case 'preferences':
      return { ...state, preferences: action.value, logs: log('已更新演示设置，系统配置未改变。') };
    case 'mkdir': {
      const dirs = getDirectories(state, action.connectionId);
      const names = dirs[action.path] ?? [];
      if (names.includes(action.name)) return state;
      return {
        ...state,
        directories: {
          ...state.directories,
          [action.connectionId]: {
            ...dirs,
            [action.path]: [...names, action.name],
            [`${action.path}${action.name}/`]: [],
          },
        },
        logs: log('已创建模拟远程文件夹。'),
      };
    }
    case 'import':
      return {
        ...state,
        ...action.config,
        tasks: [],
        directories: {},
        logs: log('已导入配置，请重新填写演示密码。'),
      };
  }
}
export function getDirectories(state: DemoState, id: string): Record<string, string[]> {
  return Object.hasOwn(state.directories, id)
    ? state.directories[id]!
    : {
        '/': ['Backup', 'Documents', 'Photos'],
        '/Backup/': ['工作文档', 'Projects'],
        '/Documents/': [],
        '/Photos/': ['2026'],
        '/Photos/2026/': [],
        '/Backup/工作文档/': [],
        '/Backup/Projects/': [],
      };
}
export function exportConfig(state: DemoState): DemoConfig {
  return {
    version: 1,
    connections: state.connections.map(({ id, name, url, username }) => ({
      id,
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
    return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password;
  } catch {
    return false;
  }
}
export function isRemotePath(path: string): boolean {
  return (
    path.startsWith('/') && !path.includes('\\') && !path.split('/').some((p) => ['.', '..'].includes(p))
  );
}
export function parseConfig(text: string): DemoConfig {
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
      !nonEmpty(v.username)
    )
      return invalid();
    return { id: v.id, name: v.name.trim(), url: v.url, username: v.username.trim(), status: '未测试' };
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
export { createInitialState };
