import { useState } from 'react';
import { Alert, App, Button, Space, Switch, Table } from 'antd';
import { Cloud, Plus } from 'lucide-react';
import { createTask, isActive } from './model';
import type { Backup, Connection, Page } from './model';
import { useDemo } from './store';
import { FolderName, PageHeading, Status } from './components';
import { RemoteBrowser } from './dialogs';

type Props<T> = { edit: (value?: T) => void; go: (page: Page) => void };
export function Connections({ edit, go }: Props<Connection>) {
  const { state, dispatch } = useDemo();
  const { modal, message } = App.useApp();
  const [browser, setBrowser] = useState<string>();
  const related = (c: Connection) => state.backups.filter((b) => b.connectionId === c.id);
  function remove(c: Connection) {
    const links = related(c);
    if (links.length) {
      modal.confirm({
        title: '无法删除连接',
        content: (
          <p>
            “{c.name}” 仍关联 {links.length} 个备份任务（{links.map((b) => b.name).join('、')}
            ）。请先修改目标连接或删除对应配置。
          </p>
        ),
        okText: '前往备份管理',
        onOk: () => go('backups'),
      });
      return;
    }
    modal.confirm({
      title: '删除连接“' + c.name + '”？',
      content: '远程文件仍会保留。',
      okText: '删除',
      okButtonProps: { danger: true },
      onOk: () => dispatch({ type: 'deleteConnection', id: c.id }),
    });
  }
  function test(c: Connection) {
    if (c.status === '连接失败') {
      message.error('模拟认证失败（401），请编辑连接后重试');
      return;
    }
    dispatch({ type: 'saveConnection', value: { ...c, status: '已连接' } });
    message.success('模拟连接成功，响应时间 38 ms');
  }
  return (
    <>
      <PageHeading
        title="WebDAV 连接"
        subtitle="管理远程存储服务和访问凭据"
        actions={
          <Button type="primary" icon={<Plus size={16} />} onClick={() => edit()}>
            新建连接
          </Button>
        }
      />
      <section className="panel">
        <Table<Connection>
          dataSource={state.connections}
          rowKey="id"
          pagination={false}
          scroll={{ x: 820 }}
          locale={{ emptyText: '尚未添加 WebDAV 连接' }}
          columns={[
            {
              title: '连接名称',
              render: (_, c) => (
                <span className="inline-icon">
                  <span className="cloud">
                    <Cloud size={18} />
                  </span>
                  {c.name}
                </span>
              ),
            },
            { title: '服务器地址', dataIndex: 'url', render: (v) => <span className="break">{v}</span> },
            { title: '连接状态', render: (_, c) => <Status value={c.status} /> },
            { title: '关联任务', render: (_, c) => related(c).length + ' 个' },
            {
              title: '操作',
              align: 'right',
              render: (_, c) => (
                <Space size={0}>
                  <Button type="link" onClick={() => test(c)}>
                    测试
                  </Button>
                  <Button type="link" onClick={() => setBrowser(c.id)}>
                    浏览
                  </Button>
                  <Button type="link" onClick={() => edit(c)}>
                    编辑
                  </Button>
                  <Button type="link" danger onClick={() => remove(c)}>
                    删除
                  </Button>
                </Space>
              ),
            },
          ]}
        />
        <div className="table-foot">共 {state.connections.length} 个连接</div>
      </section>
      {browser && <RemoteBrowser connectionId={browser} onClose={() => setBrowser(undefined)} />}
    </>
  );
}

export function Backups({ edit, go }: Props<Backup>) {
  const { state, dispatch } = useDemo();
  const { modal, message } = App.useApp();
  const active = (b: Backup) => state.tasks.find((t) => t.backupId === b.id && isActive(t));
  const target = (b: Backup) => state.connections.find((c) => c.id === b.connectionId);
  function remove(b: Backup) {
    if (active(b)) {
      message.warning('请先取消正在执行或已暂停的任务');
      return;
    }
    modal.confirm({
      title: '删除备份“' + b.name + '”？',
      content: '仅删除备份配置，保留本地文件、远程文件和历史记录。',
      okText: '删除',
      okButtonProps: { danger: true },
      onOk: () => dispatch({ type: 'deleteBackup', id: b.id }),
    });
  }
  function run(b: Backup) {
    const connection = target(b);
    if (!connection) {
      message.error('请先选择目标连接');
      return;
    }
    if (!active(b)) dispatch({ type: 'start', task: createTask(b, connection) });
    go('history');
  }
  return (
    <>
      <PageHeading
        title="备份管理"
        subtitle="配置本地文件夹与远程目录的单向备份"
        actions={
          <Button type="primary" icon={<Plus size={16} />} onClick={() => edit()}>
            新建备份
          </Button>
        }
      />
      <Alert
        className="notice"
        showIcon
        type="info"
        title="新增文件自动上传，修改文件覆盖更新。本地删除文件时，远程副本仍会保留。"
      />
      <section className="panel">
        <Table<Backup>
          rowKey="id"
          dataSource={state.backups}
          pagination={false}
          scroll={{ x: 820 }}
          locale={{ emptyText: '点击“新建备份”添加第一个文件夹' }}
          columns={[
            {
              title: '备份名称 / 本地目录',
              render: (_, b) => <FolderName name={b.name} color={b.color} path={b.local} />,
            },
            {
              title: '目标连接 / 远程目录',
              render: (_, b) => (
                <>
                  {target(b)?.name}
                  <div className="muted break">{b.remote}</div>
                </>
              ),
            },
            {
              title: '执行方式',
              render: (_, b) => (
                <Space size={5}>
                  <Status value={b.mode} />
                  {b.mode === '定时' && b.time}
                </Space>
              ),
            },
            {
              title: '启用',
              render: (_, b) => (
                <Switch
                  aria-label={'启用' + b.name}
                  checked={b.enabled}
                  onChange={(enabled) => {
                    dispatch({ type: 'saveBackup', value: { ...b, enabled } });
                    message.success(enabled ? '已启用备份计划' : '已停用备份计划');
                  }}
                />
              ),
            },
            {
              title: '操作',
              align: 'right',
              render: (_, b) => (
                <Space size={0}>
                  <Button type="link" disabled={!b.enabled && !active(b)} onClick={() => run(b)}>
                    {active(b) ? '查看任务' : '立即备份'}
                  </Button>
                  <Button type="link" onClick={() => edit(b)}>
                    编辑
                  </Button>
                  <Button type="link" danger onClick={() => remove(b)}>
                    删除
                  </Button>
                </Space>
              ),
            },
          ]}
        />
        <div className="table-foot">
          共 {state.backups.length} 个备份任务，已启用 {state.backups.filter((b) => b.enabled).length} 个
        </div>
      </section>
    </>
  );
}
