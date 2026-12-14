import { useEffect, useState } from 'react';
import {
  Alert,
  App,
  Breadcrumb,
  Button,
  Descriptions,
  Empty,
  Form,
  Input,
  Modal,
  Progress,
  Radio,
  Select,
  Space,
  Table,
} from 'antd';
import { ChevronRight, FileText, Folder, FolderPlus } from 'lucide-react';
import { desktop, isDesktop } from './desktop';
import { getDirectories, isHttpUrl, isRemotePath } from './demo-service';
import { useDemo } from './store';
import { duration, failedCount, formatTime, uid, speed } from './model';
import type { Backup, Connection, FileResult, Task } from './model';
import { Status, TaskButtons } from './components';
import type { TaskActions } from './components';

const required = { required: true, whitespace: true, message: '请填写此项' };
export function ConnectionForm({
  value,
  open,
  onClose,
  onSaved,
}: {
  value?: Connection;
  open: boolean;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { dispatch } = useDemo();
  const [form] = Form.useForm<Connection & { password: string }>();
  const [result, setResult] = useState<{ success: boolean; text: string }>();
  useEffect(() => {
    if (open) {
      form.resetFields();
      form.setFieldsValue(value ?? { name: '', url: '', username: '', password: '' });
      setResult(undefined);
    }
  }, [open, value, form]);
  const test = async () => {
    try {
      const v = await form.validateFields();
      const success = v.password !== 'error';
      setResult({
        success,
        text: success ? '模拟连接成功，响应时间 38 ms' : '模拟连接失败：401 Unauthorized，用户名或密码错误',
      });
    } catch {
      /* Form displays validation errors. */
    }
  };
  return (
    <Modal
      title={value ? '编辑 WebDAV 连接' : '新建 WebDAV 连接'}
      open={open}
      onCancel={onClose}
      destroyOnHidden
      footer={
        <div className="modal-footer">
          <Button onClick={test}>测试连接</Button>
          <span className="spacer" />
          <Button onClick={onClose}>取消</Button>
          <Button type="primary" onClick={() => form.submit()}>
            保存连接
          </Button>
        </div>
      }
    >
      <Form
        form={form}
        layout="vertical"
        onValuesChange={() => setResult(undefined)}
        onFinish={(v) => {
          dispatch({
            type: 'saveConnection',
            value: {
              id: value?.id ?? uid(),
              name: v.name.trim(),
              url: v.url.trim(),
              username: v.username.trim(),
              status: result?.success ? '已连接' : result ? '连接失败' : '未测试',
            },
          });
          onSaved();
          onClose();
        }}
      >
        <Form.Item label="连接名称" name="name" rules={[required]}>
          <Input placeholder="例如：家庭 NAS" />
        </Form.Item>
        <Form.Item
          label="服务器地址"
          name="url"
          rules={[
            required,
            {
              validator: (_, v) =>
                isHttpUrl(String(v ?? '').trim())
                  ? Promise.resolve()
                  : Promise.reject(new Error('请输入不含凭据的 http:// 或 https:// 地址')),
            },
          ]}
        >
          <Input placeholder="https://nas.example.com/dav/" />
        </Form.Item>
        <Form.Item label="用户名" name="username" rules={[required]}>
          <Input autoComplete="off" placeholder="输入用户名" />
        </Form.Item>
        <Form.Item label="密码" name="password" rules={value ? [] : [required]}>
          <Input.Password
            autoComplete="new-password"
            placeholder={value ? '留空保持演示配置' : '输入演示密码'}
          />
        </Form.Item>
        <p className="muted">交互演示，请勿填写真实密码。输入 error 可演示认证失败；密码不会保存。</p>
        {result ? (
          <Alert
            className="form-alert"
            showIcon
            type={result.success ? 'success' : 'error'}
            title={result.text}
          />
        ) : null}
      </Form>
    </Modal>
  );
}
export function RemoteBrowser({
  connectionId,
  onClose,
  onPick,
}: {
  connectionId: string;
  onClose: () => void;
  onPick?: (path: string) => void;
}) {
  const { state, dispatch } = useDemo();
  const { message } = App.useApp();
  const [path, setPath] = useState('/');
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState('');
  const dirs = getDirectories(state, connectionId);
  const connection = state.connections.find((c) => c.id === connectionId);
  const parts = path.split('/').filter(Boolean);
  const create = () => {
    const trimmed = name.trim();
    if (
      !trimmed ||
      /[\\/\u0000-\u001f]/.test(trimmed) ||
      ['.', '..', '__proto__', 'constructor', 'prototype'].includes(trimmed) ||
      (dirs[path] ?? []).includes(trimmed)
    ) {
      message.error('文件夹名称无效或已存在');
      return;
    }
    dispatch({ type: 'mkdir', connectionId, path, name: trimmed });
    setCreating(false);
    setName('');
    message.success('已创建模拟文件夹');
  };
  return (
    <Modal
      open
      title={`${onPick ? '选择目标文件夹' : '浏览远程目录'} · ${connection?.name ?? ''}`}
      onCancel={onClose}
      width={580}
      footer={
        <Space>
          <Button onClick={onClose}>{onPick ? '取消' : '关闭'}</Button>
          {onPick ? (
            <Button
              type="primary"
              onClick={() => {
                onPick(path);
                onClose();
              }}
            >
              选择此文件夹
            </Button>
          ) : null}
        </Space>
      }
    >
      <Alert title="这是模拟远程目录，不会访问 WebDAV 服务器。" type="info" showIcon />
      <div className="remote-toolbar">
        <Breadcrumb
          items={[
            {
              title: (
                <button className="breadcrumb-button" onClick={() => setPath('/')}>
                  根目录
                </button>
              ),
            },
            ...parts.map((part, i) => ({
              title: (
                <button
                  className="breadcrumb-button"
                  onClick={() => setPath(`/${parts.slice(0, i + 1).join('/')}/`)}
                >
                  {part}
                </button>
              ),
            })),
          ]}
        />
        <Button size="small" icon={<FolderPlus size={15} />} onClick={() => setCreating(true)}>
          新建文件夹
        </Button>
      </div>
      <div className="remote-path">{path}</div>
      <div className="remote-list">
        {(dirs[path] ?? []).length ? (
          (dirs[path] ?? []).map((dir) => (
            <button key={dir} className="remote-item" onClick={() => setPath(`${path}${dir}/`)}>
              <Folder color="#4797ff" fill="#4797ff" fillOpacity={0.75} size={23} />
              <span>{dir}</span>
              <ChevronRight size={16} className="muted" />
            </button>
          ))
        ) : (
          <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="此文件夹为空" />
        )}
      </div>
      {creating ? (
        <Space.Compact block className="form-alert">
          <Input
            aria-label="新文件夹名称"
            autoFocus
            value={name}
            onChange={(e) => setName(e.target.value)}
            onPressEnter={create}
            placeholder="文件夹名称"
          />
          <Button type="primary" onClick={create}>
            创建
          </Button>
          <Button onClick={() => setCreating(false)}>取消</Button>
        </Space.Compact>
      ) : null}
    </Modal>
  );
}
export function BackupForm({
  value,
  open,
  onClose,
  onSaved,
}: {
  value?: Backup;
  open: boolean;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { state, dispatch } = useDemo();
  const { message } = App.useApp();
  const [form] = Form.useForm<Backup>();
  const [browsing, setBrowsing] = useState<string>();
  const [choosing, setChoosing] = useState(false);
  const mode = Form.useWatch('mode', form);
  useEffect(() => {
    if (open) {
      form.resetFields();
      form.setFieldsValue(
        value ?? {
          name: '',
          local: '',
          connectionId: state.connections[0]?.id,
          remote: '/',
          mode: '实时',
          time: '09:00',
          exclude: '*.tmp\nnode_modules/\n.git/',
        },
      );
    }
  }, [open, value, form]);
  const choose = async () => {
    setChoosing(true);
    try {
      const path = await desktop.chooseDirectory();
      if (path) form.setFieldValue('local', path);
    } catch (error) {
      message.error(`无法选择文件夹：${String(error)}`);
    } finally {
      setChoosing(false);
    }
  };
  return (
    <>
      <Modal
        open={open}
        title={value ? '编辑备份' : '新建备份'}
        onCancel={onClose}
        onOk={() => form.submit()}
        okText={value ? '保存修改' : '创建备份'}
        destroyOnHidden
        width={540}
      >
        <Form
          form={form}
          layout="vertical"
          onFinish={(v) => {
            dispatch({
              type: 'saveBackup',
              value: {
                ...v,
                name: v.name.trim(),
                local: v.local.trim(),
                remote: v.remote.trim(),
                id: value?.id ?? uid(),
                enabled: value?.enabled ?? true,
                color: value?.color ?? '#448eff',
                time: v.time || '09:00',
                exclude: v.exclude ?? '',
              },
            });
            onSaved();
            onClose();
            message.success('备份配置已保存');
          }}
        >
          <Form.Item label="备份名称" name="name" rules={[required]}>
            <Input placeholder="例如：工作文档" />
          </Form.Item>
          <Form.Item
            label="本地文件夹"
            required
            extra={isDesktop ? undefined : '浏览器预览：请手动输入完整本地路径。'}
          >
            <Space.Compact block>
              <Form.Item name="local" noStyle rules={[required]}>
                <Input placeholder="D:\Work\Documents" />
              </Form.Item>
              {isDesktop ? (
                <Button icon={<Folder size={16} />} loading={choosing} onClick={choose}>
                  选择
                </Button>
              ) : null}
            </Space.Compact>
          </Form.Item>
          <Form.Item
            label="WebDAV 连接"
            name="connectionId"
            rules={[{ required: true, message: '请选择连接' }]}
          >
            <Select
              options={state.connections.map((c) => ({ label: c.name, value: c.id }))}
              onChange={() => form.setFieldValue('remote', '/')}
            />
          </Form.Item>
          <Form.Item label="远程目录" required>
            <Space.Compact block>
              <Form.Item
                name="remote"
                noStyle
                rules={[
                  required,
                  {
                    validator: (_, v) =>
                      isRemotePath(String(v ?? '').trim())
                        ? Promise.resolve()
                        : Promise.reject(new Error('远程目录应以 / 开头，不能包含反斜杠或相对路径段')),
                  },
                ]}
              >
                <Input placeholder="/Backup/" />
              </Form.Item>
              <Button
                icon={<Folder size={16} />}
                onClick={() => {
                  const id = form.getFieldValue('connectionId');
                  if (id) setBrowsing(id);
                  else message.warning('请先选择连接');
                }}
              >
                浏览
              </Button>
            </Space.Compact>
          </Form.Item>
          <Form.Item label="执行方式" name="mode">
            <Radio.Group optionType="button" options={['实时', '定时', '手动']} />
          </Form.Item>
          {mode === '定时' ? (
            <Form.Item
              label="每日执行时间"
              name="time"
              rules={[required, { pattern: /^([01]\d|2[0-3]):[0-5]\d$/, message: '请选择有效时间' }]}
            >
              <Input type="time" />
            </Form.Item>
          ) : null}
          <Form.Item
            label="排除规则"
            name="exclude"
            extra="每行一条，例如 *.tmp、node_modules/；演示版仅保存规则。"
          >
            <Input.TextArea rows={3} />
          </Form.Item>
          <Alert
            type="info"
            showIcon
            title="单向备份"
            description="新增时上传，修改时覆盖，本地删除后保留远程文件。演示版仅模拟执行，不扫描或上传文件。"
          />
        </Form>
      </Modal>
      {browsing ? (
        <RemoteBrowser
          connectionId={browsing}
          onClose={() => setBrowsing(undefined)}
          onPick={(path) => form.setFieldValue('remote', path)}
        />
      ) : null}
    </>
  );
}
export function TaskDetails({
  task,
  actions,
  onClose,
}: {
  task: Task;
  actions: TaskActions;
  onClose: () => void;
}) {
  const successful = task.files.filter((f) => f.status === '成功').length;
  const skipped = task.files.filter((f) => f.status === '跳过').length;
  return (
    <Modal
      open
      width={800}
      title={`任务详情 · ${task.name}`}
      onCancel={onClose}
      footer={
        <Space>
          <TaskButtons task={task} actions={actions} hideDetails />
          <Button onClick={onClose}>关闭</Button>
        </Space>
      }
    >
      <Descriptions
        size="small"
        column={2}
        items={[
          { key: 'status', label: '状态', children: <Status value={task.status} /> },
          { key: 'time', label: '开始时间', children: formatTime(task.startedAt) },
          { key: 'local', label: '本地目录', children: task.local, span: 2 },
          { key: 'remote', label: '目标目录', children: `${task.connectionName} · ${task.remote}`, span: 2 },
          { key: 'elapsed', label: '耗时', children: duration(task.elapsed) },
          { key: 'speed', label: '模拟速度', children: speed(task).toFixed(2) + ' MB/s' },
          {
            key: 'file',
            label: '当前文件',
            children: task.files.find((f) => f.status === '等待')?.path ?? '—',
            span: 2,
          },
        ]}
      />
      <Progress
        percent={Math.floor(task.progress)}
        status={task.status === '部分失败' ? 'exception' : undefined}
      />
      <div className="file-summary">
        <span className="success-text">成功 {successful}</span>
        <span className="danger-text">失败 {failedCount(task)}</span>
        <span className="muted">跳过 {skipped}</span>
        <span className="muted">总计 {task.total}</span>
      </div>
      <Table<FileResult>
        size="small"
        rowKey="path"
        dataSource={task.files}
        pagination={false}
        scroll={{ x: 500 }}
        columns={[
          {
            title: '文件名称',
            dataIndex: 'path',
            render: (v) => (
              <span className="inline-icon">
                <FileText size={15} />
                {v}
              </span>
            ),
          },
          { title: '大小', dataIndex: 'size' },
          { title: '结果', dataIndex: 'status', render: (v) => <Status value={v} /> },
          {
            title: '错误原因',
            dataIndex: 'error',
            render: (v) => <span className={v ? 'danger-text' : 'muted'}>{v ?? '—'}</span>,
          },
        ]}
      />
    </Modal>
  );
}
