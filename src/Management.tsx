import { Alert, App, Button, Space, Switch, Table } from 'antd';
import { Cloud, Plus, FolderOpen, Pencil, Copy, Trash2, Play, Plug, Power } from 'lucide-react';
import { copyText, useMenu } from './ContextMenu';
import { isActive } from './model';
import type { Backup, Connection, Page } from './model';
import { Service } from './mygo';
import { useBackup } from './store';
import { FolderName, PageHeading, Status } from './components';

type Props<T> = {
  edit: (value?: T) => void;
  go: (page: Page) => void;
  browse: (id: string, dir?: string) => void;
};
export function Connections({ edit, go, browse }: Props<Connection>) {
  const openMenu = useMenu();
  const { state, runAction } = useBackup();
  const { modal, message } = App.useApp();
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
      onOk: () => runAction(() => Service.remove('connection', c.id)),
    });
  }
  function test(c: Connection) {
    void runAction(async () => {
      const ms = await Service.check(c, '', true);
      message.success('连接成功，响应时间 ' + ms + ' ms');
    });
  }
  return (
    <>
      <PageHeading
        title="存储连接"
        subtitle="管理 WebDAV 和 AList 连接及访问凭据"
        actions={
          <Button type="primary" icon={<Plus size={16} />} onClick={() => edit()}>
            新建连接
          </Button>
        }
      />
      <section className="panel">
        <Table<Connection>
          dataSource={state.connections}
          onRow={(c) => ({
            onContextMenu: (e) =>
              openMenu(e, [
                { label: '浏览云盘', icon: FolderOpen, run: () => browse(c.id) },
                { label: '测试连接', icon: Plug, run: () => test(c) },
                { label: '复制地址', icon: Copy, run: () => copyText(c.url) },
                { label: '编辑连接', icon: Pencil, run: () => edit(c) },
                { label: '删除连接', icon: Trash2, danger: true, run: () => remove(c) },
              ]),
          })}
          rowKey="id"
          pagination={false}
          scroll={{ x: 820 }}
          locale={{ emptyText: '尚未添加存储连接' }}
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
            { title: '类型', dataIndex: 'protocol', render: (v) => (v === 'alist' ? 'AList' : 'WebDAV') },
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
                  <Button type="link" onClick={() => browse(c.id)}>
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
    </>
  );
}

export function Backups({ edit, go, browse }: Props<Backup>) {
  const openMenu = useMenu();
  const { state, runAction } = useBackup();
  const { modal, message } = App.useApp();
  const active = (b: Backup) => state.tasks.find((t) => t.backupId === b.id && isActive(t));
  const target = (b: Backup) => state.connections.find((c) => c.id === b.connectionId);
  async function toggle(b: Backup) {
    const enabled = !b.enabled;
    if (await runAction(() => Service.saveBackup({ ...b, enabled })))
      message.success(enabled ? '已启用备份计划' : '已停用备份计划');
  }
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
      onOk: () => runAction(() => Service.remove('backup', b.id)),
    });
  }
  async function run(b: Backup) {
    const connection = target(b);
    if (!connection) {
      message.error('请先选择目标连接');
      return;
    }
    if (!active(b) && !(await runAction(() => Service.start(b.id)))) return;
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
        title="执行备份时上传新增和修改的文件，覆盖远程同名文件。本地删除文件时，远程副本仍会保留。"
      />
      <section className="panel">
        <Table<Backup>
          rowKey="id"
          dataSource={state.backups}
          onRow={(b) => ({
            onContextMenu: (e) =>
              openMenu(e, [
                {
                  label: active(b) ? '查看任务' : '立即备份',
                  icon: Play,
                  run: () => run(b),
                  disabled: !b.enabled && !active(b),
                },
                { label: '浏览目标目录', icon: FolderOpen, run: () => browse(b.connectionId, b.remote) },
                { label: '复制本地路径', icon: Copy, run: () => copyText(b.local) },
                {
                  label: b.enabled ? '停用计划' : '启用计划',
                  icon: Power,
                  run: () => toggle(b),
                  disabled: !!active(b),
                },
                { label: '编辑备份', icon: Pencil, run: () => edit(b) },
                { label: '删除配置', icon: Trash2, danger: true, run: () => remove(b) },
              ]),
          })}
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
                  disabled={!!active(b)}
                  onChange={() => toggle(b)}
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
