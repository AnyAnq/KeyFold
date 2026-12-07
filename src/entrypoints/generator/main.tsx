import { render } from 'preact';
import { useRef, useState } from 'preact/hooks';
import { generatePassword } from '../../fill/protocol';
import { Icon } from '../../ui/action-row';
import { defaultPasswordOptions, PasswordRules } from '../../ui/password-rules';
import { Brand } from '../../ui/vault-access';
import '../../ui/styles.css';
import './generator.css';

function Generator() {
  const [options, setOptions] = useState(defaultPasswordOptions);
  const [password, setPassword] = useState(() => generatePassword());
  const [dirty, setDirty] = useState(false);
  const [feedback, setFeedback] = useState('');
  const [copyFailed, setCopyFailed] = useState(false);
  const result = useRef<HTMLElement>(null);

  async function copy() {
    try {
      await navigator.clipboard.writeText(password);
      setCopyFailed(false);
      setFeedback('已复制密码');
    } catch {
      setCopyFailed(true);
      result.current?.focus();
      if (result.current) window.getSelection()?.selectAllChildren(result.current);
      setFeedback('无法访问剪贴板，已选中密码。请按 Ctrl+C 手动复制。');
    }
  }

  return <>
    <header class="topbar"><Brand /></header>
    <main class="generator-layout">
      <h1>密码生成器</h1>
      <form class="generator-panel" onSubmit={event => {
        event.preventDefault();
        setPassword(generatePassword(options.length, options.symbols));
        setDirty(false);
        setFeedback('已生成新密码');
        setCopyFailed(false);
      }}>
        <div class="generator-result">
          <code ref={result} tabIndex={-1} aria-label="生成的密码">{password}</code>
          <button type="button" class="primary" disabled={dirty} onClick={() => void copy()}><Icon name="copy" />复制</button>
        </div>
        <div class="generator-settings">
          <PasswordRules options={options} onChange={next => {
            setOptions(next);
            setDirty(true);
            setCopyFailed(false);
            setFeedback('设置已修改，请重新生成。');
          }} />
          <button type="submit" class="button"><Icon name="restore" />重新生成</button>
        </div>
        <p role="status" class={copyFailed ? 'error' : dirty ? 'muted' : 'success'}>{feedback}</p>
      </form>
    </main>
  </>;
}

render(<Generator />, document.getElementById('app')!);
