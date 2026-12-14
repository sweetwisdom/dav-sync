import { useState } from 'react';
import { Button, Input, Progress, Select, Space } from 'antd';
import {
  ArrowRight,
  BrushCleaning,
  CheckCircle2,
  ChevronRight,
  CircleAlert,
  Cloud,
  File,
  Folder,
  FolderUp,
  Link2,
  Pause,
  Play,
  Plus,
  RotateCw,
  Trash2,
  Upload,
} from 'lucide-react';
import { failedCount, isActive, isRunning, speed } from './model';
import type { Page } from './model';
import { useBackup } from './store';
import { IconButton, PageHeading, Panel, Status, TaskTable } from './components';
import type { TaskActions } from './components';

type OverviewProps = {
  go: (p: Page, status?: string) => void;
  actions: TaskActions;
  createBackup: () => void;
  createConnection: () => void;
};

function SpeedChart({ values }: { values: number[] }) {
  const peak = Math.max(...values);
  const top = Math.max(12, Math.ceil(peak / 3) * 3);
  const y = (v: number) => 88 - (v * 80) / top;
  const line = values.map((v, i) => (i ? 'L' : 'M') + (27 + i * 6) + ' ' + y(v)).join(' ');
  const rate = values[60]!;
  return (
    <Panel title="上传速度" extra={<span className="muted">最近 60 秒</span>}>
      <div className="speed">
        <div className="between">
          <strong>
            {rate.toFixed(2)} <small>MB/s</small>
          </strong>
          <span className="muted">峰值 {peak.toFixed(2)} MB/s</span>
        </div>
        <svg
          className="chart"
          viewBox="0 0 395 112"
          preserveAspectRatio="none"
          role="img"
          aria-label="最近一分钟上传速度"
        >
          <defs>
            <linearGradient id="area" x1="0" y1="0" x2="0" y2="1">
              <stop stopColor="#1677ff" stopOpacity=".24" />
              <stop offset="1" stopColor="#1677ff" stopOpacity=".015" />
            </linearGradient>
          </defs>
          {[0, 1, 2, 3].map((i) => (
            <g key={i}>
              <path d={'M27 ' + y((top * i) / 3) + 'H387'} stroke="#e8edf5" strokeDasharray="4 4" />
              <text x={0} y={y((top * i) / 3) + 4}>
                {(top * i) / 3}
              </text>
            </g>
          ))}
          <path d={line + 'L387 88H27Z'} fill="url(#area)" />
          <path d={line} fill="none" stroke="#2786ff" strokeWidth={2} strokeLinejoin="round" />
          <circle cx={387} cy={y(rate)} r="3.5" fill="#1677ff" stroke="white" />
          {['60 秒前', '45 秒', '30 秒', '15 秒', '现在'].map((v, i) => (
            <text key={v} x={27 + i * 90} y={107} textAnchor={i === 0 ? 'start' : i === 4 ? 'end' : 'middle'}>
              {v}
            </text>
          ))}
        </svg>
      </div>
    </Panel>
  );
}

export function Overview({ go, actions, createBackup, createConnection }: OverviewProps) {
  const {
    state: { connections, backups, tasks, rates },
  } = useBackup();
  const running = tasks.filter(isRunning);
  const current = running[0] ?? tasks.find(isActive);
  const stats = [
    ['存储连接', connections.length, Cloud, 'connections'],
    ['备份任务', backups.length, FolderUp, 'backups'],
    ['运行中任务', running.length, Upload, 'history', '运行中'],
    ['失败文件', tasks.reduce((n, t) => n + failedCount(t), 0), CircleAlert, 'history', '部分失败'],
  ] as const;
  return (
    <>
      <PageHeading
        title="概览"
        subtitle=""
        actions={
          <>
            <Button icon={<RotateCw size={16} />} onClick={() => actions.retry()}>
              重试失败项
            </Button>
            <Button icon={<Link2 size={16} />} onClick={() => createConnection()}>
              新建连接
            </Button>
            <Button type="primary" icon={<Plus size={16} />} onClick={() => createBackup()}>
              新建备份
            </Button>
          </>
        }
      />
      <div className="stats">
        {stats.map(([label, value, Icon, page, status]) => (
          <button className="panel stat" key={label} onClick={() => go(page, status)}>
            <div>
              {label}
              <strong className={status === '部分失败' && value ? 'danger-text' : ''}>{value}</strong>
            </div>
            <span>
              <Icon size={24} />
            </span>
          </button>
        ))}
      </div>
      <div className="live">
        <Panel
          title="当前传输"
          extra={
            current && (
              <Space>
                <Status value={current.status} />
                <IconButton
                  title={current.status === '已暂停' ? '恢复' : '暂停'}
                  onClick={() => actions.toggle(current)}
                  icon={current.status === '已暂停' ? <Play size={16} /> : <Pause size={16} />}
                />
              </Space>
            )
          }
        >
          {current ? (
            <div className="transfer">
              <div className="inline-icon">
                <span className="folder-icon">
                  <Folder size={25} fill={current.color} color={current.color} />
                </span>
                <div className="spacer">
                  <b>{current.name}</b>
                  <div className="path">
                    {current.local} <ArrowRight size={14} /> {current.connectionName}
                  </div>
                </div>
                <IconButton
                  title="任务详情"
                  onClick={() => actions.details(current)}
                  icon={<ChevronRight size={17} />}
                />
              </div>
              <div className="between file">
                <span className="inline-icon">
                  <File size={15} />
                  {current.current || '正在整理文件'}
                </span>
                <b>{Math.floor(current.progress)}%</b>
              </div>
              <Progress
                percent={current.progress}
                showInfo={false}
                strokeColor={current.status === '已暂停' ? '#faad14' : '#1677ff'}
              />
              <div className="between muted">
                <span>
                  {current.done} / {current.total} 个文件
                </span>
                <span>
                  {current.status === '上传中' ? speed(current).toFixed(2) + ' MB/s' : current.status}
                </span>
              </div>
            </div>
          ) : (
            <div className="empty">
              <CheckCircle2 size={32} color="#19ad74" />
              <p>暂无正在传输的文件</p>
            </div>
          )}
        </Panel>
        <SpeedChart values={rates} />
      </div>
      <Panel
        title="最近任务"
        extra={
          <Button type="link" onClick={() => go('history')}>
            全部记录 <ChevronRight size={14} />
          </Button>
        }
      >
        <TaskTable tasks={tasks.filter((t) => !isActive(t)).slice(0, 5)} compact actions={actions} />
      </Panel>
    </>
  );
}

export function HistoryPage({ actions, initialFilter }: { actions: TaskActions; initialFilter: string }) {
  const { state } = useBackup();
  const [name, search] = useState('');
  const [status, setStatus] = useState(initialFilter);
  const [time, setTime] = useState('全部时间');
  const [selected, setSelected] = useState<string[]>([]);
  const midnight = new Date().setHours(0, 0, 0, 0);
  const day = 86400000;
  const rows = state.tasks.filter(
    (t) =>
      t.name.toLowerCase().includes(name.trim().toLowerCase()) &&
      (status === '全部状态' || status === t.status || (status === '运行中' && isRunning(t))) &&
      (time === '全部时间' ||
        (time === '今天' && t.startedAt >= midnight) ||
        (time === '昨天' && t.startedAt >= midnight - day && t.startedAt < midnight) ||
        (time === '最近 7 天' && t.startedAt >= midnight - 6 * day)),
  );
  const finished = rows.filter((t) => !isActive(t));
  const checked = finished.filter((t) => selected.includes(t.id));
  const filtered = !!name.trim() || status !== '全部状态' || time !== '全部时间';
  return (
    <>
      <PageHeading
        title="任务记录"
        subtitle="查看备份和文件上传进度与历史结果"
        actions={
          <>
            {checked.length > 0 ? (
              <Button
                danger
                icon={<Trash2 size={16} />}
                onClick={() => actions.remove(checked, '删除所选记录')}
              >
                删除所选（{checked.length}）
              </Button>
            ) : (
              <Button
                danger
                disabled={!finished.length}
                icon={<BrushCleaning size={16} />}
                onClick={() => actions.remove(finished, filtered ? '清理当前筛选结果' : '清理所有已结束记录')}
              >
                {filtered ? '清理筛选结果' : '清理记录'}
              </Button>
            )}
            <Button icon={<RotateCw size={16} />} onClick={() => actions.retry()}>
              重试失败项
            </Button>
          </>
        }
      />
      <section className="panel">
        <Space wrap className="filters">
          <Input
            placeholder="搜索任务名称"
            allowClear
            value={name}
            onChange={(e) => {
              setSelected([]);
              search(e.target.value);
            }}
          />
          <Select
            aria-label="任务状态"
            value={status}
            onChange={(v) => {
              setSelected([]);
              setStatus(v);
            }}
            options={[
              '全部状态',
              '运行中',
              '等待中',
              '扫描中',
              '上传中',
              '已暂停',
              '已完成',
              '部分失败',
              '已取消',
            ].map((value) => ({ value }))}
          />
          <Select
            aria-label="任务时间"
            value={time}
            onChange={(v) => {
              setSelected([]);
              setTime(v);
            }}
            options={['全部时间', '今天', '昨天', '最近 7 天'].map((value) => ({ value }))}
          />
          <Button
            onClick={() => {
              setSelected([]);
              search('');
              setStatus('全部状态');
              setTime('全部时间');
            }}
          >
            重置
          </Button>
        </Space>
        <TaskTable
          tasks={rows}
          actions={actions}
          selected={checked.map((t) => t.id)}
          onSelect={setSelected}
        />
        <div className="table-foot">共 {rows.length} 条记录</div>
      </section>
    </>
  );
}
