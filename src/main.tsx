import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App as AntApp, ConfigProvider } from 'antd';
import zhCN from 'antd/locale/zh_CN';
import { DemoProvider } from './store';
import App from './App';
import 'antd/dist/reset.css';
import './styles.css';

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
        <DemoProvider>
          <App />
        </DemoProvider>
      </AntApp>
    </ConfigProvider>
  </StrictMode>,
);
