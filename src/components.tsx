import { Button, Progress, Space, Table, Tag, Tooltip } from 'antd';
import { FileText, Folder, Pause, Play, RotateCw, X, Copy, Trash2 } from 'lucide-react';
import { copyText, useMenu } from './ContextMenu';
import type { ReactNode } from 'react';
import { duration, failedCount, formatTime, isActive, speed } from './model';
import type { Task } from './model';

export function Status({ value }: { value: string }) {
  const color = ['上传中', '扫描中', '实时'].includes(value)
    ? 'blue'
    : ['部分失败', '连接失败', '失败'].includes(value)
      ? 'red'
      : value === '已暂停'
        ? 'orange'
        : value === '定时'
          ? 'purple'
          : ['已完成', '已连接', '成功'].includes(value)
            ? 'green'
            : 'default';
  return (
    <Tag color={color} className="status">
      <span className="status-dot" />
      {value}
    </Tag>
  );
}
export function PageHeading({
  title,
  subtitle,
  actions,
}: {
  title: string;
  subtitle: string;
  actions?: ReactNode;
}) {
  return (
    <div className="page-heading">
      <div>
        <h1>{title}</h1>
        <p>{subtitle}</p>
      </div>
      <Space wrap>{actions}</Space>
    </div>
  );
}
export function Panel({
  title,
  extra,
  children,
  className = '',
}: {
  title: ReactNode;
  extra?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={`panel ${className}`}>
      <div className="panel-heading">
        <h2>{title}</h2>
        {extra}
      </div>
      {children}
    </section>
  );
}
export function FolderName({
  name,
  color = '#448eff',
  path,
}: {
  name: string;
  color?: string;
  path?: string;
}) {
  return (
    <div>
      <div className="folder-name">
        <Folder size={23} fill={color} color={color} fillOpacity={0.85} />
        <span>{name}</span>
      </div>
      {path ? (
        <div className="table-path" title={path}>
          {path}
        </div>
      ) : null}
    </div>
  );
}
export function IconButton({
  title,
  icon,
  onClick,
  danger = false,
  disabled = false,
}: {
  title: string;
  icon: ReactNode;
  onClick: () => void;
  danger?: boolean;
  disabled?: boolean;
}) {
  return (
    <Tooltip title={title}>
      <Button
        type="text"
        size="small"
        aria-label={title}
        icon={icon}
        onClick={onClick}
        danger={danger}
        disabled={disabled}
      />
    </Tooltip>
  );
}
export interface TaskActions {
  remove: (tasks: Task[], scope?: string) => void;
  details: (task: Task) => void;
  toggle: (task: Task) => void;
  cancel: (task: Task) => void;
  retry: (task?: Task) => void;
}
export function TaskButtons({
  task,
  actions,
  hideDetails,
}: {
  task: Task;
  actions: TaskActions;
  hideDetails?: boolean;
}) {
  return (
    <Space size={2}>
      {!hideDetails && (
        <Button type="link" size="small" onClick={() => actions.details(task)}>
          详情
        </Button>
      )}
      {isActive(task) ? (
        <>
          <IconButton
            title={task.status === '已暂停' ? '恢复任务' : '暂停任务'}
            icon={task.status === '已暂停' ? <Play size={16} /> : <Pause size={16} />}
            onClick={() => actions.toggle(task)}
          />
          <IconButton title="取消任务" icon={<X size={16} />} onClick={() => actions.cancel(task)} danger />
        </>
      ) : null}
      {failedCount(task) && !isActive(task) ? (
        <IconButton title="重试失败文件" icon={<RotateCw size={16} />} onClick={() => actions.retry(task)} />
      ) : null}
      {!isActive(task) && (
        <IconButton
          title="删除记录"
          icon={<Trash2 size={16} />}
          onClick={() => actions.remove([task])}
          danger
        />
      )}
    </Space>
  );
}
export function TaskTable({
  tasks,
  actions,
  selected,
  onSelect,
  compact = false,
}: {
  tasks: Task[];
  actions: TaskActions;
  selected?: string[];
  onSelect?: (ids: string[]) => void;
  compact?: boolean;
}) {
  const openMenu = useMenu();
  return (
    <Table<Task>
      rowSelection={
        onSelect
          ? {
              selectedRowKeys: selected,
              onChange: (keys) => onSelect(keys.map(String)),
              getCheckboxProps: (t) => ({ disabled: isActive(t), 'aria-label': '选择记录 ' + t.name }),
            }
          : undefined
      }
      onRow={(task) => ({
        onContextMenu: (e) =>
          openMenu(e, [
            { label: '任务详情', icon: FileText, run: () => actions.details(task) },
            { label: '复制本地路径', icon: Copy, run: () => copyText(task.local) },
            { label: '复制远程路径', icon: Copy, run: () => copyText(task.remote) },
            ...(isActive(task)
              ? [
                  {
                    label: task.status === '已暂停' ? '恢复任务' : '暂停任务',
                    icon: task.status === '已暂停' ? Play : Pause,
                    run: () => actions.toggle(task),
                  },
                  { label: '取消任务', icon: X, run: () => actions.cancel(task), danger: true },
                ]
              : []),
            ...(failedCount(task) && !isActive(task)
              ? [{ label: '重试失败文件', icon: RotateCw, run: () => actions.retry(task) }]
              : []),
            ...(!isActive(task)
              ? [{ label: '删除记录', icon: Trash2, danger: true, run: () => actions.remove([task]) }]
              : []),
          ]),
      })}
      rowKey="id"
      dataSource={tasks}
      pagination={compact ? false : { pageSize: 8, showSizeChanger: false, hideOnSinglePage: true }}
      scroll={{ x: compact ? 780 : 980 }}
      columns={[
        {
          title: '任务名称',
          key: 'name',
          render: (_, t) => (
            <FolderName name={t.name} color={t.color} path={isActive(t) ? t.current : undefined} />
          ),
        },
        ...(compact
          ? [
              { title: '目标连接', dataIndex: 'connectionName' },
              { title: '传输大小', dataIndex: 'size' },
            ]
          : [
              {
                title: '上传速度',
                render: (_: unknown, t: Task) =>
                  t.status === '上传中' ? speed(t).toFixed(2) + ' MB/s' : '—',
              },
            ]),
        { title: '状态', key: 'status', render: (_, t) => <Status value={t.status} /> },
        ...(compact
          ? []
          : [
              {
                title: '进度',
                key: 'progress',
                render: (_: unknown, t: Task) => (
                  <div className="table-progress">
                    <Progress
                      percent={Math.floor(t.progress)}
                      size="small"
                      status={t.status === '部分失败' ? 'exception' : undefined}
                    />
                  </div>
                ),
              },
            ]),
        {
          title: '文件',
          key: 'files',
          render: (_, t) => (
            <span>
              {t.total} 个
              {failedCount(t) ? <span className="danger-text"> · {failedCount(t)} 失败</span> : null}
            </span>
          ),
        },
        {
          title: '开始时间',
          key: 'startedAt',
          render: (_, t) => <span className="muted">{formatTime(t.startedAt)}</span>,
        },
        ...(compact
          ? []
          : [{ title: '耗时', key: 'elapsed', render: (_: unknown, t: Task) => duration(t.elapsed) }]),
        {
          title: '操作',
          key: 'actions',
          align: 'right',
          render: (_, t) => <TaskButtons task={t} actions={actions} />,
        },
      ]}
      locale={{
        emptyText: (
          <div className="empty">
            <FileText size={30} />
            <p>暂无任务记录</p>
          </div>
        ),
      }}
    />
  );
}
export function downloadText(filename: string, text: string, type = 'text/plain') {
  const url = URL.createObjectURL(new Blob([text], { type: `${type};charset=utf-8` }));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
