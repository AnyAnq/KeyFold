import { passwordLength } from '../fill/protocol';

interface PasswordOptions { length: number; symbols: boolean }
export const defaultPasswordOptions: PasswordOptions = { length: passwordLength.default, symbols: true };

export function PasswordRules({ options, onChange }: { options: PasswordOptions; onChange: (options: PasswordOptions) => void }) {
  return <div class="password-rules">
    <label class="cluster">密码长度<input type="number" required min={passwordLength.min} max={passwordLength.max} step={1}
      value={Number.isNaN(options.length) ? '' : options.length}
      onInput={event => onChange({ ...options, length: event.currentTarget.valueAsNumber })} /></label>
    <label class="check"><input type="checkbox" checked={options.symbols}
      onChange={event => onChange({ ...options, symbols: event.currentTarget.checked })} />使用特殊字符</label>
  </div>;
}
