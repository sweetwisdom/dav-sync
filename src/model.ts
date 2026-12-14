export type Page = 'overview' | 'connections' | 'backups' | 'history' | 'settings';
export type TaskStatus = '等待中' | '扫描中' | '上传中' | '已暂停' | '已完成' | '部分失败' | '已取消';
export type ConnectionStatus = '已连接' | '未测试' | '连接失败';
export type Mode = '实时' | '定时' | '手动';

export interface Connection {
  id: string;
  name: string;
  url: string;
  username: string;
  status: ConnectionStatus;
}
export interface Backup {
  id: string;
  name: string;
  local: string;
  connectionId: string;
  remote: string;
  mode: Mode;
  time: string;
  exclude: string;
  enabled: boolean;
  color: string;
}
export interface FileResult {
  path: string;
  size: string;
  status: '成功' | '失败' | '跳过' | '等待';
  error?: string;
}
export interface Task {
  id: string;
  backupId: string;
  name: string;
  local: string;
  remote: string;
  connectionName: string;
  color: string;
  status: TaskStatus;
  resumeStatus?: TaskStatus;
  startedAt: number;
  elapsed: number;
  progress: number;
  step?: number;
  total: number;
  size: string;
  files: FileResult[];
}
export interface Preferences {
  startup: boolean;
  tray: boolean;
  success: boolean;
  failure: boolean;
  concurrent: number;
  limit: string;
  history: string;
}
export interface DemoConfig {
  version: 1;
  connections: Connection[];
  backups: Backup[];
  preferences: Preferences;
}
export interface DemoState extends DemoConfig {
  tasks: Task[];
  directories: Record<string, Record<string, string[]>>;
  logs: string[];
}
export const options = {
  concurrent: [1, 2, 3, 4, 5, 6, 8, 10],
  limit: ['不限速', '512 KB/s', '1 MB/s', '2 MB/s', '5 MB/s', '10 MB/s', '20 MB/s'],
  history: ['7 天', '30 天', '90 天', '180 天', '永久保留'],
};
export function speed(t: Task, ago = 0) {
  const x = t.elapsed - ago;
  if (t.status !== '上传中' || x < 2) return 0;
  return 7.4 + 1.8 * Math.sin(x / 6) + 1.1 * Math.cos(x / 2.3) + 0.9 * Math.sin(x * 2.7);
}
export const uid = () => crypto.randomUUID();
export const isRunning = (t: Task) => ['等待中', '扫描中', '上传中'].includes(t.status);
export const isActive = (t: Task) => isRunning(t) || t.status === '已暂停';
export const failedCount = (t: Task) => t.files.filter((f) => f.status === '失败').length;
export const duration = (seconds: number) =>
  `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
export const formatTime = (value: number) => new Date(value).toLocaleString('zh-CN', { hour12: false });

const examples: Record<string, [string, number][]> = {
  b1: [
    ['2026 年度项目总结.pptx', 18.6],
    ['项目计划.xlsx', 1.2],
    ['会议记录/十二月.docx', 0.8],
    ['归档/项目资料.zip', 128.4],
    ['报价单.pdf', 1.1],
  ],
  b2: [
    ['src/main.tsx', 0.03],
    ['README.md', 0.01],
    ['pnpm-lock.yaml', 0.16],
    ['release.zip', 186.3],
  ],
  b3: [
    ['IMG_20261214_1032.jpg', 7.1],
    ['IMG_20261214_1033.jpg', 5.8],
    ['IMG_20261214_1054.jpg', 8.5],
    ['旅行/封面.jpg', 3.2],
    ['旅行/视频.mp4', 845.7],
    ['相册索引.json', 0.1],
  ],
  b4: [
    ['品牌标识.svg', 0.2],
    ['首页.psd', 258.4],
    ['插画.ai', 70],
  ],
  b5: [
    ['十二月报表.xlsx', 3.1],
    ['发票归档.zip', 5.2],
  ],
  b6: [
    ['课程资料.pdf', 23.2],
    ['读书笔记.md', 0.1],
    ['练习.zip', 73.5],
  ],
};
function sampleFiles(id: string): FileResult[] {
  const entries = Object.hasOwn(examples, id) ? examples[id]! : examples.b1!;
  return entries.map(([path, size]) => ({ path, size: size + ' MB', status: '等待' }));
}
export function createTask(backup: Backup, connection: Connection, status: TaskStatus = '等待中'): Task {
  const files = sampleFiles(backup.id);
  const size = files.reduce((n, f) => n + parseFloat(f.size), 0).toFixed(1) + ' MB';
  return {
    id: uid(),
    backupId: backup.id,
    name: backup.name,
    local: backup.local,
    remote: backup.remote,
    connectionName: connection.name,
    color: backup.color,
    status,
    startedAt: Date.now(),
    elapsed: 0,
    progress: 0,
    total: files.length,
    size,
    files,
  };
}
export function createInitialState(): DemoState {
  const connections: Connection[] = [
    { id: 'c1', name: '家庭 NAS', url: 'https://nas.example.com/dav/', username: 'admin', status: '已连接' },
    {
      id: 'c2',
      name: '坚果云',
      url: 'https://dav.jianguoyun.com/dav/',
      username: 'work@example.com',
      status: '已连接',
    },
    {
      id: 'c3',
      name: '办公服务器',
      url: 'https://office.example.com/webdav/',
      username: 'backup',
      status: '已连接',
    },
  ];
  const backups: Backup[] = [
    {
      id: 'b1',
      name: '工作文档',
      local: 'D:\\Work\\Documents',
      connectionId: 'c1',
      remote: '/Backup/工作文档',
      mode: '实时',
      enabled: true,
      color: '#448eff',
      time: '09:00',
      exclude: '*.tmp\nnode_modules/\n.git/',
    },
    {
      id: 'b2',
      name: '项目源码',
      local: 'D:\\Projects',
      connectionId: 'c1',
      remote: '/Backup/Projects',
      mode: '实时',
      enabled: true,
      color: '#8272e9',
      time: '09:00',
      exclude: 'node_modules/\n.git/',
    },
    {
      id: 'b3',
      name: '个人照片',
      local: 'E:\\Photos',
      connectionId: 'c1',
      remote: '/Photos/2026',
      mode: '定时',
      enabled: true,
      color: '#f2aa3d',
      time: '09:00',
      exclude: '*.tmp',
    },
    {
      id: 'b4',
      name: '设计素材',
      local: 'D:\\Design',
      connectionId: 'c2',
      remote: '/素材库',
      mode: '手动',
      enabled: true,
      color: '#18b3a3',
      time: '09:00',
      exclude: '',
    },
    {
      id: 'b5',
      name: '财务报表',
      local: 'D:\\Finance',
      connectionId: 'c3',
      remote: '/财务归档',
      mode: '定时',
      enabled: true,
      color: '#4b9eff',
      time: '09:00',
      exclude: '',
    },
    {
      id: 'b6',
      name: '学习资料',
      local: 'E:\\Study',
      connectionId: 'c2',
      remote: '/学习资料',
      mode: '手动',
      enabled: false,
      color: '#8b96aa',
      time: '09:00',
      exclude: '',
    },
  ];
  const tasks = backups.map((b, index) => {
    const t = createTask(
      b,
      connections.find((c) => c.id === b.connectionId)!,
      index === 0 ? '上传中' : index === 2 ? '部分失败' : '已完成',
    );
    t.startedAt -= (index * 23 + 3) * 60000;
    t.elapsed = index === 0 ? 136 : 42 + index * 5;
    t.progress = index === 0 ? 68 : 100;
    if (index === 0) t.step = 0.25;
    if (index === 5) t.startedAt -= 86400000;
    t.files = t.files.map((f, i) => ({
      ...f,
      status: index === 0 && i >= 3 ? '等待' : i === 3 ? '跳过' : '成功',
    }));
    if (index === 2)
      t.files = t.files.map((f, i) =>
        i < 3
          ? {
              ...f,
              status: '失败',
              error: i === 0 ? '模拟错误：网络连接超时' : '模拟错误：503 Service Unavailable',
            }
          : f,
      );
    return t;
  });
  return {
    version: 1,
    connections,
    backups,
    tasks,
    directories: {},
    preferences: {
      startup: true,
      tray: true,
      success: false,
      failure: true,
      concurrent: 3,
      limit: '不限速',
      history: '30 天',
    },
    logs: [
      '[DEMO] 演示服务已启动，不连接远程服务器。',
      '[DEMO] 个人照片：3 个示例文件上传失败。',
      '[DEMO] 工作文档：模拟上传中。',
    ],
  };
}
