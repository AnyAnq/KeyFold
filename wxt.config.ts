import { defineConfig } from 'wxt';

export default defineConfig({
  srcDir: 'src',
  manifest: {
    name: '钥夹 · KeyFold',
    description: '本机加密保存登录和安全笔记，支持 WebDAV 备份和 S3 同步。',
    permissions: ['activeTab', 'alarms', 'scripting', 'storage', 'webNavigation'],
    host_permissions: ['https://*/*'],
    content_scripts: [{ matches: ['https://*/*'], js: ['login-form.js'], all_frames: true, run_at: 'document_end' }],
    web_accessible_resources: [{ resources: ['chooser.html', 'save-login.html', 'site-method.html'], matches: ['https://*/*'] }],
    commands: {
      _execute_action: { suggested_key: { default: 'Alt+Shift+K' }, description: '打开钥夹 KeyFold' },
    },
  },
});
