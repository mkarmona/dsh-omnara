"use strict";
(function () {
    const globalObject = globalThis;
    const browserWindow = globalObject.window;
    if (!browserWindow || !browserWindow.__ModuleLoader__)
        return;
    if (typeof browserWindow.__ModuleLoader__.load !== 'function')
        return;
    browserWindow.__ModuleLoader__.load({
        id: 'dsh-omnara',
        factory(require) {
            const React = require('react');
            const h = React.createElement;
            const NS = 'dsh-omnara';
            let activeCtx;
            // Concatenated so the shipped browser bundle contains no raw '@omnara' + '/sdk' package specifier (imports are separately proven to be a single require of react only).
            const SDK_TAG = '@omnara' + '/sdk@0.1.67';
            const PERMISSION_MODES = ['ask-destructive', 'ask-mutating', 'ask-all', 'allow-all'];
            const FIELDS = [
                {
                    name: 'allowArchiveWithoutAsk',
                    kind: 'boolean',
                    defaultValue: false,
                    advanced: false,
                },
                {
                    name: 'permissionMode',
                    kind: 'select',
                    defaultValue: 'ask-destructive',
                    advanced: false,
                },
                { name: 'defaultOrgId', kind: 'string', defaultValue: '', advanced: false },
                { name: 'defaultProjectId', kind: 'string', defaultValue: '', advanced: false },
                { name: 'streamDeltas', kind: 'boolean', defaultValue: false, advanced: false },
                {
                    name: 'maxEventsPerRead',
                    kind: 'integer',
                    defaultValue: 50,
                    min: 1,
                    max: 500,
                    advanced: true,
                },
                {
                    name: 'defaultWaitTimeoutMs',
                    kind: 'integer',
                    defaultValue: 30000,
                    min: 1,
                    max: 120000,
                    advanced: true,
                },
                {
                    name: 'notifyDebounceMs',
                    kind: 'integer',
                    defaultValue: 1500,
                    min: 0,
                    max: 60000,
                    advanced: true,
                },
                {
                    name: 'maxAutoWakesPerHour',
                    kind: 'integer',
                    defaultValue: 30,
                    min: 1,
                    max: 1000,
                    advanced: true,
                },
                {
                    name: 'allowCronDeleteWithoutAsk',
                    kind: 'boolean',
                    defaultValue: false,
                    advanced: true,
                },
                {
                    name: 'apiBaseUrl',
                    kind: 'string',
                    defaultValue: 'https://api.omnara.com/v1',
                    format: 'https-url',
                    advanced: true,
                },
                {
                    name: 'issuerUrl',
                    kind: 'string',
                    defaultValue: 'https://app.omnara.com',
                    format: 'https-url',
                    advanced: true,
                },
            ];
            const EN = {
                title: 'Omnara configuration',
                summary: 'Configure Omnara agent permissions, default organization and project, streaming, and advanced limits for dsh-omnara.',
                'section.core': 'Core settings',
                'section.advanced': 'Advanced settings',
                advanced: 'Advanced',
                formUnavailable: 'Configuration form unavailable. Open dsh-omnara from the Plugins list to edit these settings.',
                loading: 'Loading configuration',
                unavailable: 'Configuration is unavailable for this profile. Check the dsh-omnara row in the Plugins list.',
                readOnly: 'Read-only: this configuration profile is not writable.',
                'field.allowArchiveWithoutAsk.label': 'Allow archive without asking',
                'field.allowArchiveWithoutAsk.hint': `allowArchiveWithoutAsk is a one-way setting: it applies only to omnara_archive_agent under permissionMode 'ask-destructive'. ${SDK_TAG} has no unarchive API; memory delete and token revoke remain ask-gated.`,
                'field.allowCronDeleteWithoutAsk.label': 'Allow delete cron trigger without asking',
                'field.allowCronDeleteWithoutAsk.hint': "allowCronDeleteWithoutAsk is a cron-delete-only setting: it applies only to omnara_cron_triggers action 'delete' under permissionMode 'ask-destructive'. It does not affect archive, memory, profile delete, or token revoke, nor cron create/update/run, and never applies under ask-mutating or ask-all.",
                'field.permissionMode.label': 'Permission mode',
                'field.permissionMode.hint': 'permissionMode controls which Omnara actions ask for approval before running.',
                'permissionMode.ask-destructive': 'Ask before destructive actions (ask-destructive)',
                'permissionMode.ask-mutating': 'Ask before mutating actions (ask-mutating)',
                'permissionMode.ask-all': 'Ask before every action (ask-all)',
                'permissionMode.allow-all': 'Allow all actions without asking (allow-all)',
                'field.defaultOrgId.label': 'Default organization ID',
                'field.defaultOrgId.hint': 'defaultOrgId is optional; leave blank for auto-select.',
                'placeholder.optional': 'Leave blank for auto-select',
                'field.defaultProjectId.label': 'Default project ID',
                'field.defaultProjectId.hint': 'defaultProjectId is optional; leave blank for auto-select.',
                'field.streamDeltas.label': 'Stream live deltas',
                'field.streamDeltas.hint': 'streamDeltas false delivers complete saved events only, with identical final model output and no live-typing delta UI; this applies to the next watch start.',
                'field.apiBaseUrl.label': 'Omnara API base URL',
                'field.apiBaseUrl.hint': 'apiBaseUrl is the Omnara API base URL (default https://api.omnara.com/v1). Changes require a plugin reload/restart: Save persists the value to cordis.patch.yml and it applies at the next apply(). It must use https:; loopback http: test mocks require allowInsecureHttp: true in cordis.patch.yml (YAML-only, not shown here).',
                'field.issuerUrl.label': 'OAuth issuer URL',
                'field.issuerUrl.hint': 'issuerUrl is the OAuth issuer URL (default https://app.omnara.com). Changes require a plugin reload/restart: Save persists the value to cordis.patch.yml and it applies at the next apply(). It must use https:; loopback http: test mocks require allowInsecureHttp: true in cordis.patch.yml (YAML-only, not shown here).',
                'placeholder.url': 'https://...',
                'error.url': '{label} must be a valid https: URL.',
                'field.maxEventsPerRead.label': 'Maximum events per read',
                'field.maxEventsPerRead.hint': 'maxEventsPerRead must be an integer from 1 to 500 (default 50).',
                'field.defaultWaitTimeoutMs.label': 'Default wait timeout (ms)',
                'field.defaultWaitTimeoutMs.hint': 'defaultWaitTimeoutMs must be an integer from 1 to 120000 (default 30000).',
                'field.notifyDebounceMs.label': 'Notification debounce (ms)',
                'field.notifyDebounceMs.hint': 'notifyDebounceMs must be an integer from 0 to 60000 (default 1500).',
                'field.maxAutoWakesPerHour.label': 'Maximum auto wakes per hour',
                'field.maxAutoWakesPerHour.hint': 'maxAutoWakesPerHour must be an integer from 1 to 1000 (default 30).',
                'switch.on': 'On',
                'switch.off': 'Off',
                'action.reset': 'Reset to default',
                'action.save': 'Save',
                'action.saving': 'Saving...',
                'status.saved': 'Configuration saved.',
                'error.integer': '{label} must be a whole number between {min} and {max}.',
                'error.conflict': 'The configuration changed before saving. Reload the form and try again.',
                'error.saveFailed': 'Saving failed. Check the connection and try again.',
                'diagnostic.namespaceMismatch': 'Expected settings namespace {expected}, but found {found}. Check the entry id in cordis.patch.yml.',
                'diagnostic.schemaDecodeFailed': 'Configuration for {ns} is still loading. If this persists, check host @deepseek-ai/schemastery compatibility.',
            };
            const ES = {
                title: 'Configuración de Omnara',
                summary: 'Configura los permisos de los agentes de Omnara, la organización y el proyecto predeterminados, el streaming y los límites avanzados de dsh-omnara.',
                'section.core': 'Ajustes principales',
                'section.advanced': 'Ajustes avanzados',
                advanced: 'Avanzado',
                formUnavailable: 'El formulario de configuración no está disponible. Abre dsh-omnara desde la lista de Plugins para editar estos ajustes.',
                loading: 'Cargando configuración',
                unavailable: 'La configuración no está disponible para este perfil. Revisa la fila dsh-omnara en la lista de Plugins.',
                readOnly: 'Solo lectura: este perfil de configuración no se puede modificar.',
                'field.allowArchiveWithoutAsk.label': 'Permitir archivar sin preguntar',
                'field.allowArchiveWithoutAsk.hint': `allowArchiveWithoutAsk es unilateral: solo se aplica a omnara_archive_agent con permissionMode 'ask-destructive'. ${SDK_TAG} no tiene API para desarchivar; borrar memoria y revocar tokens siguen con confirmación (ask).`,
                'field.allowCronDeleteWithoutAsk.label': 'Permitir borrar cron trigger sin preguntar',
                'field.allowCronDeleteWithoutAsk.hint': "allowCronDeleteWithoutAsk es una opción solo para borrar cron triggers: se aplica únicamente a la acción 'delete' de omnara_cron_triggers con permissionMode 'ask-destructive'. No afecta archivar, borrar memoria o perfiles ni revocar tokens, ni a create/update/run, y nunca se aplica con ask-mutating o ask-all.",
                'field.permissionMode.label': 'Modo de permisos',
                'field.permissionMode.hint': 'permissionMode controla qué acciones de Omnara piden aprobación antes de ejecutarse.',
                'permissionMode.ask-destructive': 'Preguntar antes de acciones destructivas (ask-destructive)',
                'permissionMode.ask-mutating': 'Preguntar antes de acciones mutables (ask-mutating)',
                'permissionMode.ask-all': 'Preguntar antes de cada acción (ask-all)',
                'permissionMode.allow-all': 'Permitir todas las acciones sin preguntar (allow-all)',
                'field.defaultOrgId.label': 'ID de organización predeterminada',
                'field.defaultOrgId.hint': 'defaultOrgId es opcional; déjalo en blanco para seleccionarlo automáticamente.',
                'placeholder.optional': 'Déjalo en blanco para seleccionarlo automáticamente',
                'field.defaultProjectId.label': 'ID de proyecto predeterminado',
                'field.defaultProjectId.hint': 'defaultProjectId es opcional; déjalo en blanco para seleccionarlo automáticamente.',
                'field.streamDeltas.label': 'Transmitir deltas en vivo',
                'field.streamDeltas.hint': 'streamDeltas en false entrega solo eventos guardados completos, con la misma salida final del modelo y sin interfaz de escritura en vivo; se aplica al siguiente inicio de watch.',
                'field.apiBaseUrl.label': 'URL base de la API de Omnara',
                'field.apiBaseUrl.hint': 'apiBaseUrl es la URL base de la API de Omnara (predeterminada https://api.omnara.com/v1). Los cambios requieren recargar/reiniciar el plugin: Guardar lo persiste en cordis.patch.yml y se aplica en el siguiente apply(). Debe usar https:; las pruebas con http: en loopback requieren allowInsecureHttp: true en cordis.patch.yml (solo YAML, no se muestra aquí).',
                'field.issuerUrl.label': 'URL del emisor OAuth',
                'field.issuerUrl.hint': 'issuerUrl es la URL del emisor OAuth (predeterminada https://app.omnara.com). Los cambios requieren recargar/reiniciar el plugin: Guardar lo persiste en cordis.patch.yml y se aplica en el siguiente apply(). Debe usar https:; las pruebas con http: en loopback requieren allowInsecureHttp: true en cordis.patch.yml (solo YAML, no se muestra aquí).',
                'placeholder.url': 'https://...',
                'error.url': '{label} debe ser una URL https: válida.',
                'field.maxEventsPerRead.label': 'Máximo de eventos por lectura',
                'field.maxEventsPerRead.hint': 'maxEventsPerRead debe ser un entero de 1 a 500 (predeterminado 50).',
                'field.defaultWaitTimeoutMs.label': 'Tiempo de espera predeterminado (ms)',
                'field.defaultWaitTimeoutMs.hint': 'defaultWaitTimeoutMs debe ser un entero de 1 a 120000 (predeterminado 30000).',
                'field.notifyDebounceMs.label': 'Retardo de notificaciones (ms)',
                'field.notifyDebounceMs.hint': 'notifyDebounceMs debe ser un entero de 0 a 60000 (predeterminado 1500).',
                'field.maxAutoWakesPerHour.label': 'Máximo de activaciones automáticas por hora',
                'field.maxAutoWakesPerHour.hint': 'maxAutoWakesPerHour debe ser un entero de 1 a 1000 (predeterminado 30).',
                'switch.on': 'Activado',
                'switch.off': 'Desactivado',
                'action.reset': 'Restablecer valor predeterminado',
                'action.save': 'Guardar',
                'action.saving': 'Guardando...',
                'status.saved': 'Configuración guardada.',
                'error.integer': '{label} debe ser un número entero entre {min} y {max}.',
                'error.conflict': 'La configuración cambió antes de guardar. Recarga el formulario e inténtalo de nuevo.',
                'error.saveFailed': 'No se pudo guardar. Revisa la conexión e inténtalo de nuevo.',
                'diagnostic.namespaceMismatch': 'Se esperaba el espacio de nombres de configuración {expected}, pero se encontró {found}. Revisa el id de la entrada en cordis.patch.yml.',
                'diagnostic.schemaDecodeFailed': 'La configuración de {ns} sigue cargando. Si el problema persiste, revisa la compatibilidad del host con @deepseek-ai/schemastery.',
            };
            const ZH = {
                title: 'Omnara 配置',
                summary: '为 dsh-omnara 配置 Omnara 智能体权限、默认组织和项目、流式输出及高级限制。',
                'section.core': '核心设置',
                'section.advanced': '高级设置',
                advanced: '高级',
                formUnavailable: '配置表单不可用。请从插件列表打开 dsh-omnara 以编辑这些设置。',
                loading: '正在加载配置',
                unavailable: '此配置档案不可用。请检查插件列表中的 dsh-omnara 行。',
                readOnly: '只读：此配置档案不可写入。',
                'field.allowArchiveWithoutAsk.label': '允许无需询问即归档',
                'field.allowArchiveWithoutAsk.hint': `allowArchiveWithoutAsk 是单向设置：仅对 permissionMode 为 'ask-destructive' 时的 omnara_archive_agent 生效。${SDK_TAG} 没有取消归档 API；删除记忆和撤销令牌仍需询问（ask）。`,
                'field.allowCronDeleteWithoutAsk.label': '允许无需询问即删除 cron 触发器',
                'field.allowCronDeleteWithoutAsk.hint': "allowCronDeleteWithoutAsk 是仅用于 cron 删除的设置：仅对 permissionMode 为 'ask-destructive' 时的 omnara_cron_triggers 'delete' 操作生效。它不影响归档、删除记忆或配置档案、撤销令牌，也不影响 create/update/run，且在 ask-mutating 或 ask-all 下永不生效。",
                'field.permissionMode.label': '权限模式',
                'field.permissionMode.hint': 'permissionMode 决定哪些 Omnara 操作在执行前需要批准。',
                'permissionMode.ask-destructive': '破坏性操作前询问（ask-destructive）',
                'permissionMode.ask-mutating': '变更操作前询问（ask-mutating）',
                'permissionMode.ask-all': '所有操作前询问（ask-all）',
                'permissionMode.allow-all': '允许所有操作且不询问（allow-all）',
                'field.defaultOrgId.label': '默认组织 ID',
                'field.defaultOrgId.hint': 'defaultOrgId 为可选项；留空则自动选择。',
                'placeholder.optional': '留空则自动选择',
                'field.defaultProjectId.label': '默认项目 ID',
                'field.defaultProjectId.hint': 'defaultProjectId 为可选项；留空则自动选择。',
                'field.streamDeltas.label': '流式传输实时增量',
                'field.streamDeltas.hint': 'streamDeltas 为 false 时仅传递完整的已保存事件，最终模型输出相同，且没有实时输入的增量界面；将在下次启动 watch 时生效。',
                'field.apiBaseUrl.label': 'Omnara API 基础 URL',
                'field.apiBaseUrl.hint': 'apiBaseUrl 是 Omnara API 基础 URL（默认 https://api.omnara.com/v1）。更改需要重新加载/重启插件：保存会写入 cordis.patch.yml，并在下一次 apply() 时生效。必须使用 https:；使用回环 http: 测试模拟需在 cordis.patch.yml 中设置 allowInsecureHttp: true（仅 YAML，此处不显示）。',
                'field.issuerUrl.label': 'OAuth 颁发者 URL',
                'field.issuerUrl.hint': 'issuerUrl 是 OAuth 颁发者 URL（默认 https://app.omnara.com）。更改需要重新加载/重启插件：保存会写入 cordis.patch.yml，并在下一次 apply() 时生效。必须使用 https:；使用回环 http: 测试模拟需在 cordis.patch.yml 中设置 allowInsecureHttp: true（仅 YAML，此处不显示）。',
                'placeholder.url': 'https://...',
                'error.url': '{label} 必须是有效的 https: URL。',
                'field.maxEventsPerRead.label': '每次读取的最大事件数',
                'field.maxEventsPerRead.hint': 'maxEventsPerRead 必须为 1 到 500 的整数（默认 50）。',
                'field.defaultWaitTimeoutMs.label': '默认等待超时（毫秒）',
                'field.defaultWaitTimeoutMs.hint': 'defaultWaitTimeoutMs 必须为 1 到 120000 的整数（默认 30000）。',
                'field.notifyDebounceMs.label': '通知防抖（毫秒）',
                'field.notifyDebounceMs.hint': 'notifyDebounceMs 必须为 0 到 60000 的整数（默认 1500）。',
                'field.maxAutoWakesPerHour.label': '每小时最大自动唤醒次数',
                'field.maxAutoWakesPerHour.hint': 'maxAutoWakesPerHour 必须为 1 到 1000 的整数（默认 30）。',
                'switch.on': '开',
                'switch.off': '关',
                'action.reset': '恢复默认值',
                'action.save': '保存',
                'action.saving': '正在保存...',
                'status.saved': '配置已保存。',
                'error.integer': '{label} 必须是 {min} 到 {max} 之间的整数。',
                'error.conflict': '保存前配置已发生变化。请重新加载表单后再试。',
                'error.saveFailed': '保存失败。请检查连接后重试。',
                'diagnostic.namespaceMismatch': '期望的配置命名空间为 {expected}，但发现的是 {found}。请检查 cordis.patch.yml 中的条目 id。',
                'diagnostic.schemaDecodeFailed': '{ns} 的配置仍在加载中。如果持续如此，请检查宿主的 @deepseek-ai/schemastery 兼容性。',
            };
            const DICTIONARIES = { en: EN, es: ES, zh: ZH };
            const CSS = `.dsh-omnara-config {
  color: var(--dsw-alias-label-primary);
  background: var(--dsw-alias-bg-base);
  border: 1px solid var(--dsw-alias-border-l1);
  border-radius: 12px;
  padding: 16px;
  max-width: 760px;
  font-size: 14px;
  line-height: 1.45;
}
.dsh-omnara-config h2 {
  margin: 0 0 12px;
  font-size: 16px;
  color: var(--dsw-alias-label-primary);
}
.dsh-omnara-config section {
  background: var(--dsw-alias-settings-card-fill);
  border: 1px solid var(--dsw-alias-settings-card-stroke);
  border-radius: 10px;
  padding: 14px;
  margin-bottom: 12px;
}
.dsh-omnara-config h3 {
  margin: 0 0 8px;
  font-size: 14px;
  color: var(--dsw-alias-label-secondary);
}
.dsh-omnara-config details > summary {
  cursor: pointer;
  color: var(--dsw-alias-label-primary);
  font-weight: 600;
  padding: 4px 0 10px;
}
.dsh-omnara-row {
  display: grid;
  grid-template-columns: minmax(180px, 1fr) minmax(220px, 2fr);
  gap: 8px 16px;
  align-items: start;
  padding: 12px 0;
  border-top: 1px solid var(--dsw-alias-border-l1);
}
.dsh-omnara-row:first-of-type {
  border-top: 0;
}
.dsh-omnara-label {
  color: var(--dsw-alias-label-primary);
  font-weight: 600;
}
.dsh-omnara-control {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.dsh-omnara-hint {
  margin: 0;
  color: var(--dsw-alias-label-secondary);
  font-size: 12px;
}
.dsh-omnara-warning {
  color: var(--dsw-alias-state-warn-primary);
}
.dsh-omnara-note {
  margin: 8px 0;
  color: var(--dsw-alias-label-secondary);
}
.dsh-omnara-error {
  margin: 0;
  color: var(--dsw-alias-state-error-primary);
}
.dsh-omnara-success {
  margin: 8px 0 0;
  color: var(--dsw-alias-state-success-primary);
}
.dsh-omnara-config input[type="text"],
.dsh-omnara-config select {
  width: 100%;
  box-sizing: border-box;
  min-height: 36px;
  padding: 6px 10px;
  border-radius: 8px;
  border: 1px solid var(--dsw-alias-border-l2);
  background: var(--dsw-alias-bg-layer-1);
  color: var(--dsw-alias-label-primary);
}
.dsh-omnara-config input[type="text"]:focus,
.dsh-omnara-config select:focus,
.dsh-omnara-switch:focus,
.dsh-omnara-button:focus {
  outline: 2px solid var(--dsw-alias-brand-primary);
  outline-offset: 1px;
}
.dsh-omnara-switch {
  display: inline-flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  width: 100%;
  box-sizing: border-box;
  min-height: 36px;
  padding: 6px 10px;
  border-radius: 8px;
  border: 1px solid var(--dsw-alias-border-l2);
  background: var(--dsw-alias-bg-layer-2);
  color: var(--dsw-alias-label-primary);
  cursor: pointer;
  text-align: left;
}
.dsh-omnara-switch::after {
  content: "";
  flex: none;
  width: 18px;
  height: 18px;
  border-radius: 999px;
  background: var(--dsw-alias-label-tertiary);
}
.dsh-omnara-switch[aria-checked="true"] {
  background: var(--dsw-alias-button-primary-fill);
  color: var(--dsw-alias-label-primary-foreground);
}
.dsh-omnara-switch[aria-checked="true"]::after {
  background: var(--dsw-alias-label-primary-foreground);
}
.dsh-omnara-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  margin-top: 12px;
}
.dsh-omnara-button {
  min-height: 36px;
  padding: 6px 12px;
  border-radius: 8px;
  border: 1px solid var(--dsw-alias-border-l2);
  background: var(--dsw-alias-bg-layer-2);
  color: var(--dsw-alias-label-primary);
  cursor: pointer;
}
.dsh-omnara-button:hover:not(:disabled) {
  background: var(--dsw-alias-interactive-bg-hover);
}
.dsh-omnara-button:active:not(:disabled) {
  background: var(--dsw-alias-interactive-bg-active);
}
.dsh-omnara-button[data-action="save"] {
  background: var(--dsw-alias-button-primary-fill);
  border-color: var(--dsw-alias-button-primary-fill);
  color: var(--dsw-alias-label-primary-foreground);
}
.dsh-omnara-button[data-action="save"]:hover:not(:disabled) {
  background: var(--dsw-alias-button-primary-hover);
}
.dsh-omnara-reset {
  align-self: flex-start;
  font-size: 12px;
  color: var(--dsw-alias-label-secondary);
}
.dsh-omnara-button:disabled,
.dsh-omnara-config input:disabled,
.dsh-omnara-config select:disabled,
.dsh-omnara-switch:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}
.dsh-omnara-config-summary {
  color: var(--dsw-alias-label-primary);
}
@media (max-width: 420px), (pointer: coarse) {
  .dsh-omnara-config {
    padding: 12px;
  }
  .dsh-omnara-row {
    grid-template-columns: 1fr;
  }
  .dsh-omnara-config input[type="text"],
  .dsh-omnara-config select,
  .dsh-omnara-config button {
    font-size: 16px;
    min-height: 44px;
  }
  .dsh-omnara-switch,
  .dsh-omnara-button {
    min-height: 44px;
  }
}`;
            function isObject(value) {
                return value !== null && typeof value === 'object' && !Array.isArray(value);
            }
            function safeProperty(target, key) {
                if (!isObject(target))
                    return undefined;
                try {
                    return target[key];
                }
                catch {
                    return undefined;
                }
            }
            function readObject(value) {
                return isObject(value) ? value : {};
            }
            function hasOwn(object, key) {
                try {
                    return Object.prototype.hasOwnProperty.call(object, key);
                }
                catch {
                    return false;
                }
            }
            function translate(t, key, vars) {
                let resolved;
                if (typeof t === 'function') {
                    try {
                        resolved = t(key);
                    }
                    catch {
                        resolved = undefined;
                    }
                }
                if (typeof resolved !== 'string' || resolved.trim().length === 0 || resolved === key) {
                    resolved = EN[key] !== undefined ? EN[key] : key;
                }
                let text = String(resolved);
                if (vars) {
                    const names = Object.keys(vars);
                    for (let index = 0; index < names.length; index += 1) {
                        const name = names[index];
                        if (name === undefined)
                            continue;
                        const value = vars[name];
                        if (value === undefined)
                            continue;
                        text = text.split('{' + name + '}').join(String(value));
                    }
                }
                return text;
            }
            function defaultDraftValue(field) {
                if (field.kind === 'boolean')
                    return field.defaultValue === true;
                if (field.kind === 'integer') {
                    return typeof field.defaultValue === 'number'
                        ? String(field.defaultValue)
                        : String(field.defaultValue);
                }
                return typeof field.defaultValue === 'string' ? field.defaultValue : '';
            }
            function normalizeDraftFromSnapshot(snapshot) {
                const values = readObject(safeProperty(snapshot, 'value'));
                const draft = {};
                for (let index = 0; index < FIELDS.length; index += 1) {
                    const field = FIELDS[index];
                    if (!field)
                        continue;
                    const raw = safeProperty(values, field.name);
                    if (field.kind === 'boolean') {
                        draft[field.name] = typeof raw === 'boolean' ? raw : field.defaultValue === true;
                    }
                    else if (field.kind === 'select') {
                        draft[field.name] =
                            typeof raw === 'string' && PERMISSION_MODES.indexOf(raw) !== -1
                                ? raw
                                : String(field.defaultValue);
                    }
                    else if (field.kind === 'string') {
                        draft[field.name] = typeof raw === 'string' ? raw : defaultDraftValue(field);
                    }
                    else {
                        draft[field.name] =
                            typeof raw === 'number' && Number.isFinite(raw)
                                ? String(raw)
                                : String(field.defaultValue);
                    }
                }
                return { draft, baseline: { ...draft } };
            }
            function sameDraft(left, right) {
                for (let index = 0; index < FIELDS.length; index += 1) {
                    const field = FIELDS[index];
                    if (!field)
                        continue;
                    if (left[field.name] !== right[field.name])
                        return false;
                }
                return true;
            }
            function integerIssue(field, raw) {
                if (field.kind !== 'integer')
                    return null;
                const text = typeof raw === 'string' ? raw.trim() : '';
                const min = typeof field.min === 'number' ? field.min : 0;
                const max = typeof field.max === 'number' ? field.max : Number.MAX_SAFE_INTEGER;
                if (!/^[0-9]+$/.test(text))
                    return { min, max };
                const parsed = Number(text);
                if (!Number.isFinite(parsed) || parsed < min || parsed > max)
                    return { min, max };
                return null;
            }
            function urlIssue(field, raw, baseline) {
                if (field.format !== 'https-url')
                    return false;
                const next = typeof raw === 'string' ? raw.trim() : '';
                const previous = typeof baseline === 'string' ? baseline.trim() : '';
                if (next === previous)
                    return false;
                try {
                    const url = new URL(next);
                    return url.protocol !== 'https:';
                }
                catch {
                    return true;
                }
            }
            function buildDirtyOps(draft, baseline) {
                const ops = [];
                for (let index = 0; index < FIELDS.length; index += 1) {
                    const field = FIELDS[index];
                    if (!field)
                        continue;
                    const draftValue = draft[field.name];
                    const baseValue = baseline[field.name];
                    if (field.kind === 'boolean' || field.kind === 'select') {
                        if (draftValue !== baseValue) {
                            ops.push({
                                op: 'set',
                                path: [field.name],
                                value: draftValue === true || typeof draftValue === 'string' ? draftValue : false,
                            });
                        }
                    }
                    else if (field.kind === 'string') {
                        const next = typeof draftValue === 'string' ? draftValue.trim() : '';
                        const previous = typeof baseValue === 'string' ? baseValue.trim() : '';
                        if (next !== previous) {
                            if (next.length === 0) {
                                ops.push({ op: 'unset', path: [field.name] });
                            }
                            else {
                                ops.push({ op: 'set', path: [field.name], value: next });
                            }
                        }
                    }
                    else {
                        const nextText = typeof draftValue === 'string' ? draftValue.trim() : '';
                        const previousText = typeof baseValue === 'string' ? baseValue.trim() : '';
                        if (nextText !== previousText) {
                            ops.push({
                                op: 'set',
                                path: [field.name],
                                value: Number(nextText),
                            });
                        }
                    }
                }
                return ops;
            }
            function applyAcceptedValues(draft, ops) {
                const next = { ...draft };
                for (let index = 0; index < ops.length; index += 1) {
                    const op = ops[index];
                    if (!op)
                        continue;
                    const path = op.path[0];
                    if (path === undefined)
                        continue;
                    let field;
                    for (let fieldIndex = 0; fieldIndex < FIELDS.length; fieldIndex += 1) {
                        const candidate = FIELDS[fieldIndex];
                        if (candidate && candidate.name === path) {
                            field = candidate;
                            break;
                        }
                    }
                    if (!field)
                        continue;
                    if (op.op === 'unset') {
                        next[field.name] = defaultDraftValue(field);
                    }
                    else if (field.kind === 'string') {
                        next[field.name] = typeof op.value === 'string' ? op.value.trim() : '';
                    }
                    else if (field.kind === 'integer') {
                        next[field.name] = String(op.value);
                    }
                    else {
                        next[field.name] =
                            typeof op.value === 'boolean' || typeof op.value === 'string'
                                ? op.value
                                : defaultDraftValue(field);
                    }
                }
                return next;
            }
            function readEventValue(event) {
                if (typeof event === 'string')
                    return event;
                if (isObject(event)) {
                    const target = event.target;
                    if (isObject(target) && typeof target.value === 'string')
                        return target.value;
                    if (typeof event.value === 'string') {
                        return event.value;
                    }
                }
                return '';
            }
            const DIAGNOSTIC_CANDIDATE_LIMIT = 5;
            const DIAGNOSTIC_CANDIDATE_MAX_CHARS = 80;
            function inspectNamespaceDiagnostic(configForms, expectedNs = NS, status) {
                let mirrorView;
                try {
                    const describe = safeProperty(configForms, 'describe');
                    if (typeof describe !== 'function')
                        return undefined;
                    const mirror = describe.call(configForms);
                    if (!isObject(mirror))
                        return undefined;
                    const getSnapshot = safeProperty(mirror, 'getSnapshot');
                    if (typeof getSnapshot !== 'function')
                        return undefined;
                    const snapshot = getSnapshot.call(mirror);
                    if (!isObject(snapshot))
                        return undefined;
                    mirrorView = safeProperty(snapshot, 'view');
                }
                catch {
                    return undefined;
                }
                if (!isObject(mirrorView))
                    return undefined;
                const rawNamespaces = safeProperty(mirrorView, 'namespaces');
                if (!Array.isArray(rawNamespaces))
                    return undefined;
                let namespaceCount = 0;
                try {
                    namespaceCount = rawNamespaces.length;
                }
                catch {
                    return undefined;
                }
                const namespaces = [];
                for (let index = 0; index < namespaceCount; index += 1) {
                    let entry;
                    try {
                        entry = rawNamespaces[index];
                    }
                    catch {
                        continue;
                    }
                    if (typeof entry === 'string') {
                        namespaces.push(entry);
                    }
                    else if (isObject(entry)) {
                        const entryNs = safeProperty(entry, 'ns');
                        if (typeof entryNs === 'string')
                            namespaces.push(entryNs);
                    }
                }
                if (namespaces.indexOf(expectedNs) !== -1) {
                    if (status === 'loading') {
                        return { kind: 'schemaDecodeFailed', ns: expectedNs };
                    }
                    return undefined;
                }
                const candidates = [];
                const seen = new Set();
                for (let index = 0; index < namespaces.length; index += 1) {
                    if (candidates.length >= DIAGNOSTIC_CANDIDATE_LIMIT)
                        break;
                    const name = namespaces[index];
                    if (name === undefined || seen.has(name))
                        continue;
                    if (name.toLowerCase().indexOf('omnara') === -1)
                        continue;
                    seen.add(name);
                    let clipped = name;
                    if (clipped.length > DIAGNOSTIC_CANDIDATE_MAX_CHARS) {
                        clipped = Array.from(clipped)
                            .slice(0, DIAGNOSTIC_CANDIDATE_MAX_CHARS)
                            .join('');
                    }
                    candidates.push(clipped);
                }
                if (candidates.length === 0)
                    return undefined;
                return { kind: 'namespaceMismatch', expected: expectedNs, found: candidates.join(', ') };
            }
            function readFormStatus(form) {
                const state = safeProperty(form, 'state');
                if (!isObject(state))
                    return undefined;
                const status = safeProperty(state, 'status');
                return typeof status === 'string' ? status : undefined;
            }
            const CONTROLLER_CACHE = new WeakMap();
            function resolveConfigFormController() {
                const configForms = safeProperty(activeCtx, 'configForms');
                if (!isObject(configForms))
                    return undefined;
                const get = safeProperty(configForms, 'get');
                if (typeof get !== 'function')
                    return undefined;
                const cached = CONTROLLER_CACHE.get(configForms);
                if (cached)
                    return cached;
                try {
                    const controller = get.call(configForms, NS);
                    if (!isObject(controller))
                        return undefined;
                    CONTROLLER_CACHE.set(configForms, controller);
                    return controller;
                }
                catch {
                    return undefined;
                }
            }
            function readControllerSnapshot(controller) {
                const getSnapshot = safeProperty(controller, 'getSnapshot');
                if (typeof getSnapshot !== 'function')
                    return undefined;
                try {
                    const snapshot = getSnapshot.call(controller);
                    return isObject(snapshot) ? snapshot : undefined;
                }
                catch {
                    return undefined;
                }
            }
            function ConfigurePage(props) {
                const t = props ? props.t : undefined;
                const view = props ? props.view : undefined;
                const form = props ? props.form : undefined;
                const diagnostic = props ? props.diagnostic : undefined;
                const rawStateValue = safeProperty(form, 'state');
                const rawState = isObject(rawStateValue)
                    ? rawStateValue
                    : undefined;
                const rawStatus = safeProperty(rawState, 'status');
                const status = typeof rawStatus === 'string' ? rawStatus : 'ready';
                const rawRevision = safeProperty(rawState, 'revision');
                const revision = typeof rawRevision === 'number' ? rawRevision : undefined;
                const rawWritable = safeProperty(rawState, 'writable');
                const writable = !(rawWritable === false);
                const mutateFn = safeProperty(form, 'mutate');
                const canMutate = typeof mutateFn === 'function';
                const nextNormalized = rawState
                    ? normalizeDraftFromSnapshot(rawState)
                    : undefined;
                const initial = nextNormalized ?? normalizeDraftFromSnapshot(undefined);
                const snapshotKey = rawState && nextNormalized
                    ? [
                        status,
                        String(revision),
                        JSON.stringify(FIELDS.map((field) => nextNormalized.draft[field.name])),
                    ].join('|')
                    : '';
                const draftState = React.useState(initial.draft);
                const draft = draftState[0];
                const setDraft = draftState[1];
                const baselineState = React.useState(initial.baseline);
                const baseline = baselineState[0];
                const setBaseline = baselineState[1];
                const hydratedKeyState = React.useState(snapshotKey);
                const hydratedKey = hydratedKeyState[0];
                const setHydratedKey = hydratedKeyState[1];
                const savingState = React.useState(false);
                const saving = savingState[0];
                const setSaving = savingState[1];
                const noticeState = React.useState('');
                const notice = noticeState[0];
                const setNotice = noticeState[1];
                const errorState = React.useState('');
                const mutationError = errorState[0];
                const setMutationError = errorState[1];
                const hydrationPending = !!rawState && snapshotKey !== hydratedKey;
                const effectiveDraft = hydrationPending && nextNormalized ? nextNormalized.draft : draft;
                const effectiveBaseline = hydrationPending && nextNormalized ? nextNormalized.baseline : baseline;
                React.useEffect(() => {
                    if (!rawState)
                        return;
                    const next = normalizeDraftFromSnapshot(rawState);
                    setDraft((previous) => (sameDraft(previous, next.draft) ? previous : next.draft));
                    setBaseline((previous) => (sameDraft(previous, next.baseline) ? previous : next.baseline));
                    setHydratedKey(snapshotKey);
                }, [snapshotKey]);
                function makeRoot(children) {
                    return h('div', { className: 'dsh-omnara-config', 'data-plugin': 'dsh-omnara' }, h('style', null, CSS), ...children);
                }
                if (view === 'summary') {
                    return h('div', { className: 'dsh-omnara-config-summary', 'data-plugin': 'dsh-omnara' }, h('style', null, CSS), h('span', null, translate(t, 'summary')));
                }
                function renderDiagnostic(entry) {
                    if (!entry)
                        return null;
                    let text = '';
                    if (entry.kind === 'schemaDecodeFailed') {
                        text = translate(t, 'diagnostic.schemaDecodeFailed', { ns: entry.ns });
                    }
                    else if (entry.kind === 'namespaceMismatch') {
                        text = translate(t, 'diagnostic.namespaceMismatch', {
                            expected: entry.expected,
                            found: entry.found,
                        });
                    }
                    if (text.length === 0)
                        return null;
                    return h('p', { role: 'status', className: 'dsh-omnara-note dsh-omnara-diagnostic' }, text);
                }
                function earlyState(key) {
                    const children = [
                        h('p', { role: 'status', className: 'dsh-omnara-note' }, translate(t, key)),
                    ];
                    const diagnosticNode = renderDiagnostic(diagnostic);
                    if (diagnosticNode)
                        children.push(diagnosticNode);
                    return makeRoot(children);
                }
                if (!form || !rawState)
                    return earlyState('formUnavailable');
                if (status === 'loading')
                    return earlyState('loading');
                if (status === 'unavailable')
                    return earlyState('unavailable');
                const readOnly = !writable;
                const userOverrides = readObject(safeProperty(rawState, 'user'));
                const invalidIssues = {};
                let hasInvalid = false;
                for (let index = 0; index < FIELDS.length; index += 1) {
                    const field = FIELDS[index];
                    if (!field)
                        continue;
                    const issue = integerIssue(field, effectiveDraft[field.name]);
                    if (issue) {
                        invalidIssues[field.name] = { kind: 'integer', min: issue.min, max: issue.max };
                        hasInvalid = true;
                        continue;
                    }
                    if (urlIssue(field, effectiveDraft[field.name], effectiveBaseline[field.name])) {
                        invalidIssues[field.name] = { kind: 'url' };
                        hasInvalid = true;
                    }
                }
                const dirtyOps = hasInvalid ? [] : buildDirtyOps(effectiveDraft, effectiveBaseline);
                const canSave = !readOnly && !saving && !hasInvalid && dirtyOps.length > 0 && canMutate;
                function mutateForm(ops, onAccepted) {
                    if (!canMutate || !form) {
                        return Promise.resolve();
                    }
                    setSaving(true);
                    setNotice('');
                    setMutationError('');
                    return (async () => {
                        try {
                            const mutateCallable = mutateFn;
                            const result = revision === undefined
                                ? mutateCallable.call(form, ops)
                                : mutateCallable.call(form, ops, revision);
                            const accepted = await result;
                            if (accepted === true) {
                                onAccepted();
                                setNotice(translate(t, 'status.saved'));
                            }
                            else {
                                setMutationError(translate(t, 'error.conflict'));
                            }
                        }
                        catch {
                            setMutationError(translate(t, 'error.saveFailed'));
                        }
                        finally {
                            setSaving(false);
                        }
                    })();
                }
                function setField(field, value) {
                    if (readOnly || saving)
                        return;
                    setDraft((previous) => ({ ...previous, [field.name]: value }));
                    setNotice('');
                    setMutationError('');
                }
                function handleSwitch(field) {
                    if (readOnly || saving)
                        return;
                    const current = effectiveDraft[field.name] === true;
                    setField(field, !current);
                }
                function handleValueChange(field, event) {
                    setField(field, readEventValue(event));
                }
                function handleSave() {
                    if (!canSave)
                        return Promise.resolve();
                    const ops = buildDirtyOps(effectiveDraft, effectiveBaseline);
                    if (ops.length === 0)
                        return Promise.resolve();
                    return mutateForm(ops, () => {
                        const accepted = applyAcceptedValues(effectiveDraft, ops);
                        setDraft(accepted);
                        setBaseline(accepted);
                    });
                }
                function handleReset(field) {
                    if (readOnly || saving || !canMutate)
                        return Promise.resolve();
                    return mutateForm([{ op: 'unset', path: [field.name] }], () => {
                        const value = defaultDraftValue(field);
                        setDraft((previous) => ({ ...previous, [field.name]: value }));
                        setBaseline((previous) => ({ ...previous, [field.name]: value }));
                    });
                }
                function renderRow(field) {
                    const id = 'dsh-omnara-' + field.name;
                    const labelText = translate(t, 'field.' + field.name + '.label');
                    const hintText = translate(t, 'field.' + field.name + '.hint');
                    const issue = invalidIssues[field.name];
                    const disabled = readOnly || saving;
                    const value = effectiveDraft[field.name];
                    let control;
                    if (field.kind === 'boolean') {
                        const checked = value === true;
                        control = h('button', {
                            key: field.name + '-control',
                            type: 'button',
                            id,
                            role: 'switch',
                            className: 'dsh-omnara-switch',
                            'aria-checked': checked,
                            disabled,
                            onClick: () => handleSwitch(field),
                        }, translate(t, checked ? 'switch.on' : 'switch.off'));
                    }
                    else if (field.kind === 'select') {
                        const options = [];
                        for (let index = 0; index < PERMISSION_MODES.length; index += 1) {
                            const mode = PERMISSION_MODES[index];
                            if (mode === undefined)
                                continue;
                            options.push(h('option', { key: mode, value: mode }, translate(t, 'permissionMode.' + mode)));
                        }
                        control = h('select', {
                            key: field.name + '-control',
                            id,
                            value: typeof value === 'string' ? value : String(field.defaultValue),
                            disabled,
                            'aria-invalid': issue ? true : undefined,
                            onChange: (event) => handleValueChange(field, event),
                        }, ...options);
                    }
                    else if (field.kind === 'string') {
                        control = h('input', {
                            key: field.name + '-control',
                            type: 'text',
                            id,
                            value: typeof value === 'string' ? value : '',
                            placeholder: translate(t, field.format === 'https-url' ? 'placeholder.url' : 'placeholder.optional'),
                            disabled,
                            'aria-invalid': issue ? true : undefined,
                            onChange: (event) => handleValueChange(field, event),
                        });
                    }
                    else {
                        control = h('input', {
                            key: field.name + '-control',
                            type: 'text',
                            id,
                            inputMode: 'numeric',
                            value: typeof value === 'string' ? value : String(field.defaultValue),
                            disabled,
                            'aria-invalid': issue ? true : undefined,
                            onChange: (event) => handleValueChange(field, event),
                        });
                    }
                    const errorNode = issue
                        ? h('p', {
                            role: 'alert',
                            className: 'dsh-omnara-error',
                            id: id + '-error',
                        }, issue.kind === 'url'
                            ? translate(t, 'error.url', { label: labelText })
                            : translate(t, 'error.integer', {
                                label: labelText,
                                min: issue.min,
                                max: issue.max,
                            }))
                        : null;
                    const overridden = hasOwn(userOverrides, field.name);
                    const optionalNonEmpty = field.kind === 'string' &&
                        typeof value === 'string' &&
                        value.trim().length > 0;
                    const showReset = overridden || optionalNonEmpty;
                    const resetNode = showReset
                        ? h('button', {
                            key: field.name + '-reset',
                            type: 'button',
                            className: 'dsh-omnara-button dsh-omnara-reset',
                            'data-action': 'reset',
                            'data-reset-for': field.name,
                            disabled: disabled || !canMutate,
                            onClick: () => handleReset(field),
                        }, translate(t, 'action.reset'))
                        : null;
                    const hintClassName = field.name === 'allowArchiveWithoutAsk'
                        ? 'dsh-omnara-hint dsh-omnara-warning'
                        : 'dsh-omnara-hint';
                    return h('div', {
                        key: field.name,
                        className: 'dsh-omnara-row',
                        'data-field': field.name,
                    }, h('label', { className: 'dsh-omnara-label', htmlFor: id }, labelText), h('div', { className: 'dsh-omnara-control' }, control, h('p', { className: hintClassName }, hintText), errorNode, resetNode));
                }
                const coreRows = [];
                const advancedRows = [];
                for (let index = 0; index < FIELDS.length; index += 1) {
                    const field = FIELDS[index];
                    if (!field)
                        continue;
                    if (field.advanced)
                        advancedRows.push(renderRow(field));
                    else
                        coreRows.push(renderRow(field));
                }
                const noteNodes = [];
                if (readOnly) {
                    noteNodes.push(h('p', { role: 'status', className: 'dsh-omnara-note' }, translate(t, 'readOnly')));
                }
                const feedbackNodes = [];
                if (mutationError.length > 0) {
                    feedbackNodes.push(h('p', { role: 'alert', className: 'dsh-omnara-error' }, mutationError));
                }
                if (notice.length > 0) {
                    feedbackNodes.push(h('p', { role: 'status', className: 'dsh-omnara-success' }, notice));
                }
                const saveNode = h('button', {
                    type: 'button',
                    className: 'dsh-omnara-button',
                    'data-action': 'save',
                    disabled: !canSave,
                    onClick: () => handleSave(),
                }, translate(t, saving ? 'action.saving' : 'action.save'));
                return makeRoot([
                    h('h2', null, translate(t, 'title')),
                    h('section', { 'data-section': 'core' }, h('h3', null, translate(t, 'section.core')), ...coreRows),
                    h('section', { 'data-section': 'advanced' }, h('h3', null, translate(t, 'section.advanced')), h('details', null, h('summary', null, translate(t, 'advanced')), ...advancedRows)),
                    ...noteNodes,
                    ...feedbackNodes,
                    h('div', { className: 'dsh-omnara-actions' }, saveNode),
                ]);
            }
            function RowConfigPage(props) {
                const safeProps = props ? props : {};
                const form = safeProps.form;
                const diagnostic = inspectNamespaceDiagnostic(safeProperty(activeCtx, 'configForms'), NS, readFormStatus(form));
                return ConfigurePage({
                    view: safeProps.view,
                    form,
                    t: safeProps.t,
                    diagnostic,
                });
            }
            function BundleConfigPage(props) {
                const safeProps = props ? props : {};
                const suppliedForm = safeProps.form ? safeProps.form : undefined;
                const wantController = !suppliedForm && safeProps.view !== 'summary';
                const controller = wantController ? resolveConfigFormController() : undefined;
                const storedState = React.useState(() => ({
                    controller,
                    snapshot: readControllerSnapshot(controller),
                }));
                const stored = storedState[0];
                const setStored = storedState[1];
                const effectiveSnapshot = stored.controller === controller
                    ? stored.snapshot
                    : readControllerSnapshot(controller);
                React.useEffect(() => {
                    if (!controller)
                        return undefined;
                    setStored({ controller, snapshot: readControllerSnapshot(controller) });
                    const subscribe = safeProperty(controller, 'subscribe');
                    if (typeof subscribe !== 'function')
                        return undefined;
                    let unsubscribe;
                    try {
                        unsubscribe = subscribe.call(controller, () => {
                            setStored({ controller, snapshot: readControllerSnapshot(controller) });
                        });
                    }
                    catch {
                        return undefined;
                    }
                    return () => {
                        if (typeof unsubscribe === 'function')
                            unsubscribe();
                        else {
                            const dispose = safeProperty(unsubscribe, 'dispose');
                            if (typeof dispose === 'function')
                                dispose.call(unsubscribe);
                        }
                    };
                }, [controller]);
                const rawSnapshotStatus = safeProperty(effectiveSnapshot, 'status');
                const snapshotStatus = typeof rawSnapshotStatus === 'string' ? rawSnapshotStatus : undefined;
                const diagnostic = inspectNamespaceDiagnostic(safeProperty(activeCtx, 'configForms'), NS, snapshotStatus);
                let form;
                if (suppliedForm) {
                    form = suppliedForm;
                }
                else if (controller && effectiveSnapshot) {
                    const target = controller;
                    const callable = safeProperty(target, 'mutate');
                    if (typeof callable === 'function') {
                        form = {
                            state: effectiveSnapshot,
                            mutate: (ops, expectedRevision) => expectedRevision === undefined
                                ? callable.call(target, ops)
                                : callable.call(target, ops, expectedRevision),
                        };
                    }
                    else {
                        form = { state: effectiveSnapshot };
                    }
                }
                return ConfigurePage({
                    view: safeProps.view,
                    form,
                    t: safeProps.t,
                    diagnostic,
                });
            }
            function apply(ctx) {
                if (!ctx)
                    return;
                activeCtx = ctx;
                function run(fn, label) {
                    if (typeof ctx.effect === 'function')
                        return ctx.effect(fn, label);
                    return fn();
                }
                run(() => {
                    if (ctx.locale && typeof ctx.locale.register === 'function') {
                        return ctx.locale.register(NS, DICTIONARIES);
                    }
                    return undefined;
                }, 'dsh-omnara: dictionaries');
                run(() => {
                    if (ctx.slots && typeof ctx.slots.inject === 'function') {
                        return ctx.slots.inject('plugins.row.config', () => {
                            if (ctx.slots && typeof ctx.slots.register === 'function') {
                                return ctx.slots.register({
                                    name: 'plugins.row.config',
                                    key: 'dsh-omnara#dsh-omnara',
                                    locale: NS,
                                }, RowConfigPage);
                            }
                            return undefined;
                        });
                    }
                    return undefined;
                }, 'dsh-omnara: configure page');
                run(() => {
                    if (ctx.slots && typeof ctx.slots.inject === 'function') {
                        return ctx.slots.inject('plugins.bundle.config', () => {
                            if (ctx.slots && typeof ctx.slots.register === 'function') {
                                const disposer = ctx.slots.register({
                                    name: 'plugins.bundle.config',
                                    key: NS,
                                    locale: NS,
                                }, BundleConfigPage);
                                if (typeof disposer !== 'function')
                                    return disposer;
                                const original = disposer;
                                return function (...args) {
                                    if (activeCtx === ctx)
                                        activeCtx = undefined;
                                    return original.apply(this, args);
                                };
                            }
                            return undefined;
                        });
                    }
                    return undefined;
                }, 'dsh-omnara: bundle configure page');
            }
            return { apply, inject: ['slots', 'locale', 'configForms'] };
        },
    });
})();
//# sourceMappingURL=client.js.map