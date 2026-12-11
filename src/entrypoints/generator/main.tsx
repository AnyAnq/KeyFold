import { render } from 'preact';
import { Brand } from '../../ui/vault-access';
import { Generator } from '../../ui/password-generator';
import '../../ui/styles.css';

render(<><header class="topbar"><Brand /></header><main class="generator-standalone"><Generator /></main></>, document.getElementById('app')!);
