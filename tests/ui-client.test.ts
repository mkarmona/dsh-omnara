import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..');
const srcClientPath = join(repoRoot, 'src/ui/client.ts');
const distClientPath = join(repoRoot, 'dist/ui/client.js');

const CORE_FIELDS = [
  'allowArchiveWithoutAsk',
  'permissionMode',
  'defaultOrgId',
  'defaultProjectId',
  'streamDeltas',
] as const;
const ADVANCED_FIELDS = [
  'maxEventsPerRead',
  'defaultWaitTimeoutMs',
  'notifyDebounceMs',
  'maxAutoWakesPerHour',
] as const;
const ALL_FIELDS = [...CORE_FIELDS, ...ADVANCED_FIELDS] as const;

type FakeElement = {
  type: unknown;
  props: Record<string, any>;
  children: Array<FakeElement | string>;
};

interface MiniMount {
  readonly tree: FakeElement | string;
  render: (props?: Record<string, any>) => FakeElement | string;
  rerender: (props?: Record<string, any>) => FakeElement | string;
  unmount: () => void;
}

interface HookSlot {
  kind: 'state' | 'effect';
  value?: unknown;
  deps?: readonly unknown[];
  cleanup?: unknown;
}

function createMiniReact() {
  type MountState = {
    hooks: HookSlot[];
    cursor: number;
    props: Record<string, any>;
    tree: FakeElement | string;
  };
  let active: MountState | null = null;
  let pendingEffects: Array<() => void> = [];
  let needsRerender = false;

  function createElement(
    type: unknown,
    props?: Record<string, any> | null,
    ...children: unknown[]
  ): FakeElement {
    const flat: Array<FakeElement | string> = [];
    const push = (child: unknown): void => {
      if (Array.isArray(child)) {
        child.forEach(push);
        return;
      }
      if (child === null || child === undefined || typeof child === 'boolean') return;
      if (typeof child === 'string' || typeof child === 'number') {
        flat.push(String(child));
        return;
      }
      if (typeof child === 'object') flat.push(child as FakeElement);
    };
    children.forEach(push);
    return { type, props: { ...(props ?? {}) }, children: flat };
  }

  function useState<T>(initial: T | (() => T)): [T, (next: T | ((prev: T) => T)) => void] {
    const mount = active;
    if (!mount) throw new Error('useState called outside render');
    const index = mount.cursor++;
    let slot = mount.hooks[index];
    if (!slot) {
      slot = {
        kind: 'state',
        value: typeof initial === 'function' ? (initial as () => T)() : initial,
      };
      mount.hooks[index] = slot;
    }
    const stateSlot = slot;
    const setState = (next: T | ((prev: T) => T)): void => {
      const value =
        typeof next === 'function' ? (next as (prev: T) => T)(stateSlot.value as T) : next;
      if (!Object.is(stateSlot.value, value)) {
        stateSlot.value = value;
        needsRerender = true;
      }
    };
    return [stateSlot.value as T, setState];
  }

  function useEffect(effect: () => void | (() => void), deps?: readonly unknown[]): void {
    const mount = active;
    if (!mount) throw new Error('useEffect called outside render');
    const index = mount.cursor++;
    const prev = mount.hooks[index];
    let changed = !prev || prev.kind !== 'effect';
    if (!changed && prev && prev.kind === 'effect') {
      if (deps === undefined || prev.deps === undefined) {
        changed = true;
      } else if (deps.length !== prev.deps.length) {
        changed = true;
      } else {
        changed = deps.some((dep, idx) => !Object.is(dep, prev.deps?.[idx]));
      }
    }
    if (!changed) return;
    const slot: HookSlot = { kind: 'effect', deps, cleanup: prev?.cleanup };
    mount.hooks[index] = slot;
    pendingEffects.push(() => {
      if (typeof slot.cleanup === 'function') (slot.cleanup as () => void)();
      const cleanup = effect();
      slot.cleanup = cleanup;
    });
  }

  function mount(
    component: (props: Record<string, any>) => FakeElement | string,
    initialProps: Record<string, any>,
  ): MiniMount {
    const state: MountState = {
      hooks: [],
      cursor: 0,
      props: initialProps,
      tree: '',
    };
    const render = (nextProps?: Record<string, any>): FakeElement | string => {
      if (nextProps !== undefined) state.props = nextProps;
      let guard = 0;
      do {
        needsRerender = false;
        active = state;
        state.cursor = 0;
        state.tree = component(state.props);
        const effects = pendingEffects;
        pendingEffects = [];
        for (const runEffect of effects) runEffect();
        guard += 1;
        if (guard > 50) throw new Error('render loop detected');
      } while (needsRerender);
      active = null;
      return state.tree;
    };
    render();
    return {
      get tree() {
        return state.tree;
      },
      render,
      rerender: render,
      unmount() {
        active = state;
        for (const hook of state.hooks) {
          if (hook?.kind === 'effect' && typeof hook.cleanup === 'function') {
            (hook.cleanup as () => void)();
          }
        }
        active = null;
      },
    };
  }

  return { React: { createElement, useState, useEffect }, mount };
}

type MiniReact = ReturnType<typeof createMiniReact>;

function ensureBuiltUi(): void {
  if (existsSync(distClientPath)) return;
  const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
  execFileSync(npm, ['run', 'build'], { cwd: repoRoot, encoding: 'utf8' });
}

function isElement(node: unknown): node is FakeElement {
  return (
    typeof node === 'object' &&
    node !== null &&
    'type' in node &&
    'props' in node &&
    'children' in node
  );
}

function asElement(node: FakeElement | string, label = 'tree root'): FakeElement {
  if (typeof node === 'string') throw new Error(`${label} is text, not an element`);
  return node;
}

function walk(node: FakeElement | string, visit: (el: FakeElement) => void): void {
  if (typeof node === 'string' || !isElement(node)) return;
  visit(node);
  for (const child of node.children) walk(child, visit);
}

function findAll(
  root: FakeElement | string,
  predicate: (el: FakeElement) => boolean,
): FakeElement[] {
  const out: FakeElement[] = [];
  walk(root, (el) => {
    if (predicate(el)) out.push(el);
  });
  return out;
}

function firstElement(items: FakeElement[], label: string): FakeElement {
  const found = items[0];
  if (!found) throw new Error(`missing ${label}`);
  return found;
}

function textOf(node: FakeElement | string | null | undefined): string {
  if (typeof node === 'string') return node;
  if (!node || !isElement(node)) return '';
  return node.children.map((child) => textOf(child)).join(' ');
}

function fieldRow(tree: FakeElement | string, field: string): FakeElement {
  return firstElement(
    findAll(tree, (el) => el.props['data-field'] === field),
    `row data-field=${field}`,
  );
}

function controlFor(tree: FakeElement | string, field: string): FakeElement {
  const row = fieldRow(tree, field);
  return firstElement(
    findAll(row, (el) => el.props.id === `dsh-omnara-${field}`),
    `control dsh-omnara-${field}`,
  );
}

function resetButtons(view: MiniMount, field: string): FakeElement[] {
  return findAll(
    fieldRow(view.tree, field),
    (el) => el.props['data-action'] === 'reset',
  );
}

function saveButton(view: MiniMount): FakeElement {
  return firstElement(
    findAll(view.tree, (el) => el.props['data-action'] === 'save'),
    'save button',
  );
}

function editField(view: MiniMount, field: string, value: string): void {
  const control = controlFor(view.tree, field);
  const onChange = control.props.onChange;
  expect(typeof onChange).toBe('function');
  onChange({ target: { value } });
  view.render();
}

function toggleSwitch(view: MiniMount, field: string): void {
  const control = controlFor(view.tree, field);
  expect(control.props.role).toBe('switch');
  const result = control.props.onClick({ preventDefault() {} });
  if (result && typeof result.then === 'function') {
    throw new Error('switch click should be synchronous');
  }
  view.render();
}

async function clickSave(view: MiniMount): Promise<void> {
  const button = saveButton(view);
  const result = button.props.onClick({ preventDefault() {} });
  if (result && typeof result.then === 'function') await result;
  view.render();
}

async function clickReset(view: MiniMount, field: string): Promise<void> {
  const button = firstElement(resetButtons(view, field), `reset button for ${field}`);
  expect(button.props.disabled).not.toBe(true);
  const result = button.props.onClick({ preventDefault() {} });
  if (result && typeof result.then === 'function') await result;
  view.render();
}

interface PageOptions {
  value?: unknown;
  user?: unknown;
  base?: unknown;
  status?: string;
  revision?: number;
  includeRevision?: boolean;
  writable?: boolean;
  mutate?: any;
  t?: any;
  omitState?: boolean;
}

function makePageProps(options: PageOptions): Record<string, any> {
  const mutate = options.mutate ?? vi.fn((..._args: any[]) => Promise.resolve(true));
  const state: Record<string, any> = {
    status: options.status ?? 'ready',
    value: options.value,
    base: options.base,
    user: options.user,
    writable: options.writable ?? true,
  };
  if (options.includeRevision !== false) state.revision = options.revision ?? 12;
  const form = options.omitState ? { mutate } : { state, mutate };
  return { view: 'page', form, t: options.t };
}

let miniReact!: MiniReact;
let capturedRegistration: any;
let moduleExports: any;
let capturedComponent: (props: Record<string, any>) => FakeElement | string;
let capturedDictionaries: Record<'en' | 'es' | 'zh', Record<string, string>> = { en: {}, es: {}, zh: {} };
let localeRegisterSpy: any;
let slotsInjectSpy: any;
let slotsRegisterSpy: any;
let effectSpy: any;
const applyRecords: {
  effectLabels: Array<string | undefined>;
  localeRegisters: Array<{ namespace: string; dictionaries: any }>;
  slotInjects: string[];
  slotRegisters: Array<{ options: any; component: any }>;
} = {
  effectLabels: [],
  localeRegisters: [],
  slotInjects: [],
  slotRegisters: [],
};

function mountPage(options: PageOptions = {}): { view: MiniMount; mutate: any } {
  const mutate = options.mutate ?? vi.fn((..._args: any[]) => Promise.resolve(true));
  const props = makePageProps({ ...options, mutate });
  return { view: miniReact.mount(capturedComponent, props), mutate };
}

beforeAll(async () => {
  ensureBuiltUi();
  miniReact = createMiniReact();
  (globalThis as any).window = {
    __ModuleLoader__: {
      load: (reg: unknown) => {
        capturedRegistration = reg;
      },
    },
  };
  // @ts-ignore -- dist/ui/client.js is emitted by `npm run build` before tests; tsc --noEmit may run on a clean tree.
  await import('../dist/ui/client.js');
  expect(capturedRegistration).toBeDefined();

  const fakeRequire = (specifier: string): unknown => {
    if (specifier !== 'react') throw new Error(`unexpected require: ${specifier}`);
    return miniReact.React;
  };
  moduleExports = capturedRegistration.factory(fakeRequire);

  localeRegisterSpy = vi.fn((namespace: string, dictionaries: unknown) => {
    applyRecords.localeRegisters.push({ namespace, dictionaries });
    return () => undefined;
  });
  slotsInjectSpy = vi.fn((name: string, invoke: () => unknown) => {
    applyRecords.slotInjects.push(name);
    return invoke();
  });
  slotsRegisterSpy = vi.fn((options: unknown, component: unknown) => {
    applyRecords.slotRegisters.push({ options, component });
    return () => undefined;
  });
  effectSpy = vi.fn((fn: () => unknown, label?: string) => {
    applyRecords.effectLabels.push(label);
    return fn();
  });
  const ctx = {
    effect: effectSpy,
    locale: { register: localeRegisterSpy, bind: vi.fn() },
    slots: { inject: slotsInjectSpy, register: slotsRegisterSpy },
  };
  moduleExports.apply(ctx);
  capturedComponent = slotsRegisterSpy.mock.calls[0]?.[1];
  capturedDictionaries = localeRegisterSpy.mock.calls[0]?.[1] as Record<'en' | 'es' | 'zh', Record<string, string>>;
});

afterAll(() => {
  delete (globalThis as any).window;
});

describe('browser module registration contract', () => {
  it('registers a classic-script module loader entry for dsh-omnara using only react', () => {
    expect(capturedRegistration).toBeDefined();
    expect(capturedRegistration.id).toBe('dsh-omnara');
    expect(typeof capturedRegistration.factory).toBe('function');
    expect(moduleExports.inject).toEqual(['slots', 'locale']);
    expect(typeof moduleExports.apply).toBe('function');
    expect(Object.keys(moduleExports).sort()).toEqual(['apply', 'inject']);
    expect(moduleExports.Config).toBeUndefined();

    const badRequire = (specifier: string): unknown => {
      if (specifier !== 'react') throw new Error(`unexpected require: ${specifier}`);
      return miniReact.React;
    };
    expect(() => badRequire('node:fs')).toThrow(/unexpected require: node:fs/);
    expect(() => capturedRegistration.factory(badRequire)).not.toThrow();
  });

  it('registers en/es/zh dictionaries and the plugins.row.config slot through ctx.effect', () => {
    expect(applyRecords.effectLabels).toEqual([
      'dsh-omnara: dictionaries',
      'dsh-omnara: configure page',
    ]);

    expect(applyRecords.localeRegisters).toHaveLength(1);
    expect(applyRecords.localeRegisters[0]?.namespace).toBe('dsh-omnara');
    expect(capturedDictionaries).toBeDefined();
    expect(Object.keys(capturedDictionaries).sort()).toEqual(['en', 'es', 'zh']);

    const enKeys = Object.keys(capturedDictionaries.en).sort();
    expect(enKeys.length).toBeGreaterThan(0);
    for (const code of ['en', 'es', 'zh'] as const) {
      const dict = capturedDictionaries[code];
      expect(Object.keys(dict).sort(), `${code} key set`).toEqual(enKeys);
      for (const key of enKeys) {
        const value = dict[key];
        expect(typeof value, `${code}.${key} type`).toBe('string');
        expect((value ?? '').trim().length, `${code}.${key} non-empty`).toBeGreaterThan(0);
      }
    }
    for (const code of ['es', 'zh'] as const) {
      const template = capturedDictionaries[code]['error.integer'] ?? '';
      for (const placeholder of ['{label}', '{min}', '{max}'] as const) {
        expect(template, `${code}.error.integer must keep ${placeholder}`).toContain(placeholder);
      }
    }
    expect(capturedDictionaries.en['placeholder.optional']).toBe('Leave blank for auto-select');
    expect(capturedDictionaries.es['placeholder.optional']).not.toBe(
      capturedDictionaries.en['placeholder.optional'],
    );
    expect(capturedDictionaries.zh['placeholder.optional']).not.toBe(
      capturedDictionaries.en['placeholder.optional'],
    );

    for (const code of ['en', 'es', 'zh'] as const) {
      const joined = Object.values(capturedDictionaries[code]).join('\n');
      for (const token of [
        '@omnara/sdk@0.1.67',
        'omnara_archive_agent',
        'ask-destructive',
        'allowArchiveWithoutAsk',
        'permissionMode',
        'defaultOrgId',
        'defaultProjectId',
        'streamDeltas',
        'maxEventsPerRead',
        'defaultWaitTimeoutMs',
        'notifyDebounceMs',
        'maxAutoWakesPerHour',
      ]) {
        expect(joined, `${code} keeps technical token ${token}`).toContain(token);
      }
      for (const numberText of ['500', '120000', '60000', '1000', '50', '30000', '1500', '30']) {
        expect(joined, `${code} keeps numeric value ${numberText}`).toContain(numberText);
      }
    }

    expect(applyRecords.slotInjects).toEqual(['plugins.row.config']);
    expect(applyRecords.slotRegisters).toHaveLength(1);
    expect(applyRecords.slotRegisters[0]?.options).toEqual({
      name: 'plugins.row.config',
      key: 'dsh-omnara#dsh-omnara',
      locale: 'dsh-omnara',
    });
    expect(typeof applyRecords.slotRegisters[0]?.component).toBe('function');
    expect(typeof capturedComponent).toBe('function');
  });

  it('runs apply directly without ctx.effect for minimal contexts', () => {
    const locale = { register: vi.fn() };
    const slots = {
      inject: vi.fn((_name: string, invoke: () => unknown) => invoke()),
      register: vi.fn(),
    };
    expect(() => moduleExports.apply({ locale, slots })).not.toThrow();
    expect(locale.register).toHaveBeenCalledTimes(1);
    expect(locale.register.mock.calls[0]?.[0]).toBe('dsh-omnara');
    expect(slots.inject).toHaveBeenCalledWith('plugins.row.config', expect.any(Function));
    expect(slots.register).toHaveBeenCalledWith(
      {
        name: 'plugins.row.config',
        key: 'dsh-omnara#dsh-omnara',
        locale: 'dsh-omnara',
      },
      capturedComponent,
    );
  });
});

describe('Configure page hydration and markup', () => {
  it('hydrates all 9 fields with current values, core rows outside details, and advanced rows inside details', () => {
    const { view } = mountPage({
      value: {
        allowArchiveWithoutAsk: true,
        permissionMode: 'ask-mutating',
        defaultOrgId: 'org_x',
        defaultProjectId: 'proj_y',
        streamDeltas: true,
        maxEventsPerRead: 250,
        defaultWaitTimeoutMs: 90000,
        notifyDebounceMs: 0,
        maxAutoWakesPerHour: 7,
      },
      user: {},
      revision: 9,
    });
    const root = asElement(view.tree);
    expect(root.type).toBe('div');
    expect(findAll(root, (el) => el.type === 'style')).toHaveLength(1);
    expect(textOf(firstElement(findAll(root, (el) => el.type === 'style'), 'style'))).toContain(
      '--dsw-alias-',
    );

    const rowFields = findAll(
      root,
      (el) => typeof el.props['data-field'] === 'string',
    ).map((el) => el.props['data-field'] as string);
    expect(rowFields).toEqual([...ALL_FIELDS]);

    const details = firstElement(findAll(root, (el) => el.type === 'details'), 'details');
    const summary = firstElement(
      findAll(details, (el) => el.type === 'summary'),
      'details summary',
    );
    expect(textOf(summary)).toContain('Advanced');
    for (const field of CORE_FIELDS) {
      expect(findAll(details, (el) => el.props['data-field'] === field), `${field} outside details`).toHaveLength(0);
    }
    for (const field of ADVANCED_FIELDS) {
      expect(findAll(details, (el) => el.props['data-field'] === field), `${field} inside details`).toHaveLength(1);
    }

    for (const field of ALL_FIELDS) {
      const row = fieldRow(root, field);
      const label = firstElement(findAll(row, (el) => el.type === 'label'), `label ${field}`);
      expect(label.props.htmlFor).toBe(`dsh-omnara-${field}`);
      expect(textOf(label).trim().length).toBeGreaterThan(0);
      const control = controlFor(root, field);
      expect(control.props.id).toBe(`dsh-omnara-${field}`);
      const hints = findAll(
        row,
        (el) => typeof el.props.className === 'string' && el.props.className.includes('dsh-omnara-hint'),
      );
      expect(hints.length, `${field} hint`).toBeGreaterThan(0);
    }

    for (const field of ['allowArchiveWithoutAsk', 'streamDeltas'] as const) {
      const control = controlFor(root, field);
      expect(control.type).toBe('button');
      expect(control.props.type).toBe('button');
      expect(control.props.role).toBe('switch');
      expect(control.props['aria-checked']).toBe(true);
    }

    const select = controlFor(root, 'permissionMode');
    expect(select.type).toBe('select');
    expect(select.props.value).toBe('ask-mutating');
    const options = findAll(select, (el) => el.type === 'option');
    expect(options.map((option) => option.props.value)).toEqual([
      'ask-destructive',
      'ask-mutating',
      'ask-all',
      'allow-all',
    ]);
    for (const option of options) expect(textOf(option).trim().length).toBeGreaterThan(0);

    expect(controlFor(root, 'defaultOrgId').props.value).toBe('org_x');
    expect(controlFor(root, 'defaultProjectId').props.value).toBe('proj_y');
    expect(controlFor(root, 'maxEventsPerRead').props.value).toBe('250');
    expect(controlFor(root, 'defaultWaitTimeoutMs').props.value).toBe('90000');
    expect(controlFor(root, 'notifyDebounceMs').props.value).toBe('0');
    expect(controlFor(root, 'maxAutoWakesPerHour').props.value).toBe('7');
    expect(controlFor(root, 'defaultOrgId').props.placeholder).toBe('Leave blank for auto-select');
  });

  it('falls back to schema defaults for missing, null, undefined, wrong-typed, or malformed snapshot values', () => {
    const malformedContainers: unknown[] = [
      undefined,
      null,
      '',
      '   ',
      7,
      true,
      [],
      {},
    ];
    for (const value of malformedContainers) {
      const { view } = mountPage({ value, user: null, revision: 1 });
      const root = asElement(view.tree);
      expect(controlFor(root, 'allowArchiveWithoutAsk').props['aria-checked']).toBe(false);
      expect(controlFor(root, 'permissionMode').props.value).toBe('ask-destructive');
      expect(controlFor(root, 'defaultOrgId').props.value).toBe('');
      expect(controlFor(root, 'defaultProjectId').props.value).toBe('');
      expect(controlFor(root, 'streamDeltas').props['aria-checked']).toBe(false);
      expect(controlFor(root, 'maxEventsPerRead').props.value).toBe('50');
      expect(controlFor(root, 'defaultWaitTimeoutMs').props.value).toBe('30000');
      expect(controlFor(root, 'notifyDebounceMs').props.value).toBe('1500');
      expect(controlFor(root, 'maxAutoWakesPerHour').props.value).toBe('30');
    }

    const { view } = mountPage({
      value: {
        allowArchiveWithoutAsk: 'true',
        permissionMode: 'bogus',
        defaultOrgId: 123,
        defaultProjectId: null,
        streamDeltas: 1,
        maxEventsPerRead: '999',
        defaultWaitTimeoutMs: null,
        notifyDebounceMs: '999',
        maxAutoWakesPerHour: undefined,
      },
      user: 'not-an-object',
      revision: 1,
    });
    const root = asElement(view.tree);
    expect(controlFor(root, 'allowArchiveWithoutAsk').props['aria-checked']).toBe(false);
    expect(controlFor(root, 'permissionMode').props.value).toBe('ask-destructive');
    expect(controlFor(root, 'defaultOrgId').props.value).toBe('');
    expect(controlFor(root, 'defaultProjectId').props.value).toBe('');
    expect(controlFor(root, 'streamDeltas').props['aria-checked']).toBe(false);
    expect(controlFor(root, 'maxEventsPerRead').props.value).toBe('50');
    expect(controlFor(root, 'defaultWaitTimeoutMs').props.value).toBe('30000');
    expect(controlFor(root, 'notifyDebounceMs').props.value).toBe('1500');
    expect(controlFor(root, 'maxAutoWakesPerHour').props.value).toBe('30');
  });

  it('uses props.t when provided and falls back to English for missing/empty/key results', () => {
    const customT = (key: string): string =>
      key === 'field.maxEventsPerRead.label' ? 'Custom max events label' : key;
    const custom = mountPage({
      value: {},
      t: customT,
    });
    const customRoot = asElement(custom.view.tree);
    expect(
      textOf(fieldRow(customRoot, 'maxEventsPerRead')),
    ).toContain('Custom max events label');

    const spanishT = (key: string): string => capturedDictionaries.es[key] ?? key;
    const spanish = mountPage({
      value: {},
      t: spanishT,
    });
    const spanishRoot = asElement(spanish.view.tree);
    expect(textOf(fieldRow(spanishRoot, 'defaultOrgId'))).toContain(
      capturedDictionaries.es['field.defaultOrgId.label'],
    );

    for (const t of [undefined, () => '', (key: string) => key]) {
      const fallback = mountPage({ value: {}, t });
      const fallbackRoot = asElement(fallback.view.tree);
      expect(textOf(fieldRow(fallbackRoot, 'defaultOrgId'))).toContain(
        capturedDictionaries.en['field.defaultOrgId.label'],
      );
    }
  });

  it('describes archive safety and streamDeltas semantics in the copy', () => {
    const { view } = mountPage({ value: {} });
    const root = asElement(view.tree);
    const archiveText = textOf(fieldRow(root, 'allowArchiveWithoutAsk'));
    expect(archiveText).toContain('@omnara/sdk@0.1.67');
    const explicitDictionary = mountPage({
      value: {},
      t: (key: string) => capturedDictionaries.en[key] ?? key,
    });
    const explicitArchiveText = textOf(
      fieldRow(asElement(explicitDictionary.view.tree), 'allowArchiveWithoutAsk'),
    );
    expect(explicitArchiveText).toContain('@omnara/sdk@0.1.67');
    expect(archiveText).toContain('omnara_archive_agent');
    expect(archiveText).toContain('ask-destructive');
    expect(archiveText).toContain('allowArchiveWithoutAsk');
    expect(archiveText).toMatch(/no unarchive API/i);
    expect(archiveText).toMatch(/memory delete/i);
    expect(archiveText).toMatch(/token revoke/i);
    expect(archiveText).toMatch(/ask-gated/i);

    const streamText = textOf(fieldRow(root, 'streamDeltas'));
    expect(streamText).toContain('streamDeltas');
    expect(streamText).toMatch(/saved events only/i);
    expect(streamText).toMatch(/next watch start/i);
    expect(streamText).toMatch(/no live-typing/i);
  });

  it('renders a localized one-liner for view summary with no form controls', () => {
    const custom = miniReact.mount(capturedComponent, {
      view: 'summary',
      t: (key: string) => (key === 'summary' ? 'Custom localized summary' : key),
    });
    const root = asElement(custom.tree);
    expect(findAll(root, (el) => ['form', 'input', 'select', 'button'].includes(String(el.type)))).toHaveLength(0);
    const spans = findAll(root, (el) => el.type === 'span');
    expect(spans.length).toBeGreaterThan(0);
    expect(spans.map((span) => textOf(span)).join(' ')).toContain('Custom localized summary');

    for (const t of [undefined, () => '', (key: string) => key]) {
      const fallback = miniReact.mount(capturedComponent, { view: 'summary', t });
      expect(textOf(asElement(fallback.tree))).toContain(capturedDictionaries.en.summary);
    }
  });
});

describe('Configure page snapshot hydration lifecycle', () => {
  it('hydrates when a ready snapshot arrives in a later render without a revision', () => {
    const view = miniReact.mount(capturedComponent, { view: 'page' });
    expect(
      findAll(view.tree, (el) => ['input', 'select', 'button'].includes(String(el.type))),
    ).toHaveLength(0);

    view.rerender({
      view: 'page',
      form: {
        mutate: vi.fn((..._args: any[]) => Promise.resolve(true)),
        state: {
          status: 'ready',
          value: {
            allowArchiveWithoutAsk: true,
            permissionMode: 'ask-mutating',
            defaultOrgId: 'org_x',
            maxEventsPerRead: 250,
            notifyDebounceMs: 0,
          },
          user: { defaultOrgId: 'org_x' },
          writable: true,
        },
      },
    });

    const root = asElement(view.tree);
    expect(controlFor(root, 'allowArchiveWithoutAsk').props['aria-checked']).toBe(true);
    expect(controlFor(root, 'permissionMode').props.value).toBe('ask-mutating');
    expect(controlFor(root, 'defaultOrgId').props.value).toBe('org_x');
    expect(controlFor(root, 'maxEventsPerRead').props.value).toBe('250');
    expect(controlFor(root, 'notifyDebounceMs').props.value).toBe('0');
    expect(controlFor(root, 'streamDeltas').props['aria-checked']).toBe(false);
    expect(resetButtons(view, 'defaultOrgId')).toHaveLength(1);
  });

  it('preserves unsaved edits when the same snapshot rerenders', () => {
    const value = {
      allowArchiveWithoutAsk: false,
      permissionMode: 'ask-mutating',
      maxEventsPerRead: 250,
    };
    const { view } = mountPage({ value, user: {}, revision: 3 });
    editField(view, 'maxEventsPerRead', '777');
    expect(controlFor(view.tree, 'maxEventsPerRead').props.value).toBe('777');

    view.rerender(makePageProps({ value, user: {}, revision: 3 }));

    expect(controlFor(view.tree, 'maxEventsPerRead').props.value).toBe('777');
  });

  it('preserves unsaved edits when a rerender reorders snapshot value keys at the same revision', () => {
    const value = {
      allowArchiveWithoutAsk: true,
      permissionMode: 'ask-mutating',
      defaultOrgId: 'org_x',
      defaultProjectId: 'proj_y',
      streamDeltas: false,
      maxEventsPerRead: 250,
      defaultWaitTimeoutMs: 90000,
      notifyDebounceMs: 0,
      maxAutoWakesPerHour: 7,
    };
    const { view } = mountPage({ value, user: { defaultOrgId: 'org_x' }, revision: 5 });
    editField(view, 'maxEventsPerRead', '777');
    expect(controlFor(view.tree, 'maxEventsPerRead').props.value).toBe('777');

    view.rerender(
      makePageProps({
        value: {
          maxAutoWakesPerHour: 7,
          notifyDebounceMs: 0,
          defaultWaitTimeoutMs: 90000,
          maxEventsPerRead: 250,
          streamDeltas: false,
          defaultProjectId: 'proj_y',
          defaultOrgId: 'org_x',
          permissionMode: 'ask-mutating',
          allowArchiveWithoutAsk: true,
        },
        user: { defaultOrgId: 'org_x' },
        revision: 5,
      }),
    );

    expect(controlFor(view.tree, 'maxEventsPerRead').props.value).toBe('777');
  });

  it('preserves unsaved edits when a rerender adds a non-UI value key at the same revision', () => {
    const value = {
      allowArchiveWithoutAsk: true,
      permissionMode: 'ask-mutating',
      defaultOrgId: 'org_x',
      defaultProjectId: 'proj_y',
      streamDeltas: false,
      maxEventsPerRead: 250,
      defaultWaitTimeoutMs: 90000,
      notifyDebounceMs: 0,
      maxAutoWakesPerHour: 7,
    };
    const { view } = mountPage({ value, user: { defaultOrgId: 'org_x' }, revision: 5 });
    editField(view, 'maxEventsPerRead', '777');
    expect(controlFor(view.tree, 'maxEventsPerRead').props.value).toBe('777');

    view.rerender(
      makePageProps({
        value: { ...value, tokenName: 'x' },
        user: { defaultOrgId: 'org_x' },
        revision: 5,
      }),
    );

    expect(controlFor(view.tree, 'maxEventsPerRead').props.value).toBe('777');
  });

  it('rehydrates when snapshot values change while the revision stays equal', () => {
    const { view } = mountPage({
      value: { streamDeltas: false, maxEventsPerRead: 250 },
      user: {},
      revision: 3,
    });
    expect(controlFor(view.tree, 'streamDeltas').props['aria-checked']).toBe(false);

    view.rerender(
      makePageProps({
        value: { streamDeltas: true, maxEventsPerRead: 250 },
        user: {},
        revision: 3,
      }),
    );

    expect(controlFor(view.tree, 'streamDeltas').props['aria-checked']).toBe(true);
  });
});

describe('Configure page editing, validation, and mutation', () => {
  it('emits set ops for toggles, selects, and zero-valued numbers without ever using unset/null', async () => {
    {
      const mutate = vi.fn((..._args: any[]) => Promise.resolve(true));
      const { view } = mountPage({
        value: { allowArchiveWithoutAsk: true },
        revision: 11,
        mutate,
      });
      toggleSwitch(view, 'allowArchiveWithoutAsk');
      await clickSave(view);
      expect(mutate).toHaveBeenCalledTimes(1);
      expect(mutate.mock.calls[0]?.[0]).toEqual([
        { op: 'set', path: ['allowArchiveWithoutAsk'], value: false },
      ]);
      expect(mutate.mock.calls[0]?.[1]).toBe(11);
      expect(mutate.mock.calls[0]?.length).toBe(2);
      expect(JSON.stringify(mutate.mock.calls[0]?.[0])).not.toContain('null');
      expect(JSON.stringify(mutate.mock.calls[0]?.[0])).not.toContain('undefined');
      expect(saveButton(view).props.disabled).toBe(true);
      const statuses = findAll(view.tree, (el) => el.props.role === 'status');
      expect(statuses.some((el) => textOf(el).trim().length > 0)).toBe(true);
    }
    {
      const mutate = vi.fn((..._args: any[]) => Promise.resolve(true));
      const { view } = mountPage({ value: {}, revision: 11, mutate });
      toggleSwitch(view, 'streamDeltas');
      await clickSave(view);
      expect(mutate.mock.calls[0]?.[0]).toEqual([
        { op: 'set', path: ['streamDeltas'], value: true },
      ]);
      expect(mutate.mock.calls[0]?.[1]).toBe(11);
    }
    {
      const mutate = vi.fn((..._args: any[]) => Promise.resolve(true));
      const { view } = mountPage({ value: {}, revision: 11, mutate });
      editField(view, 'permissionMode', 'ask-all');
      await clickSave(view);
      expect(mutate.mock.calls[0]?.[0]).toEqual([
        { op: 'set', path: ['permissionMode'], value: 'ask-all' },
      ]);
      expect(mutate.mock.calls[0]?.[1]).toBe(11);
    }
    {
      const mutate = vi.fn((..._args: any[]) => Promise.resolve(true));
      const { view } = mountPage({ value: {}, revision: 11, mutate });
      editField(view, 'notifyDebounceMs', '0');
      await clickSave(view);
      const ops = mutate.mock.calls[0]?.[0];
      expect(ops).toEqual([{ op: 'set', path: ['notifyDebounceMs'], value: 0 }]);
      expect(typeof ops?.[0]?.value).toBe('number');
      expect(ops?.[0]?.op).not.toBe('unset');
      expect(mutate.mock.calls[0]?.[1]).toBe(11);
    }
  });

  it('emits unset for cleared optional strings and trimmed set for non-empty optional strings', async () => {
    for (const field of ['defaultOrgId', 'defaultProjectId'] as const) {
      for (const cleared of ['', '   ']) {
        const mutate = vi.fn((..._args: any[]) => Promise.resolve(true));
        const { view } = mountPage({
          value: { [field]: 'existing_value' },
          user: { [field]: 'existing_value' },
          revision: 5,
          mutate,
        });
        editField(view, field, cleared);
        await clickSave(view);
        expect(mutate).toHaveBeenCalledTimes(1);
        const ops = mutate.mock.calls[0]?.[0];
        expect(ops).toEqual([{ op: 'unset', path: [field] }]);
        expect(ops?.[0]?.op).toBe('unset');
        expect(ops?.[0]).not.toHaveProperty('value');
        expect(mutate.mock.calls[0]?.[1]).toBe(5);
      }
    }

    const mutate = vi.fn((..._args: any[]) => Promise.resolve(true));
    const { view } = mountPage({
      value: { defaultOrgId: 'org_old' },
      user: { defaultOrgId: 'org_old' },
      revision: 5,
      mutate,
    });
    editField(view, 'defaultOrgId', '  org_new  ');
    await clickSave(view);
    expect(mutate.mock.calls[0]?.[0]).toEqual([
      { op: 'set', path: ['defaultOrgId'], value: 'org_new' },
    ]);
  });

  it('resets overridden fields and non-empty optional strings via explicit unset control', async () => {
    {
      const mutate = vi.fn((..._args: any[]) => Promise.resolve(true));
      const { view } = mountPage({
        value: { maxEventsPerRead: 250 },
        user: { maxEventsPerRead: 250 },
        revision: 3,
        mutate,
      });
      expect(resetButtons(view, 'maxEventsPerRead')).toHaveLength(1);
      await clickReset(view, 'maxEventsPerRead');
      expect(mutate).toHaveBeenCalledTimes(1);
      expect(mutate.mock.calls[0]?.[0]).toEqual([
        { op: 'unset', path: ['maxEventsPerRead'] },
      ]);
      expect(mutate.mock.calls[0]?.[1]).toBe(3);
      expect(controlFor(view.tree, 'maxEventsPerRead').props.value).toBe('50');
      expect(saveButton(view).props.disabled).toBe(true);
    }
    {
      const mutate = vi.fn((..._args: any[]) => Promise.resolve(true));
      const { view } = mountPage({
        value: { defaultOrgId: 'org_x' },
        user: {},
        revision: 3,
        mutate,
      });
      expect(resetButtons(view, 'defaultOrgId')).toHaveLength(1);
      await clickReset(view, 'defaultOrgId');
      expect(mutate.mock.calls[0]?.[0]).toEqual([
        { op: 'unset', path: ['defaultOrgId'] },
      ]);
      expect(controlFor(view.tree, 'defaultOrgId').props.value).toBe('');
    }
    {
      const { view } = mountPage({
        value: { maxEventsPerRead: 50, defaultOrgId: '' },
        user: {},
        revision: 3,
      });
      expect(resetButtons(view, 'maxEventsPerRead')).toHaveLength(0);
      expect(resetButtons(view, 'defaultOrgId')).toHaveLength(0);
    }
  });

  it('accepts boundary and trimmed integers and sends numeric values', async () => {
    const validCases: Array<{ field: string; draft: string; expected: number }> = [
      { field: 'maxEventsPerRead', draft: '1', expected: 1 },
      { field: 'maxEventsPerRead', draft: '500', expected: 500 },
      { field: 'defaultWaitTimeoutMs', draft: '1', expected: 1 },
      { field: 'defaultWaitTimeoutMs', draft: '120000', expected: 120000 },
      { field: 'notifyDebounceMs', draft: '0', expected: 0 },
      { field: 'notifyDebounceMs', draft: '60000', expected: 60000 },
      { field: 'maxAutoWakesPerHour', draft: '1', expected: 1 },
      { field: 'maxAutoWakesPerHour', draft: '1000', expected: 1000 },
      { field: 'notifyDebounceMs', draft: '  2500  ', expected: 2500 },
    ];
    for (const testCase of validCases) {
      const mutate = vi.fn((..._args: any[]) => Promise.resolve(true));
      const { view } = mountPage({ value: {}, revision: 6, mutate });
      editField(view, testCase.field, testCase.draft);
      expect(findAll(fieldRow(view.tree, testCase.field), (el) => el.props.role === 'alert')).toHaveLength(0);
      await clickSave(view);
      expect(mutate, `${testCase.field}=${testCase.draft}`).toHaveBeenCalledTimes(1);
      const ops = mutate.mock.calls[0]?.[0];
      expect(ops).toEqual([
        { op: 'set', path: [testCase.field], value: testCase.expected },
      ]);
      expect(typeof ops?.[0]?.value).toBe('number');
      expect(mutate.mock.calls[0]?.[1]).toBe(6);
    }
  });

  it('blocks save with role=alert validation messages for invalid integers and never calls mutate', async () => {
    const invalidCases: Array<{ field: string; draft: string; min: number; max: number }> = [
      { field: 'maxEventsPerRead', draft: '501', min: 1, max: 500 },
      { field: 'maxEventsPerRead', draft: '0', min: 1, max: 500 },
      { field: 'maxEventsPerRead', draft: '1.5', min: 1, max: 500 },
      { field: 'maxEventsPerRead', draft: 'abc', min: 1, max: 500 },
      { field: 'defaultWaitTimeoutMs', draft: '120001', min: 1, max: 120000 },
      { field: 'notifyDebounceMs', draft: '60001', min: 0, max: 60000 },
      { field: 'maxAutoWakesPerHour', draft: '0', min: 1, max: 1000 },
    ];
    for (const testCase of invalidCases) {
      const mutate = vi.fn((..._args: any[]) => Promise.resolve(true));
      const { view } = mountPage({ value: {}, revision: 2, mutate });
      editField(view, testCase.field, testCase.draft);
      const row = fieldRow(view.tree, testCase.field);
      const alerts = findAll(row, (el) => el.props.role === 'alert');
      expect(alerts.length, `${testCase.field}=${testCase.draft} alert`).toBeGreaterThan(0);
      const alertText = alerts.map((el) => textOf(el)).join(' ');
      expect(alertText).toContain(String(testCase.min));
      expect(alertText).toContain(String(testCase.max));
      const control = controlFor(view.tree, testCase.field);
      expect(control.props['aria-invalid']).toBe(true);
      const save = saveButton(view);
      expect(save.props.disabled).toBe(true);
      const result = save.props.onClick({ preventDefault() {} });
      if (result && typeof result.then === 'function') await result;
      view.render();
      expect(mutate, `${testCase.field}=${testCase.draft} must not mutate`).not.toHaveBeenCalled();
    }
  });

  it('shows reload guidance on refused mutation and save-failed guidance on rejection without stuck saving', async () => {
    {
      const mutate = vi.fn((..._args: any[]) => Promise.resolve(false));
      const { view } = mountPage({
        value: { notifyDebounceMs: 1500 },
        user: {},
        revision: 4,
        mutate,
      });
      editField(view, 'notifyDebounceMs', '2500');
      await clickSave(view);
      expect(mutate).toHaveBeenCalledTimes(1);
      const alerts = findAll(view.tree, (el) => el.props.role === 'alert');
      expect(alerts.length).toBeGreaterThan(0);
      const alertText = alerts.map((el) => textOf(el)).join(' ');
      expect(alertText).toMatch(/reload/i);
      expect(alertText).toMatch(/try again/i);
      expect(
        findAll(view.tree, (el) => el.props.role === 'status' && textOf(el).trim().length > 0),
      ).toHaveLength(0);
      expect(controlFor(view.tree, 'notifyDebounceMs').props.value).toBe('2500');
      expect(saveButton(view).props.disabled).toBe(false);
      expect(textOf(saveButton(view))).not.toMatch(/saving/i);
    }
    {
      const mutate = vi.fn((..._args: any[]) => Promise.reject(new Error('secret-token-should-not-leak')));
      const { view } = mountPage({
        value: { notifyDebounceMs: 1500 },
        user: {},
        revision: 4,
        mutate,
      });
      editField(view, 'notifyDebounceMs', '2500');
      await clickSave(view);
      const alerts = findAll(view.tree, (el) => el.props.role === 'alert');
      expect(alerts.length).toBeGreaterThan(0);
      const alertText = alerts.map((el) => textOf(el)).join(' ');
      expect(alertText).toMatch(/saving failed/i);
      expect(alertText).not.toContain('secret');
      expect(alertText).not.toContain('should-not-leak');
      expect(saveButton(view).props.disabled).toBe(false);
      expect(textOf(saveButton(view))).not.toMatch(/saving/i);
    }
    {
      const mutate = vi.fn((..._args: any[]) => {
        throw new Error('sync-secret');
      });
      const { view } = mountPage({
        value: { notifyDebounceMs: 1500 },
        user: {},
        revision: 4,
        mutate,
      });
      editField(view, 'notifyDebounceMs', '2500');
      await expect(clickSave(view)).resolves.toBeUndefined();
      const alertText = findAll(view.tree, (el) => el.props.role === 'alert')
        .map((el) => textOf(el))
        .join(' ');
      expect(alertText).toMatch(/saving failed/i);
      expect(alertText).not.toContain('secret');
      expect(saveButton(view).props.disabled).toBe(false);
    }
  });

  it('calls mutate with a single argument when revision is undefined', async () => {
    const mutate = vi.fn((..._args: any[]) => Promise.resolve(true));
    const { view } = mountPage({ value: {}, includeRevision: false, mutate });
    toggleSwitch(view, 'streamDeltas');
    await clickSave(view);
    expect(mutate).toHaveBeenCalledTimes(1);
    expect(mutate.mock.calls[0]?.length).toBe(1);
    expect(mutate.mock.calls[0]?.[0]).toEqual([
      { op: 'set', path: ['streamDeltas'], value: true },
    ]);
  });
});

describe('Configure page defensive and read-only states', () => {
  it('renders honest guidance without controls when form or form.state is missing', () => {
    const cases: Array<Record<string, any>> = [
      { view: 'page' },
      { view: 'page', form: { mutate: vi.fn() } },
      { view: 'page', form: { state: null, mutate: vi.fn() } },
    ];
    for (const props of cases) {
      const view = miniReact.mount(capturedComponent, props);
      const root = asElement(view.tree);
      expect(root.type).toBe('div');
      expect(findAll(root, (el) => el.type === 'style')).toHaveLength(1);
      expect(
        findAll(root, (el) => ['input', 'select', 'button', 'textarea'].includes(String(el.type))),
      ).toHaveLength(0);
      const text = textOf(root);
      expect(text).toMatch(/Plugins list/i);
      expect(text).toMatch(/unavailable/i);
    }
  });

  it('renders loading and unavailable notes without controls', () => {
    for (const [status, pattern] of [
      ['loading', /loading/i],
      ['unavailable', /unavailable/i],
    ] as const) {
      const { view } = mountPage({ status, value: {} });
      const root = asElement(view.tree);
      expect(
        findAll(root, (el) => ['input', 'select', 'button', 'textarea'].includes(String(el.type))),
      ).toHaveLength(0);
      expect(textOf(root)).toMatch(pattern);
    }
  });

  it('renders disabled fields and a read-only note without mutating when writable is false', () => {
    const mutate = vi.fn((..._args: any[]) => Promise.resolve(true));
    const { view } = mountPage({
      value: {
        allowArchiveWithoutAsk: true,
        permissionMode: 'ask-mutating',
        defaultOrgId: 'org_x',
        defaultProjectId: 'proj_y',
        streamDeltas: true,
        maxEventsPerRead: 250,
        defaultWaitTimeoutMs: 90000,
        notifyDebounceMs: 0,
        maxAutoWakesPerHour: 7,
      },
      user: { maxEventsPerRead: 250, defaultOrgId: 'org_x' },
      revision: 2,
      writable: false,
      mutate,
    });
    const root = asElement(view.tree);
    expect(findAll(root, (el) => typeof el.props['data-field'] === 'string')).toHaveLength(9);
    expect(textOf(root)).toMatch(/read-only/i);

    const controls = findAll(
      root,
      (el) =>
        ['input', 'select', 'button'].includes(String(el.type)) &&
        typeof el.props.id === 'string' &&
        String(el.props.id).startsWith('dsh-omnara-'),
    );
    expect(controls.length).toBeGreaterThanOrEqual(9);
    for (const control of controls) {
      expect(control.props.disabled, `${String(control.props.id)} disabled`).toBe(true);
    }
    for (const field of ['maxEventsPerRead', 'defaultOrgId'] as const) {
      for (const button of resetButtons(view, field)) {
        expect(button.props.disabled).toBe(true);
      }
    }
    const save = saveButton(view);
    expect(save.props.disabled).toBe(true);

    controlFor(view.tree, 'allowArchiveWithoutAsk').props.onClick({ preventDefault() {} });
    view.render();
    expect(controlFor(view.tree, 'allowArchiveWithoutAsk').props['aria-checked']).toBe(true);
    const saveResult = save.props.onClick({ preventDefault() {} });
    if (saveResult && typeof saveResult.then === 'function') void saveResult;
    expect(mutate).not.toHaveBeenCalled();
  });
});

describe('static UI bundle and packaging contracts', () => {
  it('keeps source and built bundle free of forbidden loaders, specifiers, and literal colors', () => {
    const source = readFileSync(srcClientPath, 'utf8');
    const built = readFileSync(distClientPath, 'utf8');
    for (const [label, text] of [
      ['source', source],
      ['built', built],
    ] as const) {
      expect(text, `${label} must not use node: specifiers`).not.toMatch(/\bnode:/);
      expect(text, `${label} must not reference @omnara/sdk`).not.toContain('@omnara/sdk');
      expect(text, `${label} must not import the SDK`).not.toMatch(
        /\brequire\s*\(\s*['"]@omnara\/sdk|from\s*['"]@omnara\/sdk/,
      );
      expect(text, `${label} must not use eval`).not.toMatch(/\beval\s*\(/);
      expect(text, `${label} must not use new Function`).not.toMatch(/\bnew\s+Function\b/);
      expect(text, `${label} must not use dynamic import`).not.toMatch(/\bimport\s*\(/);
      expect(text, `${label} must not schedule timers`).not.toMatch(
        /\bset(?:Timeout|Interval|Immediate)\b|requestAnimationFrame/,
      );

      const requireSpecifiers = [...text.matchAll(/\brequire\s*\(\s*['"]([^'"]+)['"]\s*\)/g)]
        .map((match) => match[1])
        .filter((specifier): specifier is string => typeof specifier === 'string');
      expect(requireSpecifiers, `${label} require specifiers`).toEqual(['react']);
      expect(text, `${label} calls require('react')`).toMatch(/require\(['"]react['"]\)/);

      expect(text, `${label} must not use literal hex colors`).not.toMatch(/#[0-9a-f]{3,8}\b/i);
      expect(text, `${label} must not use literal color functions`).not.toMatch(
        /\brgba?\s*\(|\bhsla?\s*\(/i,
      );
      expect(text, `${label} uses dsw alias tokens`).toContain('--dsw-alias-');
      expect(text, `${label} has narrow/coarse media query`).toMatch(
        /@media\s*\(\s*max-width:\s*420px\s*\)\s*,\s*\(\s*pointer:\s*coarse\s*\)/,
      );
      expect(text, `${label} has 16px inputs`).toMatch(/16px/);
      expect(text, `${label} has 44px touch targets`).toMatch(/44px/);
    }

    expect(built.startsWith('"use strict";')).toBe(true);
    expect(built).not.toMatch(/^\s*(?:import|export)\b/m);
    expect(built).not.toContain('Object.defineProperty(exports');
    expect(built).not.toContain('__esModule');
    expect(built).not.toContain('export {}');
    expect(built).toContain('__ModuleLoader__.load');
    expect(source).not.toMatch(/^\s*(?:import|export)\b/m);
    expect(source, 'source explains the SDK_TAG concatenation').toContain(
      "no raw '@omnara' + '/sdk' package specifier",
    );
    expect(built, 'built bundle carries the concatenation comment').toContain(
      "no raw '@omnara' + '/sdk' package specifier",
    );
  });

  it('keeps the Host API client, exports map, build config, and dependency surface intact', () => {
    const hostClient = readFileSync(join(repoRoot, 'dist/client.js'), 'utf8');
    expect(hostClient).toContain('@omnara/sdk');
    expect(hostClient).not.toContain('__ModuleLoader__');

    const pkg = JSON.parse(readFileSync(join(repoRoot, 'package.json'), 'utf8')) as Record<
      string,
      any
    >;
    expect(pkg.version).toBe('0.12.0');
    expect(pkg.exports?.['./client']).toBe('./dist/ui/client.js');
    expect(pkg.exports?.['.']).toEqual({
      types: './dist/index.d.ts',
      default: './dist/index.js',
    });
    expect(pkg.main).toBe('./dist/index.js');
    expect(pkg.types).toBe('./dist/index.d.ts');
    expect(Object.keys(pkg.dependencies ?? {})).toEqual(['@omnara/sdk']);
    expect(pkg.dependencies?.['@omnara/sdk']).toBe('0.1.67');
    expect(pkg.dsh?.client).toEqual({
      platform: 'web',
      immediately: true,
      inject: ['@deepseek-ai/dsh-client-ui-plugin-manager'],
    });
    expect(pkg.scripts?.build).toBe('tsc -p tsconfig.build.json');
    expect(pkg.devDependencies?.['@deepseek-ai/dsh-client-config']).toBeUndefined();

    const buildTsconfig = JSON.parse(
      readFileSync(join(repoRoot, 'tsconfig.build.json'), 'utf8'),
    ) as { compilerOptions?: Record<string, unknown> };
    expect(buildTsconfig.compilerOptions?.moduleDetection).toBe('legacy');
    expect(existsSync(distClientPath)).toBe(true);
    expect(existsSync(join(repoRoot, 'dist/ui/client.d.ts'))).toBe(true);
  });
});
