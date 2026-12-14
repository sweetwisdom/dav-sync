import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App as AntApp, ConfigProvider } from 'antd';
import zhCN from 'antd/locale/zh_CN';
import { BackupProvider } from './store';
import App from './App';
import { MenuProvider } from './ContextMenu';
import 'antd/dist/reset.css';
import './styles.css';

// Suppress WebView2 commands even while the app is loading or a dialog consumes the event.
document.addEventListener('contextmenu', (event) => event.preventDefault(), true);

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ConfigProvider
      locale={zhCN}
      button={{ autoInsertSpace: false }}
      theme={{
        token: {
          colorPrimary: '#1677ff',
          colorText: '#182230',
          colorTextSecondary: '#8490a2',
          colorBorderSecondary: '#e9edf3',
          borderRadius: 6,
          fontFamily: '"Segoe UI", "Microsoft YaHei", sans-serif',
          fontSize: 14,
          controlHeight: 34,
        },
        components: {
          Table: { headerBg: '#f8f9fc', headerColor: '#667085', cellPaddingBlock: 14 },
          Modal: { borderRadiusLG: 12 },
        },
      }}
    >
      <AntApp>
        <BackupProvider>
          <MenuProvider>
            <App />
          </MenuProvider>
        </BackupProvider>
      </AntApp>
    </ConfigProvider>
  </StrictMode>,
);
