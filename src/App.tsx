import { lazy, Suspense, useState } from 'react';
import { App as AntApp, Button, Modal } from 'antd';
import {
  Bell,
  Cloud,
  FolderOpen,
  FolderUp,
  History,
  LayoutDashboard,
  Minus,
  Settings,
  Square,
  X,
  Link2,
} from 'lucide-react';
import { useMenu } from './ContextMenu';
import { desktop, isDesktop } from './desktop';
import { Service } from './mygo';
import { useBackup } from './store';
import { failedCount, isActive } from './model';
import type { Backup, Connection, Page, Task } from './model';
import { BackupForm, ConnectionForm, TaskDetails } from './dialogs';
import type { TaskActions } from './components';
import { Overview, HistoryPage } from './Activity';
import { Backups, Connections } from './Management';

import logo from './logo.svg';

const SettingsPage = lazy(() => import('./Settings'));
const CloudFiles = lazy(() => import('./CloudFiles'));
const navigation = [
  ['overview', '概览', LayoutDashboard],
  ['connections', '存储连接', Cloud],
  ['cloud', '云盘文件', FolderOpen],
  ['backups', '备份管理', FolderUp],
  ['history', '任务记录', History],
  ['settings', '设置', Settings],
] as const;

export default function App() {
  const { state, runAction } = useBackup();
  const { message, modal } = AntApp.useApp();
  const [page, setPage] = useState<Page>('overview');
  const [location, navigate] = useState({ id: '', dir: '/' });
  const openMenu = useMenu();
  function browse(id: string, dir = '/') {
    navigate({ id, dir: dir.replace(/\/+$/, '') + '/' });
    go('cloud');
  }
  const [filter, setFilter] = useState('全部状态');
  const [editing, setEditing] = useState<
    { kind: 'connection'; value?: Connection } | { kind: 'backup'; value?: Backup }
  >();
  const [detail, setDetail] = useState<string>();
  const [notifications, notify] = useState(false);
  const current = state.tasks.find((t) => t.id === detail);
  const failures = state.tasks.reduce((sum, t) => sum + failedCount(t), 0);
  function go(target: Page, status = '全部状态') {
    setPage(target);
    setFilter(status);
  }
  function editConnection(value?: Connection) {
    setEditing({ kind: 'connection', value });
  }
  function editBackup(value?: Backup) {
    if (!state.connections.length) {
      modal.confirm({
        title: '请先添加连接',
        content: '请先添加 WebDAV 或 AList 存储连接。',
        okText: '新建连接',
        onOk: () => editConnection(),
      });
    } else setEditing({ kind: 'backup', value });
  }
  const actions: TaskActions = {
    details: (t) => setDetail(t.id),
    remove(tasks, scope = '删除记录') {
      const ids = tasks.filter((t) => !isActive(t)).map((t) => t.id);
      if (!ids.length) return;
      modal.confirm({
        title: scope + '？',
        content:
          '将删除 ' +
          ids.length +
          ' 条已结束的任务记录及其明细，删除后无法重试。不会删除本地文件、云盘文件和备份配置。',
        okText: '确认删除',
        cancelText: '取消',
        okButtonProps: { danger: true },
        onOk: () =>
          runAction(async () => {
            const count = await Service.deleteRecords(ids);
            if (count) message.success('已删除 ' + count + ' 条任务记录');
            else message.info('没有可清理的记录');
          }),
      });
    },
    toggle(t) {
      if (
        !t.uploadConnectionId &&
        t.status === '已暂停' &&
        !state.backups.find((b) => b.id === t.backupId)?.enabled
      ) {
        message.warning('请先在备份管理中启用此备份');
        return;
      }
      void runAction(() => Service.control(t.id, 'toggle'));
    },
    cancel(t) {
      modal.confirm({
        title: t.uploadConnectionId ? '取消本次上传？' : '取消本次备份？',
        content: '已经上传的文件会保留，备份配置不会被删除。',
        okText: '取消任务',
        cancelText: t.uploadConnectionId ? '继续上传' : '继续备份',
        onOk: async () => {
          if (!(await runAction(() => Service.control(t.id, 'cancel')))) return;
          setDetail(undefined);
        },
      });
    },
    retry(t?: Task) {
      const failed = (t ? [t] : state.tasks).filter(
        (task, i, all) =>
          failedCount(task) > 0 &&
          all.findIndex((other) => other.backupId === task.backupId && other.failed > 0) === i,
      );
      if (!failed.length) {
        message.info('当前没有失败文件');
        return;
      }
      if (
        failed.some(
          (task) =>
            task.uploadConnectionId && !state.connections.some((c) => c.id === task.uploadConnectionId),
        )
      ) {
        message.warning('上传目标连接已删除，请重新选择连接和文件');
        return;
      }
      if (
        failed.some(
          (task) =>
            !task.uploadConnectionId && !state.backups.some((b) => b.id === task.backupId && b.enabled),
        )
      ) {
        message.warning('备份配置已删除或停用，请检查备份管理');
        return;
      }
      if (
        failed.some((task) =>
          state.tasks.some((other) => other.backupId === task.backupId && isActive(other)),
        )
      ) {
        message.info('对应备份已有任务，请等待完成或先取消任务');
        return;
      }
      modal.confirm({
        title: '重试失败文件',
        content:
          (t ? '本次重试 ' : '包含手动上传和每个备份最近一条失败记录，共重试 ') +
          failed.reduce((n, item) => n + failedCount(item), 0) +
          ' 个失败文件，已成功的文件不会重复上传。',
        okText: '立即重试',
        onOk: async () => {
          if (!(await runAction(() => Service.retry(t?.id ?? '')))) return;
          setDetail(undefined);
          go('history');
        },
      });
    },
  };
  function nativeAction(fn: () => Promise<void>) {
    void fn().catch((err) => message.error('窗口操作失败，' + String(err)));
  }
  return (
    <>
      <header className="titlebar">
        <div className="brand">
          <img width="30" height="30" alt="" src={logo} />
          云栈备份 <small>CloudVault</small>
        </div>
        <div className="window-controls">
          <button aria-label="通知" title="通知" onClick={() => notify(true)}>
            <Bell size={18} />
            {failures > 0 && <i />}
          </button>
          {isDesktop && (
            <>
              <span />
              <button aria-label="最小化" onClick={() => nativeAction(desktop.minimize)}>
                <Minus size={16} />
              </button>
              <button aria-label="最大化或还原" onClick={() => nativeAction(desktop.toggleMaximize)}>
                <Square size={14} />
              </button>
              <button className="close" aria-label="关闭窗口" onClick={() => nativeAction(desktop.close)}>
                <X size={17} />
              </button>
            </>
          )}
        </div>
      </header>
      <div className="shell">
        <aside>
          <nav>
            {navigation.map(([id, label, Icon]) => (
              <button
                key={id}
                aria-label={label}
                title={label}
                aria-current={page === id ? 'page' : undefined}
                onClick={() => go(id)}
              >
                <Icon size={18} />
                <span>{label}</span>
                {id === 'history' && failures > 0 && <small>{failures}</small>}
              </button>
            ))}
          </nav>
          <div className="service">
            <i />
            <span>本地服务已连接</span>
          </div>
          <div className="version">v0.1.0</div>
        </aside>
        <main
          key={page}
          onContextMenu={(e) => {
            if (!e.currentTarget.contains(e.target as Node) || window.getSelection()?.toString()) return;
            openMenu(e, [
              { label: '新建连接', icon: Link2, run: () => editConnection() },
              { label: '新建备份', icon: FolderUp, run: () => editBackup() },
              { label: '云盘文件', icon: FolderOpen, run: () => go('cloud') },
              { label: '任务记录', icon: History, run: () => go('history') },
            ]);
          }}
        >
          <div className="content">
            {page === 'overview' && (
              <Overview
                go={go}
                actions={actions}
                createBackup={editBackup}
                createConnection={editConnection}
              />
            )}
            {page === 'connections' && <Connections edit={editConnection} go={go} browse={browse} />}
            {page === 'cloud' && (
              <Suspense fallback={<p className="muted">正在加载云盘…</p>}>
                <CloudFiles
                  location={location}
                  navigate={navigate}
                  createConnection={editConnection}
                  taskActions={actions}
                />
              </Suspense>
            )}
            {page === 'backups' && <Backups edit={editBackup} go={go} browse={browse} />}
            {page === 'history' && <HistoryPage key={filter} actions={actions} initialFilter={filter} />}
            {page === 'settings' && (
              <Suspense fallback={<p className="muted">正在加载设置…</p>}>
                <SettingsPage />
              </Suspense>
            )}
          </div>
        </main>
      </div>
      {editing?.kind === 'connection' && (
        <ConnectionForm
          open
          value={editing.value}
          onClose={() => setEditing(undefined)}
          onSaved={() => {
            go('connections');
            message.success('连接配置已保存');
          }}
        />
      )}
      {editing?.kind === 'backup' && (
        <BackupForm
          open
          value={editing.value}
          onClose={() => setEditing(undefined)}
          onSaved={() => go('backups')}
        />
      )}
      {current && <TaskDetails task={current} actions={actions} onClose={() => setDetail(undefined)} />}
      <Modal open={notifications} title="通知中心" onCancel={() => notify(false)} footer={null}>
        {failures ? (
          <Button
            type="link"
            onClick={() => {
              notify(false);
              go('history', '部分失败');
            }}
          >
            有 {failures} 个文件备份失败，查看任务
          </Button>
        ) : (
          <p className="empty">暂无待处理通知</p>
        )}
      </Modal>
    </>
  );
}
