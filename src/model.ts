export type Page = 'overview' | 'connections' | 'cloud' | 'backups' | 'history' | 'settings';
import type { Task, Config, Snapshot } from './mygo';
export type { Backup, Connection, FileResult, Preferences, Config, Task } from './mygo';
export type State = Config & Omit<Snapshot, 'config'>;
export const options = {
  concurrent: [1, 2, 3, 4, 5, 6, 8, 10],
  limit: ['不限速', '512 KB/s', '1 MB/s', '2 MB/s', '5 MB/s', '10 MB/s', '20 MB/s'],
  history: ['7 天', '30 天', '90 天', '180 天', '永久保留'],
};

export const speed = (t: Task) => t.rate;
export const uid = () => crypto.randomUUID();
export const isRunning = (t: Task) => ['等待中', '扫描中', '上传中'].includes(t.status);
export const isActive = (t: Task) => isRunning(t) || t.status === '已暂停';
export const failedCount = (t: Task) => t.failed;
export const duration = (seconds: number) =>
  `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
export const formatTime = (value: number) => new Date(value).toLocaleString('zh-CN', { hour12: false });
