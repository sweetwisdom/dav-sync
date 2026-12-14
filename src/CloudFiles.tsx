import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  Alert,
  App,
  Button,
  Dropdown,
  Empty,
  Input,
  Modal,
  Progress,
  Select,
  Space,
  Table,
  Tooltip,
} from 'antd';
import {
  ArrowUp,
  ChevronRight,
  Copy,
  Download,
  Ellipsis,
  File,
  FileArchive,
  FileImage,
  FileText,
  Folder,
  FolderOpen,
  FolderPlus,
  Home,
  Pencil,
  RefreshCw,
  Search,
  Trash2,
  Upload,
} from 'lucide-react';
import { Service } from './mygo';
import type { CloudEntry } from './mygo';
import { PageHeading, Status } from './components';
import type { TaskActions } from './components';
import { copyText, useMenu } from './ContextMenu';
import type { Action } from './ContextMenu';
import { useBackup, whileVisible } from './store';
import { formatTime, isActive } from './model';
import { isRemotePath } from './config';

type Location = { id: string; dir: string };
type Props = {
  location: Location;
  navigate: (location: Location) => void;
  createConnection: () => void;
  taskActions: TaskActions;
};

function PathBar({ dir, go }: { dir: string; go: (path: string) => void }) {
  const { message } = App.useApp();
  const menu = useMenu();
  const [editing, setEditing] = useState(false);
  const [collapsed, setCollapsed] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const trail = useRef<HTMLDivElement>(null);
  const pending = useRef<number | undefined>(undefined);
  const parts = dir.split('/').filter(Boolean);
  const crumbs = ['根目录', ...parts].map((label, i) => ({
    label,
    key: i ? '/' + parts.slice(0, i).join('/') + '/' : '/',
  }));
  function edit() {
    window.clearTimeout(pending.current);
    setEditing(true);
    input.current?.select();
  }
  useEffect(() => {
    function shortcut(e: KeyboardEvent) {
      if (e.target instanceof Element && e.target.closest('[role="dialog"]')) return;
      if ((e.ctrlKey && e.code === 'KeyL') || (e.altKey && e.code === 'KeyD')) {
        e.preventDefault();
        edit();
      }
    }
    document.addEventListener('keydown', shortcut);
    return () => {
      document.removeEventListener('keydown', shortcut);
      window.clearTimeout(pending.current);
    };
  }, []);
  useLayoutEffect(() => {
    if (editing) {
      input.current?.focus();
      input.current?.select();
      return;
    }
    const el = trail.current;
    if (!el) return;
    const fit = () => {
      const segments = Array.from(el.querySelectorAll<HTMLElement>('.path-segment'));
      const widths = segments.map((item) => item.getBoundingClientRect().width);
      let total = widths.reduce((sum, width) => sum + width, 0);
      let hidden = 0;
      if (total > el.clientWidth) {
        total += 30; // Reserve the overflow menu.
        while (hidden < widths.length - 1 && total > el.clientWidth) total -= widths[hidden++]!;
      }
      setCollapsed(hidden);
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(el);
    return () => observer.disconnect();
  }, [editing, dir]);
  function submit(value: string) {
    const path = value
      .trim()
      .replace(/\\/g, '/')
      .replace(/\/{2,}/g, '/');
    if (!isRemotePath(path)) {
      message.warning('请输入以 / 开头的云盘路径，不能包含 . 或 .. 路径段');
      return;
    }
    setEditing(false);
    go(path.endsWith('/') ? path : path + '/');
  }
  return (
    <div className="cloud-path" role="group" aria-label="云盘地址栏">
      {editing ? (
        <input
          ref={input}
          aria-label="编辑云盘路径"
          defaultValue={dir}
          spellCheck={false}
          onBlur={() => setEditing(false)}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return;
            if (e.key === 'Escape') setEditing(false);
            if (e.key === 'Enter') submit(e.currentTarget.value);
          }}
        />
      ) : (
        <div
          className="cloud-trail"
          ref={trail}
          title="双击编辑路径（Ctrl+L）"
          onDoubleClick={edit}
          onContextMenu={(e) =>
            menu(e, [
              { label: '编辑路径', icon: Pencil, run: edit },
              { label: '复制当前路径', icon: Copy, run: () => copyText(dir) },
            ])
          }
        >
          {collapsed > 0 && (
            <Dropdown
              trigger={['click']}
              menu={{ items: crumbs.slice(0, collapsed), onClick: ({ key }) => go(key) }}
            >
              <button aria-label="更多上级目录" onDoubleClick={(e) => e.stopPropagation()}>
                <Ellipsis size={18} />
              </button>
            </Dropdown>
          )}
          {crumbs.map(({ label: name, key: path }, i) => {
            const current = i === parts.length;
            return (
              <div key={path} className="path-segment" aria-hidden={i < collapsed}>
                {i > 0 && <ChevronRight size={14} aria-hidden="true" />}
                <button
                  aria-current={current ? 'location' : undefined}
                  title={path}
                  onClick={(e) => {
                    window.clearTimeout(pending.current);
                    if (!e.detail) return current ? edit() : go(path);
                    // Give a double-click on an ancestor a chance to edit the original path.
                    if (!current && e.detail === 1) pending.current = window.setTimeout(() => go(path), 300);
                  }}
                >
                  {!i && <Home size={15} />}
                  <span>{name}</span>
                </button>
              </div>
            );
          })}
        </div>
      )}
      <button
        className="path-copy"
        aria-label="复制当前路径"
        title="复制当前路径"
        onMouseDown={(e) => e.preventDefault()}
        onClick={async () => {
          try {
            await copyText(input.current?.value ?? dir);
            message.success('路径已复制');
          } catch {
            message.error('复制失败，请双击路径后按 Ctrl+C');
          }
        }}
      >
        <Copy size={15} />
      </button>
    </div>
  );
}
function sizeLabel(size: number) {
  if (size < 1024) return size + ' B';
  const n = Math.min(4, Math.floor(Math.log(size) / Math.log(1024)));
  return (size / 1024 ** n).toFixed(1) + ' ' + ['B', 'KB', 'MB', 'GB', 'TB'][n];
}
function ItemIcon({ entry }: { entry: CloudEntry }) {
  if (entry.directory) return <Folder size={20} color="#de9d18" fill="#ffcb58" />;
  if (/\.(png|jpe?g|webp|gif|bmp|svg)$/i.test(entry.name)) return <FileImage size={19} color="#0e9a77" />;
  if (/\.(zip|7z|rar|tar|gz)$/i.test(entry.name)) return <FileArchive size={19} color="#8964d6" />;
  return /\.(txt|docx?|pdf|xlsx?|md|json)$/i.test(entry.name) ? (
    <FileText size={19} color="#377dea" />
  ) : (
    <File size={19} color="#8291a6" />
  );
}

export default function CloudFiles({ location, navigate, createConnection, taskActions }: Props) {
  const {
    state: { connections, tasks },
    runAction,
  } = useBackup();
  const { message } = App.useApp();
  const openMenu = useMenu();
  const connection = connections.find((c) => c.id === location.id) ?? connections[0];
  const id = connection?.id ?? '';
  const dir = location.id === id ? location.dir : '/';
  const [query, setQuery] = useState('');
  const [revision, setRevision] = useState(0);
  const [rows, setRows] = useState<CloudEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [deleting, setDeleting] = useState<CloudEntry>();
  const [creating, setCreating] = useState(false);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [downloading, setDownloading] = useState('');
  const [choosing, setChoosing] = useState(false);
  const [batch, setBatch] = useState('');
  const uploadTask = tasks.find((t) => t.id === batch && t.uploadConnectionId === id && t.remote === dir);
  const finishedUploads = tasks
    .filter((t) => t.uploadConnectionId === id && t.remote === dir && !isActive(t))
    .map((t) => t.id + ':' + t.startedAt)
    .join(',');
  const parts = dir.split('/').filter(Boolean);
  const child = (name: string) => dir + name;
  const refresh = () => setRevision((n) => n + 1);
  const go = (dir: string, target = id) => {
    setQuery('');
    setRows([]);
    setLoading(true);
    navigate({ id: target, dir });
    refresh();
  };
  const up = () => go(parts.length > 1 ? '/' + parts.slice(0, -1).join('/') + '/' : '/');
  useEffect(() => {
    if (!id) return;
    return whileVisible((signal) => {
      setLoading(true);
      setError('');
      Service.listCloud.with({ signal })(id, dir)
        .then((data) => {
          if (signal.aborted) return;
          setRows(
            data.sort(
              (a, b) =>
                Number(b.directory) - Number(a.directory) ||
                a.name.localeCompare(b.name, 'zh-CN', { numeric: true }),
            ),
          );
        })
        .catch((e) => {
          if (!signal.aborted) {
            setRows([]);
            setError(String(e));
          }
        })
        .finally(() => {
          if (!signal.aborted) setLoading(false);
        });
    });
  }, [id, dir, revision, finishedUploads]);
  if (!connection)
    return (
      <>
        <PageHeading title="云盘文件" subtitle="浏览和管理远程文件" />
        <section className="panel cloud-empty">
          <Empty description="添加存储连接后即可浏览云盘">
            <Button type="primary" onClick={createConnection}>
              新建连接
            </Button>
          </Empty>
        </section>
      </>
    );
  const filtered = rows.filter((item) => item.name.toLowerCase().includes(query.trim().toLowerCase()));
  const folders = filtered.filter((item) => item.directory).length;
  async function upload(target = dir) {
    if (choosing) return;
    setChoosing(true);
    try {
      await runAction(async () => {
        const taskId = await Service.uploadFiles(id, target);
        if (!taskId) return;
        setBatch(taskId);
        setQuery('');
        if (target !== dir) go(target);
      });
    } finally {
      setChoosing(false);
    }
  }
  const uploadAction: Action = {
    label: '上传文件',
    icon: Upload,
    run: () => upload(),
    disabled: choosing || loading || !!error,
  };
  const create = () => {
    setInput('');
    setCreating(true);
  };
  const remove = (entry: CloudEntry) => {
    setInput('');
    setDeleting(entry);
  };
  const close = () => {
    setInput('');
    setDeleting(undefined);
    setCreating(false);
  };
  async function confirm() {
    if (busy) return;
    if (
      creating &&
      (!input.trim() || /[\\/\u0000-\u001f]/.test(input) || ['.', '..'].includes(input.trim()))
    ) {
      message.error('请输入有效的文件夹名称');
      return;
    }
    if (deleting?.directory && input !== deleting.name) return;
    setBusy(true);
    try {
      if (deleting) {
        await Service.deleteRemote(id, child(deleting.name), deleting.directory, input);
        message.success('已删除远程' + (deleting.directory ? '文件夹' : '文件'));
      } else if (creating) {
        await Service.mkdir(id, child(input.trim()));
        setQuery('');
        message.success('已创建文件夹');
      }
      close();
      refresh();
    } catch (e) {
      message.error(String(e));
    } finally {
      setBusy(false);
    }
  }
  async function download(entry: CloudEntry) {
    if (downloading) return;
    setDownloading(id + child(entry.name));
    const done = message.loading('正在下载 ' + entry.name, 0);
    try {
      const dest = await Service.downloadRemote(id, child(entry.name));
      if (dest) message.success('已保存到 ' + dest);
    } catch (e) {
      message.error(String(e));
    } finally {
      done();
      setDownloading('');
    }
  }
  const actions = (item: CloudEntry): Action[] => [
    item.directory
      ? { label: '打开文件夹', icon: FolderOpen, run: () => go(child(item.name) + '/') }
      : { label: '下载另存为', icon: Download, run: () => download(item), disabled: !!downloading },
    item.directory
      ? {
          label: '上传到此文件夹',
          icon: Upload,
          run: () => upload(child(item.name) + '/'),
          disabled: choosing,
        }
      : uploadAction,
    { label: '复制名称', icon: Copy, run: () => copyText(item.name) },
    { label: '复制路径', icon: Copy, run: () => copyText(child(item.name)) },
    {
      label: item.directory ? '删除文件夹' : '删除文件',
      icon: Trash2,
      danger: true,
      run: () => remove(item),
    },
  ];
  const blank: Action[] = [
    uploadAction,
    { label: '刷新', icon: RefreshCw, run: refresh },
    { label: '返回上一级', icon: ArrowUp, run: up, disabled: !parts.length },
    { label: '新建文件夹', icon: FolderPlus, run: create, disabled: loading || !!error },
    { label: '复制当前路径', icon: Copy, run: () => copyText(dir) },
  ];
  return (
    <div className="cloud-view" onContextMenu={(e) => openMenu(e, blank)}>
      <PageHeading
        title="云盘文件"
        subtitle="浏览和管理远程文件"
        actions={
          <>
            <Select
              aria-label="选择存储连接"
              className="cloud-select"
              value={id}
              onChange={(value) => go('/', value)}
              options={connections.map((c) => ({
                label: c.name + ' · ' + (c.protocol === 'alist' ? 'AList' : 'WebDAV'),
                value: c.id,
              }))}
            />
            <Button
              type="primary"
              disabled={loading || !!error}
              loading={choosing}
              icon={<Upload size={16} />}
              onClick={() => upload()}
            >
              上传文件
            </Button>
            <Button disabled={loading || !!error} icon={<FolderPlus size={16} />} onClick={create}>
              新建文件夹
            </Button>
          </>
        }
      />
      {uploadTask && (
        <Alert
          className="notice"
          type={isActive(uploadTask) ? 'info' : uploadTask.status === '已完成' ? 'success' : 'warning'}
          closable={{ onClose: () => setBatch('') }}
          title={
            <Space wrap>
              <span className="break">{uploadTask.name}</span>
              <Status value={uploadTask.status} />
              <span>
                {uploadTask.done} / {uploadTask.total}
              </span>
              {uploadTask.skipped > 0 && <span>跳过 {uploadTask.skipped}</span>}
              {uploadTask.failed > 0 && <span className="danger-text">失败 {uploadTask.failed}</span>}
            </Space>
          }
          description={
            isActive(uploadTask) ? (
              <Progress size="small" percent={Math.floor(uploadTask.progress)} />
            ) : undefined
          }
          action={
            <Button type="link" onClick={() => taskActions.details(uploadTask)}>
              任务详情
            </Button>
          }
        />
      )}
      <section className="panel">
        <div className="cloud-tools">
          <Tooltip title="上一级">
            <Button aria-label="上一级" icon={<ArrowUp size={17} />} disabled={!parts.length} onClick={up} />
          </Tooltip>
          <Tooltip title="刷新">
            <Button
              aria-label="刷新目录"
              loading={loading}
              icon={<RefreshCw size={16} />}
              onClick={refresh}
            />
          </Tooltip>
          <PathBar key={id + dir} dir={dir} go={go} />
          <Input
            aria-label="搜索当前目录"
            className="cloud-search"
            prefix={<Search size={15} color="#8794a7" />}
            placeholder="搜索当前目录"
            allowClear
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
        {error ? (
          <Alert type="error" showIcon title={error} action={<Button onClick={refresh}>重试</Button>} />
        ) : (
          <Table<CloudEntry>
            key={id + dir}
            rowKey="name"
            dataSource={filtered}
            loading={loading}
            scroll={{ x: 710 }}
            pagination={{ pageSize: 30, hideOnSinglePage: true, showSizeChanger: false }}
            locale={{ emptyText: loading ? '正在读取目录…' : query ? '没有匹配的文件' : '此文件夹为空' }}
            onRow={(item) => ({
              onContextMenu: (e) => openMenu(e, actions(item)),
              onDoubleClick: () => {
                if (item.directory) go(child(item.name) + '/');
              },
            })}
            columns={[
              {
                title: '名称',
                sorter: (a, b) => a.name.localeCompare(b.name, 'zh-CN', { numeric: true }),
                render: (_, item) => (
                  <button
                    className="cloud-name"
                    title={item.name}
                    onDoubleClick={(e) => e.stopPropagation()}
                    onClick={() => (item.directory ? go(child(item.name) + '/') : download(item))}
                  >
                    <ItemIcon entry={item} />
                    <span>{item.name}</span>
                  </button>
                ),
              },
              {
                title: '大小',
                width: 115,
                sorter: (a, b) => a.size - b.size,
                render: (_, item) => (item.directory ? '—' : sizeLabel(item.size)),
              },
              {
                title: '修改时间',
                width: 194,
                sorter: (a, b) => a.modified - b.modified,
                render: (_, item) => (item.modified ? formatTime(item.modified) : '—'),
              },
              {
                title: '操作',
                width: 144,
                align: 'right',
                render: (_, item) => (
                  <Space size={2}>
                    {item.directory ? (
                      <Button type="link" onClick={() => go(child(item.name) + '/')}>
                        打开
                      </Button>
                    ) : (
                      <Button
                        type="link"
                        loading={downloading === id + child(item.name)}
                        disabled={!!downloading}
                        onClick={() => download(item)}
                      >
                        下载
                      </Button>
                    )}
                    <Button
                      type="link"
                      danger
                      onDoubleClick={(e) => e.stopPropagation()}
                      onClick={() => remove(item)}
                    >
                      删除
                    </Button>
                  </Space>
                ),
              },
            ]}
          />
        )}
        <div className="table-foot">
          {folders} 个文件夹，{filtered.length - folders} 个文件
        </div>
      </section>
      <Modal
        open={creating || !!deleting}
        title={deleting ? (deleting.directory ? '递归删除远程文件夹？' : '删除远程文件？') : '新建文件夹'}
        onCancel={close}
        onOk={confirm}
        okText={deleting ? '确认删除' : '创建'}
        cancelText="取消"
        confirmLoading={busy}
        cancelButtonProps={{ disabled: busy }}
        closable={!busy}
        mask={{ closable: !busy }}
        keyboard={!busy}
        okButtonProps={{
          danger: !!deleting,
          disabled: deleting?.directory ? input !== deleting.name : creating && !input.trim(),
        }}
      >
        <p className="break">
          {connection.name} · {deleting ? child(deleting.name) : dir}
        </p>
        {deleting && (
          <Alert
            type="warning"
            className="form-alert"
            showIcon
            title={
              deleting.directory
                ? '此文件夹及其全部内容将从云盘删除，可能无法恢复。'
                : '此文件将从云盘删除，可能无法恢复。'
            }
            description="本地文件不受影响，后续备份可能再次上传。"
          />
        )}
        {(creating || deleting?.directory) && (
          <div className="form-alert">
            {deleting && <p className="break">请输入文件夹名称「{deleting.name}」以确认</p>}
            <Input
              autoFocus
              aria-label={deleting ? '确认文件夹名称' : '文件夹名称'}
              value={input}
              disabled={busy}
              onChange={(e) => setInput(e.target.value)}
              placeholder="文件夹名称"
              onPressEnter={() => {
                if (creating) void confirm();
              }}
            />
          </div>
        )}
      </Modal>
    </div>
  );
}
