import { useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { App, Button, Modal, Select, Space, Switch } from 'antd';
import { Bell, Download, FileText, Gauge, History, Monitor, Upload } from 'lucide-react';
import { downloadText, PageHeading, Panel } from './components';
import { Service } from './mygo';
import { useBackup } from './store';
import { exportConfig, parseConfig } from './config';
import { options } from './model';
import type { Preferences } from './model';

function Row({ label, desc, children }: { label: string; desc: string; children: ReactNode }) {
  return (
    <div className="setting between">
      <div>
        {label}
        <p className="muted">{desc}</p>
      </div>
      {children}
    </div>
  );
}

export default function SettingsPage() {
  const { state, runAction } = useBackup();
  const { message, modal } = App.useApp();
  const [logs, showLogs] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  async function update(value: Partial<Preferences>) {
    if (!(await runAction(() => Service.settings({ ...state.preferences, ...value })))) return;
    message.success('设置已保存');
  }
  function toggle(key: 'startup' | 'tray' | 'success' | 'failure', label: string, desc: string) {
    return (
      <Row label={label} desc={desc}>
        <Switch
          aria-label={label}
          disabled={key !== 'tray'}
          checked={state.preferences[key]}
          onChange={(checked) => update({ [key]: checked })}
        />
      </Row>
    );
  }
  function select(key: keyof typeof options, label: string, desc: string) {
    return (
      <Row label={label} desc={desc}>
        <Select
          aria-label={label}
          value={state.preferences[key]}
          options={options[key].map((value) => ({ value, label: String(value) }))}
          onChange={(value) => update({ [key]: value })}
        />
      </Row>
    );
  }
  async function load(file: File) {
    try {
      const config = parseConfig(await file.text());
      modal.confirm({
        title: '导入配置？',
        content:
          '将用 ' +
          config.connections.length +
          ' 个连接和 ' +
          config.backups.length +
          ' 个备份替换当前配置及凭据，保留任务历史。导入后请重新填写账号密码、核对目录并启用备份。',
        okText: '确认导入',
        onOk: async () => {
          if (!(await runAction(() => Service.importConfig(config)))) return;
          message.success('配置已导入，请补全凭据后启用备份');
        },
      });
    } catch {
      message.error('导入失败，请检查 JSON 格式、配置版本和连接关联。现有数据已保留。');
    }
  }
  const saveLogs = () => downloadText('CloudVault.log', state.logs.join('\n'));
  return (
    <>
      <PageHeading title="设置" subtitle={state.preferences.tray
        ? '关闭窗口后继续备份。要停止备份并退出，请在托盘菜单中选择「退出」。'
        : '关闭窗口会退出应用并停止备份。开启托盘驻留后，关闭窗口可在后台继续备份。'} />
      <div className="settings">
        <Panel
          title={
            <>
              <Monitor />
              常规设置
            </>
          }
        >
          {toggle('startup', '开机自动启动', '登录 Windows 后启动应用')}
          {toggle('tray', '关闭后驻留托盘', '保持后台备份服务运行')}
        </Panel>
        <Panel
          title={
            <>
              <Gauge />
              传输设置
            </>
          }
        >
          {select('concurrent', '并发上传数量', '同时上传的文件数量')}
          {select('limit', '上传限速', '限制总上传带宽')}
        </Panel>
        <Panel
          title={
            <>
              <Bell />
              通知设置
            </>
          }
        >
          {toggle('success', '备份完成通知', '任务成功后发送桌面通知')}
          {toggle('failure', '备份失败通知', '出现失败文件时提醒')}
        </Panel>
        <Panel
          title={
            <>
              <History />
              日志与历史
            </>
          }
        >
          {select('history', '历史记录保留时间', '到期自动清理执行记录')}
          <Row label="运行日志" desc="查看应用运行信息">
            <Space>
              <Button type="link" onClick={() => showLogs(true)}>
                查看
              </Button>
              <Button type="link" onClick={saveLogs}>
                导出
              </Button>
            </Space>
          </Row>
        </Panel>
        <Panel
          title={
            <>
              <FileText />
              配置管理
            </>
          }
        >
          <Row label="导入与导出" desc="配置文件包含连接类型、地址、备份规则和偏好设置，不包含密码或 Token。">
            <Space wrap>
              <Button onClick={() => input.current?.click()} icon={<Upload size={16} />}>
                导入配置
              </Button>
              <Button
                icon={<Download size={16} />}
                onClick={() =>
                  downloadText(
                    'CloudVault.json',
                    JSON.stringify(exportConfig(state), null, 2),
                    'application/json',
                  )
                }
              >
                导出配置
              </Button>
            </Space>
            <input
              hidden
              ref={input}
              type="file"
              accept=".json"
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = '';
                if (file) void load(file);
              }}
            />
          </Row>
        </Panel>
      </div>
      <Modal
        open={logs}
        title="运行日志"
        width={680}
        onCancel={() => showLogs(false)}
        onOk={saveLogs}
        okText="导出日志"
        cancelText="关闭"
      >
        <pre>{state.logs.join('\n')}</pre>
      </Modal>
    </>
  );
}
