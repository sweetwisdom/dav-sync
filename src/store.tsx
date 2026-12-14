import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { Alert, App, Spin } from 'antd';
import { Service } from './mygo';
import type { State } from './model';
import { isDesktop } from './desktop';

type Context = {
  state: State;
  runAction: (fn: () => Promise<void>) => Promise<boolean>;
};
const BackupContext = createContext<Context | null>(null);

// Each visible period owns its reads. Hiding never cancels a write or unmounts a form.
export function whileVisible(start: (signal: AbortSignal) => void) {
  let active: AbortController | undefined;
  function sync() {
    if (document.hidden) {
      active?.abort();
      active = undefined;
    } else if (!active) {
      active = new AbortController();
      start(active.signal);
    }
  }
  document.addEventListener('visibilitychange', sync);
  sync();
  return () => {
    document.removeEventListener('visibilitychange', sync);
    active?.abort();
  };
}

export function BackupProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<State>();
  const [error, setError] = useState('');
  const current = useRef<AbortController | null>(null);
  const { message } = App.useApp();
  const refresh = useCallback(async (poll = false) => {
    if (document.hidden || (poll && current.current)) return;
    current.current?.abort();
    const request = new AbortController();
    current.current = request;
    const { signal } = request;
    try {
      const { config, ...data } = await Service.snapshot.with({ signal })();
      if (signal.aborted) return;
      setError('');
      setState({ ...config, ...data });
    } catch (e) {
      if (!signal.aborted) setError(String(e));
    } finally {
      if (current.current === request) current.current = null;
    }
  }, []);
  useEffect(() => {
    if (!isDesktop) return;
    return whileVisible((signal) => {
      void refresh();
      const timer = window.setInterval(() => void refresh(true), 1000);
      signal.addEventListener('abort', () => {
        window.clearInterval(timer);
        current.current?.abort();
      });
    });
  }, [refresh]);
  async function runAction(fn: () => Promise<void>) {
    try {
      await fn();
      return true;
    } catch (e) {
      message.error(String(e));
      return false;
    } finally {
      await refresh();
    }
  }
  if (!isDesktop)
    return (
      <Alert
        type="info"
        showIcon
        title="请打开云栈备份桌面应用"
        description="浏览器无法访问本机备份服务或 Windows 凭据。请使用桌面版管理存储连接和备份。"
      />
    );
  if (!state)
    return error ? <Alert type="error" title="无法读取本地数据" description={error} /> : <Spin fullscreen />;
  return (
    <BackupContext.Provider value={{ state, runAction }}>
      {children}
      {(error || state.warning) && (
        <Alert
          style={{ position: 'fixed', bottom: 8, right: 8, zIndex: 2000 }}
          type="error"
          showIcon
          title={error || state.warning}
        />
      )}
    </BackupContext.Provider>
  );
}
export function useBackup() {
  const context = useContext(BackupContext);
  if (!context) throw new Error('BackupProvider is missing');
  return context;
}
