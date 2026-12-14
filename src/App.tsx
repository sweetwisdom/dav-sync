import { lazy, Suspense, useState } from 'react';
import { App as AntApp, Button, Modal } from 'antd';
import { Bell, Cloud, FolderUp, History, LayoutDashboard, Minus, Settings, Square, X } from 'lucide-react';
import { desktop, isDesktop } from './desktop';
import { useDemo } from './store';
import { failedCount, isActive } from './model';
import type { Backup, Connection, Page, Task } from './model';
import { BackupForm, ConnectionForm, TaskDetails } from './dialogs';
import type { TaskActions } from './components';
import { Overview, HistoryPage } from './Activity';
import { Backups, Connections } from './Management';

import logo from './logo.svg';

const SettingsPage = lazy(() => import('./Settings'));
const navigation = [
  ['overview', '概览', LayoutDashboard],
  ['connections', 'WebDAV 连接', Cloud],
  ['backups', '备份管理', FolderUp],
  ['history', '任务记录', History],
  ['settings', '设置', Settings],
] as const;

export default function App() {
  const { state, dispatch } = useDemo();
  const { message, modal } = AntApp.useApp();
  const [page, setPage] = useState<Page>('overview');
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
        content: '备份需要一个 WebDAV 目标连接。',
        okText: '新建连接',
        onOk: () => editConnection(),
      });
    } else setEditing({ kind: 'backup', value });
  }
  const actions: TaskActions = {
    details: (t) => setDetail(t.id),
    toggle(t) {
      if (t.status === '已暂停' && !state.backups.find((b) => b.id === t.backupId)?.enabled) {
        message.warning('请先在备份管理中启用此备份');
        return;
      }
      dispatch({ type: 'toggle', id: t.id });
      message.success(t.status === '已暂停' ? '任务已恢复' : '任务已暂停');
    },
    cancel(t) {
      modal.confirm({
        title: '取消本次备份？',
        content: '已经上传的文件会保留，备份配置不会被删除。',
        okText: '取消任务',
        cancelText: '继续备份',
        onOk: () => {
          dispatch({ type: 'cancel', id: t.id });
          setDetail(undefined);
        },
      });
    },
    retry(t?: Task) {
      const failed = (t ? [t] : state.tasks).filter((task) => failedCount(task) > 0);
      if (!failed.length) {
        message.info('当前没有失败文件');
        return;
      }
      if (failed.some((task) => !state.backups.some((b) => b.id === task.backupId && b.enabled))) {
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
          '只重试 ' +
          failed.reduce((n, item) => n + failedCount(item), 0) +
          ' 个失败文件，已成功的文件不会重复上传。',
        okText: '立即重试',
        onOk: () => {
          dispatch({ type: 'retry', id: t?.id });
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
            <span>演示服务正常</span>
          </div>
          <div className="version">v0.1.0 · 演示版</div>
        </aside>
        <main key={page}>
          <div className="content">
            {page === 'overview' && (
              <Overview
                go={go}
                actions={actions}
                createBackup={editBackup}
                createConnection={editConnection}
              />
            )}
            {page === 'connections' && <Connections edit={editConnection} go={go} />}
            {page === 'backups' && <Backups edit={editBackup} go={go} />}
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
