import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { CONFIG_FALLBACKS } from '../src/config.js';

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
  'allowCronDeleteWithoutAsk',
  'apiBaseUrl',
  'issuerUrl',
] as const;
const ALL_FIELDS = [...CORE_FIELDS, ...ADVANCED_FIELDS] as const;

type FakeElement = {
  type: unknown;
  props: Record<string, any>;
  children: Array<FakeElement | string>;
};

interface MiniMount {
  readonly tree: FakeElement | string;
  render: (
    props?: Record<string, any>,
    options?: { flush?: boolean },
  ) => FakeElement | string;
  rerender: (
    props?: Record<string, any>,
    options?: { flush?: boolean },
  ) => FakeElement | string;
  flushEffects: () => void;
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
    pendingEffects: Array<() => void>;
    needsRerender: boolean;
    deferEffects: boolean;
  };
  let active: MountState | null = null;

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
    if (slot && slot.kind !== 'state') {
      throw new Error(`hook order changed at ${index}: expected state, found ${slot.kind}`);
    }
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
        mount.needsRerender = true;
      }
    };
    return [stateSlot.value as T, setState];
  }

  function useEffect(effect: () => void | (() => void), deps?: readonly unknown[]): void {
    const mount = active;
    if (!mount) throw new Error('useEffect called outside render');
    const index = mount.cursor++;
    const prev = mount.hooks[index];
    if (prev && prev.kind !== 'effect') {
      throw new Error(`hook order changed at ${index}: expected effect, found ${prev.kind}`);
    }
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
    mount.pendingEffects.push(() => {
      if (typeof slot.cleanup === 'function') (slot.cleanup as () => void)();
      const cleanup = effect();
      slot.cleanup = cleanup;
    });
  }

  function mount(
    component: (props: Record<string, any>) => FakeElement | string,
    initialProps: Record<string, any>,
    mountOptions?: { deferEffects?: boolean },
  ): MiniMount {
    const state: MountState = {
      hooks: [],
      cursor: 0,
      props: initialProps,
      tree: '',
      pendingEffects: [],
      needsRerender: false,
      deferEffects: mountOptions?.deferEffects === true,
    };
    const renderOnce = (): FakeElement | string => {
      state.needsRerender = false;
      active = state;
      state.cursor = 0;
      state.tree = component(state.props);
      if (state.hooks.length > 0 && state.cursor !== state.hooks.length) {
        throw new Error(
          `hook count changed: consumed ${state.cursor}, expected ${state.hooks.length}`,
        );
      }
      return state.tree;
    };
    const drainEffects = (): void => {
      const effects = state.pendingEffects;
      state.pendingEffects = [];
      for (const runEffect of effects) runEffect();
    };
    const render = (
      nextProps?: Record<string, any>,
      options?: { flush?: boolean },
    ): FakeElement | string => {
      if (nextProps !== undefined) state.props = nextProps;
      const shouldFlush = options?.flush !== undefined ? options.flush : !state.deferEffects;
      let guard = 0;
      do {
        renderOnce();
        if (shouldFlush) drainEffects();
        guard += 1;
        if (guard > 50) throw new Error('render loop detected');
      } while (state.needsRerender);
      active = null;
      return state.tree;
    };
    const flushEffects = (): void => {
      let guard = 0;
      active = state;
      do {
        const effects = state.pendingEffects;
        state.pendingEffects = [];
        for (const runEffect of effects) runEffect();
        if (state.needsRerender) renderOnce();
        guard += 1;
        if (guard > 50) throw new Error('effect loop detected');
      } while (state.pendingEffects.length > 0 || state.needsRerender);
      active = null;
    };
    render();
    return {
      get tree() {
        return state.tree;
      },
      render,
      rerender: render,
      flushEffects,
      unmount() {
        state.pendingEffects = [];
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

function makeThrowingMutateForm(state: Record<string, any>): Record<string, any> {
  const form: Record<string, any> = { state };
  Object.defineProperty(form, 'mutate', {
    get() {
      throw new Error('host mutate getter boom');
    },
  });
  return form;
}

let miniReact!: MiniReact;
let capturedRegistration: any;
let moduleExports: any;
let capturedComponent: (props: Record<string, any>) => FakeElement | string;
let capturedBundleComponent: (props: Record<string, any>) => FakeElement | string;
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
  capturedBundleComponent = slotsRegisterSpy.mock.calls[1]?.[1];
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
    expect(moduleExports.inject).toEqual(['slots', 'locale', 'configForms']);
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

  it('registers en/es/zh dictionaries and both config slots through ctx.effect', () => {
    expect(applyRecords.effectLabels).toEqual([
      'dsh-omnara: dictionaries',
      'dsh-omnara: configure page',
      'dsh-omnara: bundle configure page',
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
    for (const code of ['en', 'es', 'zh'] as const) {
      const mismatch = capturedDictionaries[code]['diagnostic.namespaceMismatch'] ?? '';
      expect(mismatch, `${code}.diagnostic.namespaceMismatch must keep {expected}`).toContain(
        '{expected}',
      );
      expect(mismatch, `${code}.diagnostic.namespaceMismatch must keep {found}`).toContain(
        '{found}',
      );
      expect(mismatch, `${code}.diagnostic.namespaceMismatch must name cordis.patch.yml`).toContain(
        'cordis.patch.yml',
      );
      const decode = capturedDictionaries[code]['diagnostic.schemaDecodeFailed'] ?? '';
      expect(decode, `${code}.diagnostic.schemaDecodeFailed must keep {ns}`).toContain('{ns}');
      expect(
        decode,
        `${code}.diagnostic.schemaDecodeFailed must name @deepseek-ai/schemastery`,
      ).toContain('@deepseek-ai/schemastery');
    }
    for (const code of ['es', 'zh'] as const) {
      expect(
        capturedDictionaries[code]['diagnostic.namespaceMismatch'],
        `${code} namespaceMismatch differs from en`,
      ).not.toBe(capturedDictionaries.en['diagnostic.namespaceMismatch']);
      expect(
        capturedDictionaries[code]['diagnostic.schemaDecodeFailed'],
        `${code} schemaDecodeFailed differs from en`,
      ).not.toBe(capturedDictionaries.en['diagnostic.schemaDecodeFailed']);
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
        'allowCronDeleteWithoutAsk',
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

    expect(applyRecords.slotInjects).toEqual(['plugins.row.config', 'plugins.bundle.config']);
    expect(applyRecords.slotRegisters).toHaveLength(2);
    expect(applyRecords.slotRegisters[0]?.options).toEqual({
      name: 'plugins.row.config',
      key: 'dsh-omnara#dsh-omnara',
      locale: 'dsh-omnara',
    });
    expect(typeof applyRecords.slotRegisters[0]?.component).toBe('function');
    expect(applyRecords.slotRegisters[0]?.component).toBe(capturedComponent);
    expect(applyRecords.slotRegisters[1]?.options).toEqual({
      name: 'plugins.bundle.config',
      key: 'dsh-omnara',
      locale: 'dsh-omnara',
    });
    expect(typeof applyRecords.slotRegisters[1]?.component).toBe('function');
    expect(applyRecords.slotRegisters[1]?.component).toBe(capturedBundleComponent);
    expect(capturedBundleComponent).not.toBe(capturedComponent);
    expect(typeof capturedComponent).toBe('function');
    expect(typeof capturedBundleComponent).toBe('function');
  });

  it('runs apply directly without ctx.effect or ctx.configForms for minimal contexts', () => {
    const locale = { register: vi.fn() };
    const slots = {
      inject: vi.fn((_name: string, invoke: () => unknown) => invoke()),
      register: vi.fn(),
    };
    expect(() => moduleExports.apply({ locale, slots })).not.toThrow();
    expect(locale.register).toHaveBeenCalledTimes(1);
    expect(locale.register.mock.calls[0]?.[0]).toBe('dsh-omnara');
    expect(slots.inject.mock.calls.map((call: any[]) => call[0])).toEqual([
      'plugins.row.config',
      'plugins.bundle.config',
    ]);
    expect(slots.inject).toHaveBeenCalledWith('plugins.row.config', expect.any(Function));
    expect(slots.inject).toHaveBeenCalledWith('plugins.bundle.config', expect.any(Function));
    expect(slots.register).toHaveBeenCalledTimes(2);
    expect(slots.register).toHaveBeenCalledWith(
      {
        name: 'plugins.row.config',
        key: 'dsh-omnara#dsh-omnara',
        locale: 'dsh-omnara',
      },
      capturedComponent,
    );
    expect(slots.register).toHaveBeenCalledWith(
      {
        name: 'plugins.bundle.config',
        key: 'dsh-omnara',
        locale: 'dsh-omnara',
      },
      capturedBundleComponent,
    );
  });
});

describe('Configure page hydration and markup', () => {
  it('hydrates all 12 fields with current values, core rows outside details, and advanced rows inside details', () => {
    const { view } = mountPage({
      value: {
        allowArchiveWithoutAsk: true,
        allowCronDeleteWithoutAsk: true,
        permissionMode: 'ask-mutating',
        defaultOrgId: 'org_x',
        defaultProjectId: 'proj_y',
        streamDeltas: true,
        maxEventsPerRead: 250,
        defaultWaitTimeoutMs: 90000,
        notifyDebounceMs: 0,
        maxAutoWakesPerHour: 7,
        apiBaseUrl: 'https://api.example.test/v1',
        issuerUrl: 'https://app.example.test',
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

    for (const field of ['allowArchiveWithoutAsk', 'allowCronDeleteWithoutAsk', 'streamDeltas'] as const) {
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
    expect(controlFor(root, 'apiBaseUrl').props.value).toBe('https://api.example.test/v1');
    expect(controlFor(root, 'issuerUrl').props.value).toBe('https://app.example.test');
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
      expect(controlFor(root, 'allowCronDeleteWithoutAsk').props['aria-checked']).toBe(false);
      expect(controlFor(root, 'permissionMode').props.value).toBe('ask-destructive');
      expect(controlFor(root, 'defaultOrgId').props.value).toBe('');
      expect(controlFor(root, 'defaultProjectId').props.value).toBe('');
      expect(controlFor(root, 'streamDeltas').props['aria-checked']).toBe(false);
      expect(controlFor(root, 'maxEventsPerRead').props.value).toBe('50');
      expect(controlFor(root, 'defaultWaitTimeoutMs').props.value).toBe('30000');
      expect(controlFor(root, 'notifyDebounceMs').props.value).toBe('1500');
      expect(controlFor(root, 'maxAutoWakesPerHour').props.value).toBe('30');
      expect(controlFor(root, 'apiBaseUrl').props.value).toBe('https://api.omnara.com/v1');
      expect(controlFor(root, 'issuerUrl').props.value).toBe('https://app.omnara.com');
    }

    const { view } = mountPage({
      value: {
        allowArchiveWithoutAsk: 'true',
        allowCronDeleteWithoutAsk: 'true',
        permissionMode: 'bogus',
        defaultOrgId: 123,
        defaultProjectId: null,
        streamDeltas: 1,
        maxEventsPerRead: '999',
        defaultWaitTimeoutMs: null,
        notifyDebounceMs: '999',
        maxAutoWakesPerHour: undefined,
        apiBaseUrl: 42,
        issuerUrl: null,
      },
      user: 'not-an-object',
      revision: 1,
    });
    const root = asElement(view.tree);
    expect(controlFor(root, 'allowArchiveWithoutAsk').props['aria-checked']).toBe(false);
    expect(controlFor(root, 'allowCronDeleteWithoutAsk').props['aria-checked']).toBe(false);
    expect(controlFor(root, 'permissionMode').props.value).toBe('ask-destructive');
    expect(controlFor(root, 'defaultOrgId').props.value).toBe('');
    expect(controlFor(root, 'defaultProjectId').props.value).toBe('');
    expect(controlFor(root, 'streamDeltas').props['aria-checked']).toBe(false);
    expect(controlFor(root, 'maxEventsPerRead').props.value).toBe('50');
    expect(controlFor(root, 'defaultWaitTimeoutMs').props.value).toBe('30000');
    expect(controlFor(root, 'notifyDebounceMs').props.value).toBe('1500');
    expect(controlFor(root, 'maxAutoWakesPerHour').props.value).toBe('30');
    expect(controlFor(root, 'apiBaseUrl').props.value).toBe('https://api.omnara.com/v1');
    expect(controlFor(root, 'issuerUrl').props.value).toBe('https://app.omnara.com');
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

  it('places allowCronDeleteWithoutAsk in the collapsible Advanced group with cron-delete-only localized copy', () => {
    const { view } = mountPage({
      value: { allowCronDeleteWithoutAsk: true },
      user: {},
      revision: 4,
    });
    const root = asElement(view.tree);
    const details = firstElement(findAll(root, (el) => el.type === 'details'), 'details');
    expect(findAll(details, (el) => el.props['data-field'] === 'allowCronDeleteWithoutAsk')).toHaveLength(1);
    const coreFields = ALL_FIELDS.filter((field) => !(ADVANCED_FIELDS as readonly string[]).includes(field));
    for (const field of coreFields) {
      expect(findAll(details, (el) => el.props['data-field'] === field), `${field} outside details`).toHaveLength(0);
    }
    expect(CORE_FIELDS).toHaveLength(5);
    expect(ADVANCED_FIELDS).toHaveLength(7);
    expect(ALL_FIELDS).toHaveLength(12);
    const fieldNodes = findAll(root, (el) => typeof el.props['data-field'] === 'string');
    expect(fieldNodes).toHaveLength(12);
    expect(fieldNodes.filter((el) => el.props['data-field'] === 'allowCronDeleteWithoutAsk')).toHaveLength(1);

    const control = controlFor(root, 'allowCronDeleteWithoutAsk');
    expect(control.type).toBe('button');
    expect(control.props.role).toBe('switch');
    expect(control.props['aria-checked']).toBe(true);

    const enText = textOf(fieldRow(root, 'allowCronDeleteWithoutAsk'));
    expect(enText).toContain('Allow delete cron trigger without asking');
    expect(enText).toContain('allowCronDeleteWithoutAsk');
    expect(enText).toContain('omnara_cron_triggers');
    expect(enText).toContain('delete');
    expect(enText).toContain('ask-destructive');
    expect(enText).toMatch(/cron-delete-only/i);
    expect(enText).toMatch(/archive/i);
    expect(enText).toMatch(/memory/i);
    expect(enText).toMatch(/token/i);
    for (const code of ['es', 'zh'] as const) {
      const dict = capturedDictionaries[code];
      const label = dict['field.allowCronDeleteWithoutAsk.label'] ?? '';
      const hint = dict['field.allowCronDeleteWithoutAsk.hint'] ?? '';
      expect(label.length, `${code} label`).toBeGreaterThan(0);
      expect(label, `${code} label localized`).not.toBe(
        capturedDictionaries.en['field.allowCronDeleteWithoutAsk.label'],
      );
      expect(hint).toContain('allowCronDeleteWithoutAsk');
      expect(hint).toContain('omnara_cron_triggers');
      expect(hint).toContain('ask-destructive');
      expect(hint, `${code} hint localized`).not.toBe(
        capturedDictionaries.en['field.allowCronDeleteWithoutAsk.hint'],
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

  it('renders the new snapshot values on the first commit after a snapshot change before deferred effects run', () => {
    const view = miniReact.mount(
      capturedComponent,
      makePageProps({
        value: { ...FULL_SNAPSHOT_VALUE, defaultOrgId: 'org_a' },
        user: { defaultOrgId: 'org_a' },
        revision: 7,
      }),
      { deferEffects: true },
    );
    view.flushEffects();
    editField(view, 'maxEventsPerRead', '777');
    expect(controlFor(view.tree, 'maxEventsPerRead').props.value).toBe('777');

    view.rerender(
      makePageProps({
        value: {
          ...FULL_SNAPSHOT_VALUE,
          defaultOrgId: 'org_b',
          streamDeltas: true,
          maxEventsPerRead: 250,
        },
        user: { defaultOrgId: 'org_b' },
        revision: 11,
      }),
      { flush: false },
    );

    const root = asElement(view.tree);
    expect(controlFor(root, 'defaultOrgId').props.value).toBe('org_b');
    expect(controlFor(root, 'streamDeltas').props['aria-checked']).toBe(true);
    expect(controlFor(root, 'maxEventsPerRead').props.value).toBe('250');
    expect(saveButton(view).props.disabled).toBe(true);

    view.flushEffects();
    const flushedRoot = asElement(view.tree);
    expect(controlFor(flushedRoot, 'defaultOrgId').props.value).toBe('org_b');
    expect(controlFor(flushedRoot, 'streamDeltas').props['aria-checked']).toBe(true);
    expect(controlFor(flushedRoot, 'maxEventsPerRead').props.value).toBe('250');
    expect(saveButton(view).props.disabled).toBe(true);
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

  it('places apiBaseUrl and issuerUrl in Advanced with reload/https/YAML-mock copy and never exposes allowInsecureHttp', () => {
    const { view } = mountPage({ value: {}, user: {}, revision: 2 });
    const root = asElement(view.tree);
    const details = firstElement(findAll(root, (el) => el.type === 'details'), 'details');
    for (const field of ['apiBaseUrl', 'issuerUrl'] as const) {
      expect(findAll(details, (el) => el.props['data-field'] === field)).toHaveLength(1);
      expect(findAll(root, (el) => el.props['data-field'] === field)).toHaveLength(1);
    }
    expect(findAll(root, (el) => el.props['data-field'] === 'allowInsecureHttp')).toHaveLength(0);

    const apiText = textOf(fieldRow(root, 'apiBaseUrl'));
    expect(apiText).toContain('https://api.omnara.com/v1');
    expect(apiText).toMatch(/reload|restart/i);
    expect(apiText).toContain('cordis.patch.yml');
    expect(apiText).toContain('allowInsecureHttp');
    expect(apiText).toMatch(/https:/);
    const issuerText = textOf(fieldRow(root, 'issuerUrl'));
    expect(issuerText).toContain('https://app.omnara.com');
    expect(issuerText).toMatch(/reload|restart/i);
    expect(issuerText).toContain('cordis.patch.yml');
    expect(issuerText).toContain('allowInsecureHttp');
    expect(issuerText).toMatch(/https:/);

    for (const code of ['es', 'zh'] as const) {
      const dict = capturedDictionaries[code];
      for (const field of ['apiBaseUrl', 'issuerUrl'] as const) {
        const label = dict[`field.${field}.label`] ?? '';
        const hint = dict[`field.${field}.hint`] ?? '';
        expect(label.length, `${code}.${field} label`).toBeGreaterThan(0);
        expect(hint.length, `${code}.${field} hint`).toBeGreaterThan(0);
        expect(label, `${code}.${field} label localized`).not.toBe(
          capturedDictionaries.en[`field.${field}.label`],
        );
        expect(hint, `${code}.${field} hint localized`).not.toBe(
          capturedDictionaries.en[`field.${field}.hint`],
        );
        expect(hint, `${code}.${field} hint names cordis.patch.yml`).toContain('cordis.patch.yml');
        expect(hint, `${code}.${field} hint names allowInsecureHttp`).toContain('allowInsecureHttp');
        expect(hint, `${code}.${field} hint mentions https:`).toMatch(/https:/);
        expect(hint, `${code}.${field} hint states reload/restart required`).toMatch(
          code === 'es' ? /recarg|reinici/i : /重新加载|重启/u,
        );
      }
      const errorUrl = dict['error.url'] ?? '';
      expect(errorUrl, `${code}.error.url`).toContain('{label}');
      expect(errorUrl, `${code}.error.url localized`).not.toBe(capturedDictionaries.en['error.url']);
    }
  });

  it('validates dirty apiBaseUrl and issuerUrl as https: URLs, accepts userinfo, trims, and blocks save with localized alerts', async () => {
    const invalidDrafts = ['', '   ', 'not-a-url', 'http://example.com/v1', 'ftp://example.com', 'https://'];
    for (const field of ['apiBaseUrl', 'issuerUrl'] as const) {
      for (const draft of invalidDrafts) {
        const mutate = vi.fn((..._args: any[]) => Promise.resolve(true));
        const { view } = mountPage({ value: {}, revision: 2, mutate });
        editField(view, field, draft);
        const row = fieldRow(view.tree, field);
        const alerts = findAll(row, (el) => el.props.role === 'alert');
        expect(alerts.length, `${field}=${JSON.stringify(draft)} alert`).toBeGreaterThan(0);
        const alertText = alerts.map((el) => textOf(el)).join(' ');
        expect(alertText, `${field}=${JSON.stringify(draft)} message`).toContain('https:');
        expect(controlFor(view.tree, field).props['aria-invalid']).toBe(true);
        const save = saveButton(view);
        expect(save.props.disabled, `${field}=${JSON.stringify(draft)} save disabled`).toBe(true);
        const result = save.props.onClick({ preventDefault() {} });
        if (result && typeof result.then === 'function') await result;
        view.render();
        expect(mutate, `${field}=${JSON.stringify(draft)} must not mutate`).not.toHaveBeenCalled();
      }
    }

    for (const code of ['es', 'zh'] as const) {
      const { view } = mountPage({
        value: {},
        revision: 2,
        t: (key: string) => capturedDictionaries[code][key] ?? key,
      });
      editField(view, 'apiBaseUrl', 'http://example.com/v1');
      const alertText = findAll(fieldRow(view.tree, 'apiBaseUrl'), (el) => el.props.role === 'alert')
        .map((el) => textOf(el))
        .join(' ');
      expect(alertText, `${code} localized error`).toContain(
        capturedDictionaries[code]['field.apiBaseUrl.label'],
      );
      expect(alertText, `${code} localized error differs from en`).not.toBe(
        (capturedDictionaries.en['error.url'] ?? '').replace(
          '{label}',
          capturedDictionaries.en['field.apiBaseUrl.label'] ?? '',
        ),
      );
    }

    {
      const mutate = vi.fn((..._args: any[]) => Promise.resolve(true));
      const { view } = mountPage({ value: {}, revision: 2, mutate });
      editField(view, 'apiBaseUrl', '  https://user:pass@api.example.test/v1  ');
      expect(findAll(fieldRow(view.tree, 'apiBaseUrl'), (el) => el.props.role === 'alert')).toHaveLength(0);
      await clickSave(view);
      expect(mutate).toHaveBeenCalledTimes(1);
      expect(mutate.mock.calls[0]?.[0]).toEqual([
        { op: 'set', path: ['apiBaseUrl'], value: 'https://user:pass@api.example.test/v1' },
      ]);
    }
    {
      const mutate = vi.fn((..._args: any[]) => Promise.resolve(true));
      const { view } = mountPage({ value: {}, revision: 2, mutate });
      editField(view, 'issuerUrl', 'https://app.example.test');
      await clickSave(view);
      expect(mutate.mock.calls[0]?.[0]).toEqual([
        { op: 'set', path: ['issuerUrl'], value: 'https://app.example.test' },
      ]);
    }
  });

  it('never blocks saving unrelated fields when existing YAML loopback http URLs are unchanged', async () => {
    const mutate = vi.fn((..._args: any[]) => Promise.resolve(true));
    const { view } = mountPage({
      value: { apiBaseUrl: 'http://localhost:4010/v1', issuerUrl: 'http://127.0.0.1:4011' },
      user: {},
      revision: 5,
      mutate,
    });
    expect(findAll(fieldRow(view.tree, 'apiBaseUrl'), (el) => el.props.role === 'alert')).toHaveLength(0);
    expect(findAll(fieldRow(view.tree, 'issuerUrl'), (el) => el.props.role === 'alert')).toHaveLength(0);
    toggleSwitch(view, 'streamDeltas');
    expect(saveButton(view).props.disabled).toBe(false);
    await clickSave(view);
    expect(mutate).toHaveBeenCalledTimes(1);
    expect(mutate.mock.calls[0]?.[0]).toEqual([{ op: 'set', path: ['streamDeltas'], value: true }]);

    editField(view, 'apiBaseUrl', 'http://localhost:4010/v2');
    expect(findAll(fieldRow(view.tree, 'apiBaseUrl'), (el) => el.props.role === 'alert').length).toBeGreaterThan(0);
    expect(saveButton(view).props.disabled).toBe(true);
  });

  it('pins apiBaseUrl and issuerUrl defaults and Reset fallbacks to CONFIG_FALLBACKS', async () => {
    for (const field of ['apiBaseUrl', 'issuerUrl'] as const) {
      const fallback = CONFIG_FALLBACKS[field];
      const unset = mountPage({ value: {}, user: {}, revision: 2 });
      expect(controlFor(unset.view.tree, field).props.value, `${field} rendered default`).toBe(
        fallback,
      );

      const mutate = vi.fn((..._args: any[]) => Promise.resolve(true));
      const custom = mountPage({
        value: { [field]: 'https://custom.example.test/x' },
        user: { [field]: 'https://custom.example.test/x' },
        revision: 3,
        mutate,
      });
      expect(controlFor(custom.view.tree, field).props.value).toBe(
        'https://custom.example.test/x',
      );
      await clickReset(custom.view, field);
      expect(mutate.mock.calls[0]?.[0]).toEqual([{ op: 'unset', path: [field] }]);
      expect(controlFor(custom.view.tree, field).props.value, `${field} Reset fallback`).toBe(
        fallback,
      );
    }
  });

  it('resets apiBaseUrl and issuerUrl to the https defaults via explicit unset control', async () => {
    const cases: Array<{ field: string; value: string; fallback: string }> = [
      { field: 'apiBaseUrl', value: 'https://api.example.test/v1', fallback: 'https://api.omnara.com/v1' },
      { field: 'issuerUrl', value: 'https://app.example.test', fallback: 'https://app.omnara.com' },
    ];
    for (const testCase of cases) {
      const mutate = vi.fn((..._args: any[]) => Promise.resolve(true));
      const { view } = mountPage({
        value: { [testCase.field]: testCase.value },
        user: { [testCase.field]: testCase.value },
        revision: 3,
        mutate,
      });
      expect(resetButtons(view, testCase.field)).toHaveLength(1);
      await clickReset(view, testCase.field);
      expect(mutate).toHaveBeenCalledTimes(1);
      expect(mutate.mock.calls[0]?.[0]).toEqual([{ op: 'unset', path: [testCase.field] }]);
      expect(mutate.mock.calls[0]?.[1]).toBe(3);
      expect(controlFor(view.tree, testCase.field).props.value).toBe(testCase.fallback);
      expect(saveButton(view).props.disabled).toBe(true);
    }
    const { view } = mountPage({ value: FULL_SNAPSHOT_VALUE, user: {}, revision: 3 });
    expect(resetButtons(view, 'apiBaseUrl')).toHaveLength(1);
    expect(resetButtons(view, 'issuerUrl')).toHaveLength(1);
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
    expect(findAll(root, (el) => typeof el.props['data-field'] === 'string')).toHaveLength(12);
    expect(textOf(root)).toMatch(/read-only/i);

    const controls = findAll(
      root,
      (el) =>
        ['input', 'select', 'button'].includes(String(el.type)) &&
        typeof el.props.id === 'string' &&
        String(el.props.id).startsWith('dsh-omnara-'),
    );
    expect(controls.length).toBeGreaterThanOrEqual(10);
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

  it('renders without throwing and keeps Save and Reset disabled when a host form mutate getter throws on the row page', async () => {
    const form = makeThrowingMutateForm(makeSnapshot());
    let view!: MiniMount;
    expect(() => {
      view = miniReact.mount(capturedComponent, { view: 'page', form });
    }).not.toThrow();
    const root = asElement(view.tree);
    expect(findAll(root, (el) => typeof el.props['data-field'] === 'string')).toHaveLength(12);
    expect(controlFor(root, 'defaultOrgId').props.value).toBe('org_x');
    toggleSwitch(view, 'streamDeltas');
    const save = saveButton(view);
    expect(save.props.disabled).toBe(true);
    const reset = firstElement(resetButtons(view, 'defaultOrgId'), 'reset button');
    expect(reset.props.disabled).toBe(true);

    let saveResult: unknown;
    expect(() => {
      saveResult = save.props.onClick({ preventDefault() {} });
    }).not.toThrow();
    if (saveResult && typeof (saveResult as Promise<void>).then === 'function') {
      await saveResult;
    }
    let resetResult: unknown;
    expect(() => {
      resetResult = reset.props.onClick({ preventDefault() {} });
    }).not.toThrow();
    if (resetResult && typeof (resetResult as Promise<void>).then === 'function') {
      await resetResult;
    }
    view.render();
    expect(findAll(view.tree, (el) => el.props.role === 'alert')).toHaveLength(0);
  });

  it('renders without throwing and keeps Save and Reset disabled when a host form mutate getter throws on the bundle page', async () => {
    const configForms = { get: vi.fn(() => makeFakeController(makeSnapshot()).controller) };
    const { bundle } = applyWithConfigForms(configForms);
    const form = makeThrowingMutateForm(makeSnapshot());
    let view!: MiniMount;
    expect(() => {
      view = miniReact.mount(bundle, { view: 'page', form });
    }).not.toThrow();
    expect(configForms.get).not.toHaveBeenCalled();
    const root = asElement(view.tree);
    expect(findAll(root, (el) => typeof el.props['data-field'] === 'string')).toHaveLength(12);
    expect(controlFor(root, 'defaultOrgId').props.value).toBe('org_x');
    toggleSwitch(view, 'streamDeltas');
    const save = saveButton(view);
    expect(save.props.disabled).toBe(true);
    const reset = firstElement(resetButtons(view, 'defaultOrgId'), 'reset button');
    expect(reset.props.disabled).toBe(true);

    let saveResult: unknown;
    expect(() => {
      saveResult = save.props.onClick({ preventDefault() {} });
    }).not.toThrow();
    if (saveResult && typeof (saveResult as Promise<void>).then === 'function') {
      await saveResult;
    }
    let resetResult: unknown;
    expect(() => {
      resetResult = reset.props.onClick({ preventDefault() {} });
    }).not.toThrow();
    if (resetResult && typeof (resetResult as Promise<void>).then === 'function') {
      await resetResult;
    }
    view.render();
    expect(findAll(view.tree, (el) => el.props.role === 'alert')).toHaveLength(0);
  });

  it('degrades to schema defaults without throwing when snapshot value getters throw', () => {
    const value: Record<string, any> = { maxEventsPerRead: 250 };
    Object.defineProperty(value, 'defaultOrgId', {
      get() {
        throw new Error('value field getter boom');
      },
    });
    let view!: MiniMount;
    expect(() => {
      view = mountPage({ value, user: {}, revision: 3 }).view;
    }).not.toThrow();
    const root = asElement(view.tree);
    expect(controlFor(root, 'defaultOrgId').props.value).toBe('');
    expect(controlFor(root, 'maxEventsPerRead').props.value).toBe('250');
    expect(controlFor(root, 'streamDeltas').props['aria-checked']).toBe(false);

    const snapshot = makeSnapshot();
    Object.defineProperty(snapshot, 'value', {
      get() {
        throw new Error('value container getter boom');
      },
    });
    let snapshotView!: MiniMount;
    expect(() => {
      snapshotView = miniReact.mount(capturedComponent, {
        view: 'page',
        form: { state: snapshot, mutate: vi.fn((..._args: any[]) => Promise.resolve(true)) },
      });
    }).not.toThrow();
    const snapshotRoot = asElement(snapshotView.tree);
    expect(controlFor(snapshotRoot, 'defaultOrgId').props.value).toBe('');
    expect(controlFor(snapshotRoot, 'maxEventsPerRead').props.value).toBe('50');
  });

  it('renders without throwing or diagnostic when namespace entries or arrays throw on access', () => {
    const throwingEntry: Record<string, any> = {};
    Object.defineProperty(throwingEntry, 'ns', {
      get() {
        throw new Error('ns getter boom');
      },
    });
    const throwingIndex = new Proxy([{ ns: 'omnara-x' }] as unknown[], {
      get(target, property, receiver) {
        if (property === '0') throw new Error('index getter boom');
        return Reflect.get(target, property, receiver);
      },
    });
    const throwingLength = new Proxy([{ ns: 'omnara-x' }] as unknown[], {
      get(target, property, receiver) {
        if (property === 'length') throw new Error('length getter boom');
        return Reflect.get(target, property, receiver);
      },
    });
    const cases: Array<{ label: string; namespaces: unknown }> = [
      { label: 'throwing entry ns getter', namespaces: [throwingEntry] },
      { label: 'throwing array index getter', namespaces: throwingIndex },
      { label: 'throwing array length getter', namespaces: throwingLength },
    ];
    for (const testCase of cases) {
      const harness = makeFakeController(
        makeSnapshot({ status: 'loading', value: {}, user: {} }),
      );
      const { bundle } = applyWithConfigForms({
        describe: () => ({ getSnapshot: () => ({ view: { namespaces: testCase.namespaces } }) }),
        get: vi.fn(() => harness.controller),
      });
      let view!: MiniMount;
      expect(() => {
        view = miniReact.mount(bundle, { view: 'page' });
      }, testCase.label).not.toThrow();
      const root = asElement(view.tree);
      expect(textOf(root), testCase.label).toMatch(/loading/i);
      expect(diagnostics(root), testCase.label).toHaveLength(0);
    }
  });

  it('renders without throwing when the snapshot user object throws on own-property checks', () => {
    const user = new Proxy(
      {},
      {
        getOwnPropertyDescriptor() {
          throw new Error('user trap boom');
        },
      },
    );
    let view!: MiniMount;
    expect(() => {
      view = mountPage({ value: {}, user, revision: 3 }).view;
    }).not.toThrow();
    const root = asElement(view.tree);
    expect(findAll(root, (el) => typeof el.props['data-field'] === 'string')).toHaveLength(12);
    expect(resetButtons(view, 'defaultOrgId')).toHaveLength(0);
  });
});

const FULL_SNAPSHOT_VALUE = {
  allowArchiveWithoutAsk: false,
  allowCronDeleteWithoutAsk: false,
  permissionMode: 'ask-destructive',
  defaultOrgId: 'org_x',
  defaultProjectId: 'proj_y',
  streamDeltas: false,
  maxEventsPerRead: 50,
  defaultWaitTimeoutMs: 30000,
  notifyDebounceMs: 1500,
  maxAutoWakesPerHour: 30,
  apiBaseUrl: 'https://api.omnara.com/v1',
  issuerUrl: 'https://app.omnara.com',
};

function makeSnapshot(overrides: Record<string, any> = {}): Record<string, any> {
  return {
    status: 'ready',
    revision: 7,
    writable: true,
    value: { ...FULL_SNAPSHOT_VALUE },
    base: { ...FULL_SNAPSHOT_VALUE },
    user: { defaultOrgId: 'org_x' },
    ...overrides,
  };
}

interface FakeControllerHarness {
  controller: {
    getSnapshot: any;
    subscribe: any;
    mutate: any;
    dispose: any;
  };
  unsubscribe: any;
  notify: (next: any) => void;
}

function makeFakeController(initialSnapshot: any): FakeControllerHarness {
  let current = initialSnapshot;
  const listeners: Array<() => void> = [];
  const unsubscribe = vi.fn();
  const controller = {
    getSnapshot: vi.fn(() => current),
    subscribe: vi.fn((listener: () => void) => {
      listeners.push(listener);
      return unsubscribe;
    }),
    mutate: vi.fn((..._args: any[]) => Promise.resolve(true)),
    dispose: vi.fn(),
  };
  return {
    controller,
    unsubscribe,
    notify(next: any) {
      current = next;
      for (const listener of listeners) listener();
    },
  };
}

function applyWithConfigForms(configForms: any): {
  row: (props: Record<string, any>) => FakeElement | string;
  bundle: (props: Record<string, any>) => FakeElement | string;
} {
  const locale = { register: vi.fn() };
  const slots = {
    inject: vi.fn((_name: string, invoke: () => unknown) => invoke()),
    register: vi.fn(),
  };
  moduleExports.apply({ locale, slots, configForms });
  return {
    row: slots.register.mock.calls[0]?.[1],
    bundle: slots.register.mock.calls[1]?.[1],
  };
}

function diagnostics(tree: FakeElement | string): FakeElement[] {
  return findAll(
    tree,
    (el) =>
      typeof el.props.className === 'string' &&
      el.props.className.includes('dsh-omnara-diagnostic'),
  );
}

function describeCtx(namespaces: unknown): { describe: any } {
  return {
    describe: vi.fn(() => ({
      getSnapshot: () => ({ view: { namespaces } }),
    })),
  };
}

describe('bundle configure page (plugins.bundle.config)', () => {
  it('resolves the shared controller, hydrates 12 fields, saves and resets through it, and only unsubscribes on unmount', async () => {
    const harness = makeFakeController(makeSnapshot());
    const configForms = { get: vi.fn(() => harness.controller) };
    const { bundle } = applyWithConfigForms(configForms);

    const view = miniReact.mount(bundle, { view: 'page' });
    expect(configForms.get).toHaveBeenCalledWith('dsh-omnara');
    const root = asElement(view.tree);
    expect(findAll(root, (el) => typeof el.props['data-field'] === 'string')).toHaveLength(12);
    expect(controlFor(root, 'defaultOrgId').props.value).toBe('org_x');
    expect(controlFor(root, 'maxEventsPerRead').props.value).toBe('50');
    expect(harness.controller.subscribe).toHaveBeenCalledTimes(1);
    expect(harness.controller.dispose).not.toHaveBeenCalled();

    toggleSwitch(view, 'streamDeltas');
    await clickSave(view);
    expect(harness.controller.mutate).toHaveBeenCalledTimes(1);
    expect(harness.controller.mutate.mock.calls[0]?.[0]).toEqual([
      { op: 'set', path: ['streamDeltas'], value: true },
    ]);
    expect(harness.controller.mutate.mock.calls[0]?.[1]).toBe(7);

    await clickReset(view, 'defaultOrgId');
    expect(harness.controller.mutate).toHaveBeenCalledTimes(2);
    expect(harness.controller.mutate.mock.calls[1]?.[0]).toEqual([
      { op: 'unset', path: ['defaultOrgId'] },
    ]);
    expect(harness.controller.mutate.mock.calls[1]?.[1]).toBe(7);
    expect(harness.controller.dispose).not.toHaveBeenCalled();

    view.unmount();
    expect(harness.unsubscribe).toHaveBeenCalledTimes(1);
    expect(harness.controller.dispose).not.toHaveBeenCalled();
  });

  it('re-renders with the new snapshot when the shared controller notifies', () => {
    const harness = makeFakeController(makeSnapshot());
    const configForms = { get: vi.fn(() => harness.controller) };
    const { bundle } = applyWithConfigForms(configForms);
    const view = miniReact.mount(bundle, { view: 'page' });
    expect(controlFor(view.tree, 'streamDeltas').props['aria-checked']).toBe(false);
    expect(controlFor(view.tree, 'maxEventsPerRead').props.value).toBe('50');

    harness.notify(
      makeSnapshot({
        revision: 8,
        value: { ...FULL_SNAPSHOT_VALUE, streamDeltas: true, maxEventsPerRead: 250 },
      }),
    );
    view.render();

    expect(controlFor(view.tree, 'streamDeltas').props['aria-checked']).toBe(true);
    expect(controlFor(view.tree, 'maxEventsPerRead').props.value).toBe('250');
    expect(harness.controller.subscribe).toHaveBeenCalledTimes(1);
    expect(harness.controller.dispose).not.toHaveBeenCalled();
  });

  it('renders the localized summary one-liner with no controls and no subscription side effects', () => {
    const harness = makeFakeController(makeSnapshot());
    const configForms = { get: vi.fn(() => harness.controller) };
    const { bundle } = applyWithConfigForms(configForms);
    const t = (key: string): string => (key === 'summary' ? 'Custom bundle summary' : key);
    const view = miniReact.mount(bundle, { view: 'summary', t });
    const root = asElement(view.tree);
    expect(
      findAll(root, (el) => ['form', 'input', 'select', 'button'].includes(String(el.type))),
    ).toHaveLength(0);
    expect(textOf(root)).toContain('Custom bundle summary');
    expect(configForms.get).not.toHaveBeenCalled();
    expect(harness.controller.subscribe).not.toHaveBeenCalled();
    expect(harness.controller.dispose).not.toHaveBeenCalled();
    view.unmount();
    expect(harness.unsubscribe).not.toHaveBeenCalled();
  });

  it('keeps view summary free of diagnostics even when namespaces mismatch', () => {
    const { bundle } = applyWithConfigForms(describeCtx(['omnara-x']));
    const view = miniReact.mount(bundle, { view: 'summary' });
    const root = asElement(view.tree);
    expect(diagnostics(root)).toHaveLength(0);
    expect(textOf(root)).toContain(capturedDictionaries.en.summary);
    expect(textOf(root)).not.toContain('omnara-x');
  });

  it('renders the honest formUnavailable note without throwing when configForms or get is missing or throws', () => {
    const cases: Array<{ label: string; configForms: any }> = [
      { label: 'missing configForms', configForms: undefined },
      { label: 'missing get', configForms: {} },
      {
        label: 'throwing get',
        configForms: {
          get: vi.fn(() => {
            throw new Error('get boom');
          }),
        },
      },
      { label: 'get returns undefined', configForms: { get: vi.fn(() => undefined) } },
    ];
    for (const testCase of cases) {
      const { bundle } = applyWithConfigForms(testCase.configForms);
      const view = miniReact.mount(bundle, { view: 'page' });
      const root = asElement(view.tree);
      expect(root.type, testCase.label).toBe('div');
      expect(
        findAll(root, (el) => ['input', 'select', 'button', 'textarea'].includes(String(el.type))),
        testCase.label,
      ).toHaveLength(0);
      const text = textOf(root);
      expect(text, testCase.label).toMatch(/Plugins list/i);
      expect(text, testCase.label).toMatch(/unavailable/i);
      expect(diagnostics(root), testCase.label).toHaveLength(0);
    }
  });

  it('handles writable:false, loading, and unavailable snapshots from the shared controller', () => {
    {
      const harness = makeFakeController(makeSnapshot({ writable: false }));
      const { bundle } = applyWithConfigForms({ get: vi.fn(() => harness.controller) });
      const view = miniReact.mount(bundle, { view: 'page' });
      const root = asElement(view.tree);
      expect(findAll(root, (el) => typeof el.props['data-field'] === 'string')).toHaveLength(12);
      expect(textOf(root)).toMatch(/read-only/i);
      const controls = findAll(
        root,
        (el) =>
          ['input', 'select', 'button'].includes(String(el.type)) &&
          typeof el.props.id === 'string' &&
          String(el.props.id).startsWith('dsh-omnara-'),
      );
      expect(controls.length).toBeGreaterThanOrEqual(10);
      for (const control of controls) expect(control.props.disabled).toBe(true);
      expect(saveButton(view).props.disabled).toBe(true);
    }
    {
      const harness = makeFakeController(makeSnapshot({ status: 'loading', value: {}, user: {} }));
      const { bundle } = applyWithConfigForms({ get: vi.fn(() => harness.controller) });
      const view = miniReact.mount(bundle, { view: 'page' });
      const root = asElement(view.tree);
      expect(
        findAll(root, (el) => ['input', 'select', 'button'].includes(String(el.type))),
      ).toHaveLength(0);
      expect(textOf(root)).toMatch(/loading/i);
      expect(diagnostics(root)).toHaveLength(0);
    }
    {
      const harness = makeFakeController(
        makeSnapshot({ status: 'unavailable', value: {}, user: {} }),
      );
      const { bundle } = applyWithConfigForms({ get: vi.fn(() => harness.controller) });
      const view = miniReact.mount(bundle, { view: 'page' });
      const root = asElement(view.tree);
      expect(
        findAll(root, (el) => ['input', 'select', 'button'].includes(String(el.type))),
      ).toHaveLength(0);
      expect(textOf(root)).toMatch(/unavailable/i);
      expect(diagnostics(root)).toHaveLength(0);
    }
  });

  it('uses a host-supplied props.form as-is without resolving the shared controller', async () => {
    const harness = makeFakeController(makeSnapshot());
    const configForms = { get: vi.fn(() => harness.controller) };
    const { bundle } = applyWithConfigForms(configForms);
    const mutate = vi.fn((..._args: any[]) => Promise.resolve(true));
    const view = miniReact.mount(bundle, {
      view: 'page',
      form: { state: makeSnapshot(), mutate },
    });
    expect(configForms.get).not.toHaveBeenCalled();
    expect(harness.controller.subscribe).not.toHaveBeenCalled();
    expect(findAll(view.tree, (el) => typeof el.props['data-field'] === 'string')).toHaveLength(12);
    toggleSwitch(view, 'streamDeltas');
    await clickSave(view);
    expect(mutate).toHaveBeenCalledTimes(1);
    expect(harness.controller.mutate).not.toHaveBeenCalled();
    view.unmount();
    expect(harness.unsubscribe).not.toHaveBeenCalled();
  });

  it('resolves the shared controller on every render so a late controller recovers the form', () => {
    const harness = makeFakeController(makeSnapshot());
    let calls = 0;
    const get = vi.fn(() => {
      calls += 1;
      return calls === 1 ? undefined : harness.controller;
    });
    const { bundle } = applyWithConfigForms({ get });
    const view = miniReact.mount(bundle, { view: 'page' });
    let root = asElement(view.tree);
    expect(findAll(root, (el) => typeof el.props['data-field'] === 'string')).toHaveLength(0);
    expect(textOf(root)).toMatch(/unavailable/i);
    expect(harness.controller.subscribe).not.toHaveBeenCalled();

    view.rerender();

    root = asElement(view.tree);
    expect(findAll(root, (el) => typeof el.props['data-field'] === 'string')).toHaveLength(12);
    expect(controlFor(root, 'defaultOrgId').props.value).toBe('org_x');
    expect(harness.controller.subscribe).toHaveBeenCalledTimes(1);
    expect(harness.controller.dispose).not.toHaveBeenCalled();
  });

  it('swaps subscriptions when the resolved controller identity changes across renders', async () => {
    const harnessA = makeFakeController(
      makeSnapshot({
        revision: 7,
        value: { ...FULL_SNAPSHOT_VALUE, defaultOrgId: 'org_a' },
      }),
    );
    const harnessB = makeFakeController(
      makeSnapshot({
        revision: 11,
        value: { ...FULL_SNAPSHOT_VALUE, defaultOrgId: 'org_b' },
      }),
    );
    const { bundle } = applyWithConfigForms({ get: vi.fn(() => harnessA.controller) });
    const view = miniReact.mount(bundle, { view: 'page' });
    expect(harnessA.controller.subscribe).toHaveBeenCalledTimes(1);
    expect(controlFor(view.tree, 'defaultOrgId').props.value).toBe('org_a');

    // The cache is keyed by the configForms service instance, so a provider swap is modeled
    // by applying a new context whose configForms service returns a different controller.
    applyWithConfigForms({ get: vi.fn(() => harnessB.controller) });
    view.rerender();

    expect(harnessA.unsubscribe).toHaveBeenCalledTimes(1);
    expect(harnessB.controller.subscribe).toHaveBeenCalledTimes(1);
    expect(harnessA.controller.dispose).not.toHaveBeenCalled();
    expect(harnessB.controller.dispose).not.toHaveBeenCalled();
    expect(controlFor(view.tree, 'defaultOrgId').props.value).toBe('org_b');

    toggleSwitch(view, 'streamDeltas');
    await clickSave(view);
    expect(harnessB.controller.mutate).toHaveBeenCalledTimes(1);
    expect(harnessB.controller.mutate.mock.calls[0]?.[1]).toBe(11);
    expect(harnessA.controller.mutate).not.toHaveBeenCalled();

    view.unmount();
    expect(harnessA.unsubscribe).toHaveBeenCalledTimes(1);
    expect(harnessB.unsubscribe).toHaveBeenCalledTimes(1);
    expect(harnessA.controller.dispose).not.toHaveBeenCalled();
    expect(harnessB.controller.dispose).not.toHaveBeenCalled();
  });

  it('renders the new controller snapshot on the first commit after a configForms swap before deferred effects run', () => {
    const harnessA = makeFakeController(
      makeSnapshot({
        revision: 7,
        value: { ...FULL_SNAPSHOT_VALUE, defaultOrgId: 'org_a', maxEventsPerRead: 50 },
      }),
    );
    const harnessB = makeFakeController(
      makeSnapshot({
        revision: 11,
        value: { ...FULL_SNAPSHOT_VALUE, defaultOrgId: 'org_b', maxEventsPerRead: 250 },
      }),
    );
    const { bundle } = applyWithConfigForms({ get: vi.fn(() => harnessA.controller) });
    const view = miniReact.mount(bundle, { view: 'page' }, { deferEffects: true });
    view.flushEffects();
    expect(controlFor(view.tree, 'defaultOrgId').props.value).toBe('org_a');
    expect(controlFor(view.tree, 'maxEventsPerRead').props.value).toBe('50');

    applyWithConfigForms({ get: vi.fn(() => harnessB.controller) });
    view.rerender({ view: 'page' }, { flush: false });

    const root = asElement(view.tree);
    expect(controlFor(root, 'defaultOrgId').props.value).toBe('org_b');
    expect(controlFor(root, 'maxEventsPerRead').props.value).toBe('250');
    expect(controlFor(root, 'defaultOrgId').props.value).not.toBe('org_a');
  });

  it('moves subscriptions from the old controller to the new controller only when deferred effects flush after a swap', () => {
    const harnessA = makeFakeController(
      makeSnapshot({
        revision: 7,
        value: { ...FULL_SNAPSHOT_VALUE, defaultOrgId: 'org_a' },
      }),
    );
    const harnessB = makeFakeController(
      makeSnapshot({
        revision: 11,
        value: { ...FULL_SNAPSHOT_VALUE, defaultOrgId: 'org_b' },
      }),
    );
    const { bundle } = applyWithConfigForms({ get: vi.fn(() => harnessA.controller) });
    const view = miniReact.mount(bundle, { view: 'page' }, { deferEffects: true });
    view.flushEffects();
    expect(harnessA.controller.subscribe).toHaveBeenCalledTimes(1);
    expect(harnessA.unsubscribe).not.toHaveBeenCalled();

    applyWithConfigForms({ get: vi.fn(() => harnessB.controller) });
    view.rerender({ view: 'page' }, { flush: false });
    expect(controlFor(view.tree, 'defaultOrgId').props.value).toBe('org_b');
    expect(harnessA.unsubscribe).not.toHaveBeenCalled();
    expect(harnessB.controller.subscribe).not.toHaveBeenCalled();

    view.flushEffects();
    expect(harnessA.unsubscribe).toHaveBeenCalledTimes(1);
    expect(harnessB.controller.subscribe).toHaveBeenCalledTimes(1);
    expect(harnessA.controller.dispose).not.toHaveBeenCalled();
    expect(harnessB.controller.dispose).not.toHaveBeenCalled();
    expect(controlFor(view.tree, 'defaultOrgId').props.value).toBe('org_b');

    view.unmount();
    expect(harnessA.unsubscribe).toHaveBeenCalledTimes(1);
    expect(harnessB.unsubscribe).toHaveBeenCalledTimes(1);
    expect(harnessA.controller.dispose).not.toHaveBeenCalled();
    expect(harnessB.controller.dispose).not.toHaveBeenCalled();
  });

  it('keeps one controller identity and subscription when a non-caching provider returns fresh objects', () => {
    let current = makeSnapshot();
    const listeners: Array<() => void> = [];
    const unsubscribe = vi.fn();
    const subscribe = vi.fn((listener: () => void) => {
      listeners.push(listener);
      return unsubscribe;
    });
    const get = vi.fn(() => ({
      getSnapshot: () => ({ ...current }),
      subscribe,
      mutate: vi.fn(() => Promise.resolve(true)),
      dispose: vi.fn(),
    }));
    const { bundle } = applyWithConfigForms({ get });
    const view = miniReact.mount(bundle, { view: 'page' });
    expect(findAll(view.tree, (el) => typeof el.props['data-field'] === 'string')).toHaveLength(12);
    expect(get).toHaveBeenCalledTimes(1);
    expect(subscribe).toHaveBeenCalledTimes(1);

    const notify = (next: Record<string, any>): void => {
      current = next;
      for (const listener of listeners) listener();
    };
    notify(
      makeSnapshot({ revision: 8, value: { ...FULL_SNAPSHOT_VALUE, streamDeltas: true } }),
    );
    view.render();
    notify(
      makeSnapshot({
        revision: 9,
        value: { ...FULL_SNAPSHOT_VALUE, streamDeltas: true, defaultOrgId: 'org_y' },
      }),
    );
    view.render();
    toggleSwitch(view, 'allowArchiveWithoutAsk');
    expect(() => view.render()).not.toThrow();

    expect(get).toHaveBeenCalledTimes(1);
    expect(subscribe).toHaveBeenCalledTimes(1);
    expect(unsubscribe).not.toHaveBeenCalled();
    const root = asElement(view.tree);
    expect(findAll(root, (el) => typeof el.props['data-field'] === 'string')).toHaveLength(12);
    expect(controlFor(root, 'defaultOrgId').props.value).toBe('org_y');
    expect(controlFor(root, 'streamDeltas').props['aria-checked']).toBe(true);

    view.unmount();
    expect(unsubscribe).toHaveBeenCalledTimes(1);
  });

  it('re-resolves the controller when the configForms service instance is replaced and never disposes either controller', () => {
    const harnessA = makeFakeController(
      makeSnapshot({
        revision: 7,
        value: { ...FULL_SNAPSHOT_VALUE, defaultOrgId: 'org_a' },
      }),
    );
    const harnessB = makeFakeController(
      makeSnapshot({
        revision: 11,
        value: { ...FULL_SNAPSHOT_VALUE, defaultOrgId: 'org_b' },
      }),
    );
    const configFormsA = { get: vi.fn(() => harnessA.controller) };
    const { bundle } = applyWithConfigForms(configFormsA);
    const view = miniReact.mount(bundle, { view: 'page' });
    expect(controlFor(view.tree, 'defaultOrgId').props.value).toBe('org_a');
    expect(configFormsA.get).toHaveBeenCalledTimes(1);
    expect(harnessA.controller.subscribe).toHaveBeenCalledTimes(1);

    const configFormsB = { get: vi.fn(() => harnessB.controller) };
    const { bundle: bundleB } = applyWithConfigForms(configFormsB);
    expect(bundleB).toBe(bundle);
    view.rerender();

    expect(configFormsA.get).toHaveBeenCalledTimes(1);
    expect(configFormsB.get).toHaveBeenCalledTimes(1);
    expect(harnessA.unsubscribe).toHaveBeenCalledTimes(1);
    expect(harnessB.controller.subscribe).toHaveBeenCalledTimes(1);
    expect(harnessA.controller.dispose).not.toHaveBeenCalled();
    expect(harnessB.controller.dispose).not.toHaveBeenCalled();
    expect(controlFor(view.tree, 'defaultOrgId').props.value).toBe('org_b');
    expect(findAll(view.tree, (el) => typeof el.props['data-field'] === 'string')).toHaveLength(12);

    view.unmount();
    expect(harnessA.unsubscribe).toHaveBeenCalledTimes(1);
    expect(harnessB.unsubscribe).toHaveBeenCalledTimes(1);
    expect(harnessA.controller.dispose).not.toHaveBeenCalled();
    expect(harnessB.controller.dispose).not.toHaveBeenCalled();
  });

  it('renders without throwing and disables Save and Reset when the controller mutate getter throws', () => {
    const harness = makeFakeController(makeSnapshot());
    const controller: any = {
      getSnapshot: harness.controller.getSnapshot,
      subscribe: harness.controller.subscribe,
      dispose: harness.controller.dispose,
    };
    Object.defineProperty(controller, 'mutate', {
      get() {
        throw new Error('mutate getter boom');
      },
    });
    const { bundle } = applyWithConfigForms({ get: vi.fn(() => controller) });
    const view = miniReact.mount(bundle, { view: 'page' });
    const root = asElement(view.tree);
    expect(findAll(root, (el) => typeof el.props['data-field'] === 'string')).toHaveLength(12);
    expect(controlFor(root, 'defaultOrgId').props.value).toBe('org_x');
    toggleSwitch(view, 'streamDeltas');
    expect(saveButton(view).props.disabled).toBe(true);
    expect(resetButtons(view, 'defaultOrgId')[0]?.props.disabled).toBe(true);
    expect(() => view.unmount()).not.toThrow();
  });

  it('renders without throwing and skips subscription when the controller subscribe getter throws', () => {
    const harness = makeFakeController(makeSnapshot());
    const controller: any = {
      getSnapshot: harness.controller.getSnapshot,
      mutate: harness.controller.mutate,
      dispose: harness.controller.dispose,
    };
    Object.defineProperty(controller, 'subscribe', {
      get() {
        throw new Error('subscribe getter boom');
      },
    });
    const { bundle } = applyWithConfigForms({ get: vi.fn(() => controller) });
    const view = miniReact.mount(bundle, { view: 'page' });
    const root = asElement(view.tree);
    expect(findAll(root, (el) => typeof el.props['data-field'] === 'string')).toHaveLength(12);
    expect(controlFor(root, 'defaultOrgId').props.value).toBe('org_x');
    expect(() => view.unmount()).not.toThrow();
  });

  it('renders without throwing when the controller snapshot status getter throws', () => {
    const harness = makeFakeController(makeSnapshot());
    const snapshot: any = { ...makeSnapshot() };
    Object.defineProperty(snapshot, 'status', {
      get() {
        throw new Error('status getter boom');
      },
    });
    const controller = {
      ...harness.controller,
      getSnapshot: vi.fn(() => snapshot),
    };
    const { bundle } = applyWithConfigForms({ get: vi.fn(() => controller) });
    const view = miniReact.mount(bundle, { view: 'page' });
    const root = asElement(view.tree);
    expect(findAll(root, (el) => typeof el.props['data-field'] === 'string')).toHaveLength(12);
    expect(controlFor(root, 'defaultOrgId').props.value).toBe('org_x');
    expect(() => view.unmount()).not.toThrow();
  });

  it('unmounts without throwing when the subscribe disposer object dispose getter throws', () => {
    const harness = makeFakeController(makeSnapshot());
    const disposer: any = {};
    Object.defineProperty(disposer, 'dispose', {
      get() {
        throw new Error('dispose getter boom');
      },
    });
    const controller = {
      ...harness.controller,
      subscribe: vi.fn(() => disposer),
    };
    const { bundle } = applyWithConfigForms({ get: vi.fn(() => controller) });
    const view = miniReact.mount(bundle, { view: 'page' });
    expect(findAll(view.tree, (el) => typeof el.props['data-field'] === 'string')).toHaveLength(12);
    expect(() => view.unmount()).not.toThrow();
  });

  it('clears only its own active context when the bundle slot disposer runs and keeps component identity stable', () => {
    const harnessA = makeFakeController(
      makeSnapshot({
        revision: 7,
        value: { ...FULL_SNAPSHOT_VALUE, defaultOrgId: 'org_a' },
      }),
    );
    const configFormsA = { get: vi.fn(() => harnessA.controller) };
    const underlyingDisposeA = vi.fn();
    let bundleDisposerA: unknown;
    const slotsA = {
      inject: vi.fn((name: string, invoke: () => unknown) => {
        const result = invoke();
        if (name === 'plugins.bundle.config') bundleDisposerA = result;
        return result;
      }),
      register: vi.fn((options: { name: string }, _component: unknown) =>
        options.name === 'plugins.bundle.config' ? underlyingDisposeA : vi.fn(),
      ),
    };
    moduleExports.apply({ locale: { register: vi.fn() }, slots: slotsA, configForms: configFormsA });
    const bundleA = slotsA.register.mock.calls.find(
      (call: any[]) => call[0]?.name === 'plugins.bundle.config',
    )?.[1] as (props: Record<string, any>) => FakeElement | string;
    expect(typeof bundleA).toBe('function');
    expect(bundleA).toBe(capturedBundleComponent);
    expect(typeof bundleDisposerA).toBe('function');
    expect(underlyingDisposeA).not.toHaveBeenCalled();

    expect(() => (bundleDisposerA as () => void)()).not.toThrow();
    expect(underlyingDisposeA).toHaveBeenCalledTimes(1);
    expect(configFormsA.get).not.toHaveBeenCalled();

    const viewAfterDispose = miniReact.mount(bundleA, { view: 'page' });
    expect(configFormsA.get).not.toHaveBeenCalled();
    expect(
      findAll(viewAfterDispose.tree, (el) => typeof el.props['data-field'] === 'string'),
    ).toHaveLength(0);
    expect(textOf(asElement(viewAfterDispose.tree))).toMatch(/unavailable/i);
    viewAfterDispose.unmount();

    const harnessB = makeFakeController(
      makeSnapshot({
        revision: 11,
        value: { ...FULL_SNAPSHOT_VALUE, defaultOrgId: 'org_b' },
      }),
    );
    const configFormsB = { get: vi.fn(() => harnessB.controller) };
    const slotsB = {
      inject: vi.fn((_name: string, invoke: () => unknown) => invoke()),
      register: vi.fn((_options: { name: string }, _component: unknown) => () => undefined),
    };
    moduleExports.apply({ locale: { register: vi.fn() }, slots: slotsB, configForms: configFormsB });
    const bundleB = slotsB.register.mock.calls.find(
      (call: any[]) => call[0]?.name === 'plugins.bundle.config',
    )?.[1];
    expect(bundleB).toBe(bundleA);

    expect(() => (bundleDisposerA as () => void)()).not.toThrow();
    expect(underlyingDisposeA).toHaveBeenCalledTimes(2);

    const viewB = miniReact.mount(bundleA, { view: 'page' });
    expect(configFormsB.get).toHaveBeenCalledTimes(1);
    expect(controlFor(viewB.tree, 'defaultOrgId').props.value).toBe('org_b');
    viewB.unmount();
  });

  it('recovers when configForms.get throws on mount and returns a controller on a later render', () => {
    const harness = makeFakeController(makeSnapshot());
    let attempts = 0;
    const get = vi.fn(() => {
      attempts += 1;
      if (attempts === 1) throw new Error('get boom');
      return harness.controller;
    });
    const { bundle } = applyWithConfigForms({ get });
    const view = miniReact.mount(bundle, { view: 'page' });
    let root = asElement(view.tree);
    expect(findAll(root, (el) => typeof el.props['data-field'] === 'string')).toHaveLength(0);
    expect(textOf(root)).toMatch(/unavailable/i);

    view.rerender();

    root = asElement(view.tree);
    expect(findAll(root, (el) => typeof el.props['data-field'] === 'string')).toHaveLength(12);
    expect(controlFor(root, 'defaultOrgId').props.value).toBe('org_x');
    expect(harness.controller.subscribe).toHaveBeenCalledTimes(1);
  });

  it('calls dispose on an object disposer returned by subscribe when unmounting', () => {
    const harness = makeFakeController(makeSnapshot());
    const disposer = { dispose: vi.fn() };
    const controller = {
      ...harness.controller,
      subscribe: vi.fn(() => disposer),
    };
    const { bundle } = applyWithConfigForms({ get: vi.fn(() => controller) });
    const view = miniReact.mount(bundle, { view: 'page' });
    expect(findAll(view.tree, (el) => typeof el.props['data-field'] === 'string')).toHaveLength(12);
    expect(controller.subscribe).toHaveBeenCalledTimes(1);
    expect(disposer.dispose).not.toHaveBeenCalled();
    expect(() => view.unmount()).not.toThrow();
    expect(disposer.dispose).toHaveBeenCalledTimes(1);
    expect(controller.dispose).not.toHaveBeenCalled();
  });

  it('renders the snapshot and unmounts cleanly when subscribe throws', () => {
    const harness = makeFakeController(makeSnapshot());
    const controller = {
      ...harness.controller,
      subscribe: vi.fn(() => {
        throw new Error('subscribe boom');
      }),
    };
    const { bundle } = applyWithConfigForms({ get: vi.fn(() => controller) });
    const view = miniReact.mount(bundle, { view: 'page' });
    const root = asElement(view.tree);
    expect(findAll(root, (el) => typeof el.props['data-field'] === 'string')).toHaveLength(12);
    expect(controlFor(root, 'defaultOrgId').props.value).toBe('org_x');
    expect(controller.subscribe).toHaveBeenCalledTimes(1);
    expect(() => view.unmount()).not.toThrow();
  });

  it('keeps Save disabled without conflict text when the resolved controller has no callable mutate', () => {
    const cases: Array<{ label: string; strip: (controller: any) => void }> = [
      {
        label: 'missing mutate',
        strip: (controller) => {
          delete controller.mutate;
        },
      },
      {
        label: 'non-function mutate',
        strip: (controller) => {
          controller.mutate = 'not-a-function';
        },
      },
    ];
    for (const testCase of cases) {
      const harness = makeFakeController(makeSnapshot());
      testCase.strip(harness.controller);
      const { bundle } = applyWithConfigForms({ get: vi.fn(() => harness.controller) });
      const view = miniReact.mount(bundle, { view: 'page' });
      const root = asElement(view.tree);
      expect(findAll(root, (el) => typeof el.props['data-field'] === 'string'), testCase.label).toHaveLength(12);
      expect(controlFor(root, 'defaultOrgId').props.value, testCase.label).toBe('org_x');

      toggleSwitch(view, 'streamDeltas');
      const save = saveButton(view);
      expect(save.props.disabled, `${testCase.label} save disabled`).toBe(true);
      expect(textOf(view.tree), testCase.label).not.toContain(capturedDictionaries.en['error.conflict']);
      expect(findAll(view.tree, (el) => el.props.role === 'alert'), testCase.label).toHaveLength(0);
    }
  });

  it('does not render error.conflict when the disabled Save handler is invoked', async () => {
    const harness = makeFakeController(makeSnapshot());
    delete (harness.controller as any).mutate;
    const { bundle } = applyWithConfigForms({ get: vi.fn(() => harness.controller) });
    const view = miniReact.mount(bundle, { view: 'page' });
    toggleSwitch(view, 'streamDeltas');
    const save = saveButton(view);
    expect(save.props.disabled).toBe(true);

    const result = save.props.onClick({ preventDefault() {} });
    if (result && typeof result.then === 'function') await result;
    view.render();

    expect(textOf(view.tree)).not.toContain(capturedDictionaries.en['error.conflict']);
    expect(findAll(view.tree, (el) => el.props.role === 'alert')).toHaveLength(0);
    expect(textOf(view.tree)).not.toContain(capturedDictionaries.en['error.saveFailed']);
  });

  it('keeps Reset disabled and silent when the resolved controller has no callable mutate', async () => {
    const cases: Array<{ label: string; strip: (controller: any) => void }> = [
      {
        label: 'missing mutate',
        strip: (controller) => {
          delete controller.mutate;
        },
      },
      {
        label: 'non-function mutate',
        strip: (controller) => {
          controller.mutate = 'not-a-function';
        },
      },
    ];
    for (const testCase of cases) {
      const harness = makeFakeController(makeSnapshot());
      testCase.strip(harness.controller);
      const { bundle } = applyWithConfigForms({ get: vi.fn(() => harness.controller) });
      const view = miniReact.mount(bundle, { view: 'page' });
      const root = asElement(view.tree);
      expect(findAll(root, (el) => typeof el.props['data-field'] === 'string'), testCase.label).toHaveLength(12);
      expect(controlFor(root, 'defaultOrgId').props.value, testCase.label).toBe('org_x');

      const resets = resetButtons(view, 'defaultOrgId');
      expect(resets, testCase.label).toHaveLength(1);
      const reset = resets[0]!;
      expect(reset.props.disabled, `${testCase.label} reset disabled`).toBe(true);

      const result = reset.props.onClick({ preventDefault: {} });
      if (result && typeof result.then === 'function') await result;
      view.render();

      expect(textOf(view.tree), testCase.label).not.toContain(capturedDictionaries.en['error.saveFailed']);
      expect(findAll(view.tree, (el) => el.props.role === 'alert'), testCase.label).toHaveLength(0);
      expect(harness.controller.subscribe, testCase.label).toHaveBeenCalledTimes(1);
      expect(harness.controller.dispose, testCase.label).not.toHaveBeenCalled();

      toggleSwitch(view, 'streamDeltas');
      expect(saveButton(view).props.disabled, `${testCase.label} save disabled`).toBe(true);
    }
  });

  it('ignores store notifications delivered after unmount', () => {
    const harness = makeFakeController(makeSnapshot());
    const { bundle } = applyWithConfigForms({ get: vi.fn(() => harness.controller) });
    let renders = 0;
    const tracking = (props: Record<string, any>): FakeElement | string => {
      renders += 1;
      return bundle(props);
    };
    const view = miniReact.mount(tracking, { view: 'page' });
    expect(controlFor(view.tree, 'streamDeltas').props['aria-checked']).toBe(false);
    view.unmount();
    expect(harness.unsubscribe).toHaveBeenCalledTimes(1);
    const rendersAfterUnmount = renders;
    expect(() =>
      harness.notify(
        makeSnapshot({
          revision: 9,
          value: { ...FULL_SNAPSHOT_VALUE, streamDeltas: true },
        }),
      ),
    ).not.toThrow();
    expect(renders).toBe(rendersAfterUnmount);
  });
});

describe('namespace diagnostics', () => {
  it('surfaces schemaDecodeFailed when namespaces already include dsh-omnara but status stays loading', () => {
    const harness = makeFakeController(makeSnapshot({ status: 'loading', value: {}, user: {} }));
    const configForms = {
      ...describeCtx([{ ns: 'dsh-omnara' }]),
      get: vi.fn(() => harness.controller),
    };
    const { bundle } = applyWithConfigForms(configForms);
    const view = miniReact.mount(bundle, { view: 'page' });
    const root = asElement(view.tree);
    expect(textOf(root)).toMatch(/loading/i);
    const nodes = diagnostics(root);
    expect(nodes).toHaveLength(1);
    const expected = (capturedDictionaries.en['diagnostic.schemaDecodeFailed'] ?? '')
      .split('{ns}')
      .join('dsh-omnara');
    const diagnosticText = textOf(nodes[0]!);
    expect(diagnosticText).toContain(expected);
    expect(diagnosticText).toContain('dsh-omnara');
    expect(diagnosticText).toContain('@deepseek-ai/schemastery');
    expect(nodes[0]?.props.role).toBe('status');
    expect(String(nodes[0]?.props.className)).toContain('dsh-omnara-note');
    const statusParagraphs = findAll(root, (el) => el.type === 'p' && el.props.role === 'status');
    expect(statusParagraphs[0]).toBeDefined();
    expect(statusParagraphs[1]).toBe(nodes[0]);
  });

  it('surfaces the schema decode diagnostic on the row configure page too', () => {
    const configForms = describeCtx([{ ns: 'dsh-omnara' }]);
    const { row } = applyWithConfigForms(configForms);
    const view = miniReact.mount(row, makePageProps({ status: 'loading', value: {} }));
    const root = asElement(view.tree);
    const nodes = diagnostics(root);
    expect(nodes).toHaveLength(1);
    const expected = (capturedDictionaries.en['diagnostic.schemaDecodeFailed'] ?? '')
      .split('{ns}')
      .join('dsh-omnara');
    expect(textOf(nodes[0]!)).toContain(expected);
    expect(textOf(root)).toMatch(/loading/i);
  });

  it('surfaces namespaceMismatch with only omnara-related candidates', () => {
    const harness = makeFakeController(
      makeSnapshot({ status: 'unavailable', value: {}, user: {} }),
    );
    const configForms = {
      ...describeCtx([{ ns: 'dsh-omnara-2' }, 'other-plugin', { ns: 'secret-foo' }]),
      get: vi.fn(() => harness.controller),
    };
    const { bundle } = applyWithConfigForms(configForms);
    const view = miniReact.mount(bundle, { view: 'page' });
    const root = asElement(view.tree);
    const nodes = diagnostics(root);
    expect(nodes).toHaveLength(1);
    const text = textOf(nodes[0]!);
    expect(text).toContain('dsh-omnara-2');
    expect(text).toContain('dsh-omnara');
    expect(text).toContain('cordis.patch.yml');
    expect(text).not.toContain('other-plugin');
    expect(text).not.toContain('secret-foo');
    const expected = (capturedDictionaries.en['diagnostic.namespaceMismatch'] ?? '')
      .split('{expected}')
      .join('dsh-omnara')
      .split('{found}')
      .join('dsh-omnara-2');
    expect(text).toContain(expected);
  });

  it('caps mismatch candidates at 5 and truncates each candidate to 80 characters', () => {
    {
      const harness = makeFakeController(makeSnapshot({ status: 'loading', value: {}, user: {} }));
      const namespaces = [
        'omnara-1',
        'omnara-2',
        'omnara-3',
        'omnara-4',
        'omnara-5',
        'omnara-6',
        'omnara-7',
        'omnara-8',
      ];
      const { bundle } = applyWithConfigForms({
        ...describeCtx(namespaces),
        get: vi.fn(() => harness.controller),
      });
      const view = miniReact.mount(bundle, { view: 'page' });
      const text = textOf(asElement(view.tree));
      for (const kept of ['omnara-1', 'omnara-2', 'omnara-3', 'omnara-4', 'omnara-5']) {
        expect(text).toContain(kept);
      }
      for (const dropped of ['omnara-6', 'omnara-7', 'omnara-8']) {
        expect(text).not.toContain(dropped);
      }
    }
    {
      const harness = makeFakeController(makeSnapshot({ status: 'loading', value: {}, user: {} }));
      const longName = 'omnara-' + 'x'.repeat(193);
      expect(longName.length).toBe(200);
      const { bundle } = applyWithConfigForms({
        ...describeCtx([{ ns: longName }]),
        get: vi.fn(() => harness.controller),
      });
      const view = miniReact.mount(bundle, { view: 'page' });
      const text = textOf(asElement(view.tree));
      expect(text).toContain(Array.from(longName).slice(0, 80).join(''));
      expect(text).not.toContain(Array.from(longName).slice(0, 81).join(''));
      expect(text).not.toContain(longName);
    }
  });

  it('clips long mismatch candidates on code points without splitting surrogate pairs', () => {
    for (const testCase of [
      { label: 'under limit astral namespace', repeat: 60 },
      { label: 'over limit astral namespace', repeat: 100 },
    ]) {
      const harness = makeFakeController(
        makeSnapshot({ status: 'loading', value: {}, user: {} }),
      );
      const namespace = 'omnara-' + '\u{1F600}'.repeat(testCase.repeat);
      const { bundle } = applyWithConfigForms({
        ...describeCtx([{ ns: namespace }]),
        get: vi.fn(() => harness.controller),
      });
      const view = miniReact.mount(bundle, { view: 'page' });
      const root = asElement(view.tree);
      const nodes = diagnostics(root);
      expect(nodes, testCase.label).toHaveLength(1);
      const diagnosticText = textOf(nodes[0]!);
      expect(diagnosticText, testCase.label).not.toMatch(
        /[\uD800-\uDFFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/u,
      );
      const namespacePoints = Array.from(namespace);
      const expectedCandidate =
        namespacePoints.length <= 80
          ? namespace
          : namespacePoints.slice(0, 80).join('');
      expect(Array.from(expectedCandidate).length, testCase.label).toBe(
        Math.min(namespacePoints.length, 80),
      );
      expect(diagnosticText, testCase.label).toContain(expectedCandidate);
      if (namespacePoints.length > 80) {
        expect(diagnosticText, testCase.label).not.toContain(
          namespacePoints.slice(0, 81).join(''),
        );
        expect(diagnosticText, testCase.label).not.toContain(namespace);
      }
    }
  });

  it('de-duplicates mismatch candidates before applying the 5-candidate cap', () => {
    const harness = makeFakeController(makeSnapshot({ status: 'loading', value: {}, user: {} }));
    const namespaces = [
      'omnara-dup',
      'omnara-dup',
      'omnara-dup',
      'omnara-dup',
      'omnara-dup',
      'omnara-real',
    ];
    const { bundle } = applyWithConfigForms({
      ...describeCtx(namespaces),
      get: vi.fn(() => harness.controller),
    });
    const view = miniReact.mount(bundle, { view: 'page' });
    const root = asElement(view.tree);
    const nodes = diagnostics(root);
    expect(nodes).toHaveLength(1);
    const text = textOf(nodes[0]!);
    expect(text).toContain('omnara-dup, omnara-real');
    expect(text).not.toContain('omnara-dup, omnara-dup');
    const expected = (capturedDictionaries.en['diagnostic.namespaceMismatch'] ?? '')
      .split('{expected}')
      .join('dsh-omnara')
      .split('{found}')
      .join('omnara-dup, omnara-real');
    expect(text).toContain(expected);
  });

  it('renders no diagnostic when the expected namespace is present or no omnara candidate exists', () => {
    {
      const harness = makeFakeController(makeSnapshot());
      const { bundle } = applyWithConfigForms({
        ...describeCtx([{ ns: 'dsh-omnara' }]),
        get: vi.fn(() => harness.controller),
      });
      const view = miniReact.mount(bundle, { view: 'page' });
      const root = asElement(view.tree);
      expect(findAll(root, (el) => typeof el.props['data-field'] === 'string')).toHaveLength(12);
      expect(diagnostics(root)).toHaveLength(0);
    }
    {
      const harness = makeFakeController(makeSnapshot({ status: 'loading', value: {}, user: {} }));
      const { bundle } = applyWithConfigForms({
        ...describeCtx(['other-plugin', 'secret-foo']),
        get: vi.fn(() => harness.controller),
      });
      const view = miniReact.mount(bundle, { view: 'page' });
      const root = asElement(view.tree);
      expect(textOf(root)).toMatch(/loading/i);
      expect(diagnostics(root)).toHaveLength(0);
    }
  });

  it('does not render schemaDecodeFailed or namespaceMismatch outside the loading state', () => {
    for (const status of ['unavailable', 'ready']) {
      const harness = makeFakeController(makeSnapshot({ status, value: {}, user: {} }));
      const { bundle } = applyWithConfigForms({
        ...describeCtx([{ ns: 'dsh-omnara' }]),
        get: vi.fn(() => harness.controller),
      });
      const view = miniReact.mount(bundle, { view: 'page' });
      expect(diagnostics(asElement(view.tree)), status).toHaveLength(0);
    }
    {
      const { bundle } = applyWithConfigForms({
        ...describeCtx([{ ns: 'dsh-omnara' }]),
        get: vi.fn(() => undefined),
      });
      const view = miniReact.mount(bundle, { view: 'page' });
      expect(diagnostics(asElement(view.tree))).toHaveLength(0);
    }
  });

  it('never throws and renders the normal page when describe is absent, garbage, or throws', () => {
    const makeReady = (): any => makeFakeController(makeSnapshot()).controller;
    const cases: Array<{ label: string; configForms: any }> = [
      { label: 'describe missing', configForms: { get: vi.fn(makeReady) } },
      {
        label: 'describe throws',
        configForms: {
          describe: () => {
            throw new Error('describe boom');
          },
          get: vi.fn(makeReady),
        },
      },
      {
        label: 'getSnapshot throws',
        configForms: {
          describe: () => ({
            getSnapshot: () => {
              throw new Error('snapshot boom');
            },
          }),
          get: vi.fn(makeReady),
        },
      },
      { label: 'describe returns a number', configForms: { describe: () => 7, get: vi.fn(makeReady) } },
      {
        label: 'getSnapshot returns null',
        configForms: { describe: () => ({ getSnapshot: () => null }), get: vi.fn(makeReady) },
      },
      {
        label: 'view is a string',
        configForms: {
          describe: () => ({ getSnapshot: () => ({ view: 'nope' }) }),
          get: vi.fn(makeReady),
        },
      },
      {
        label: 'namespaces is not an array',
        configForms: {
          describe: () => ({ getSnapshot: () => ({ view: { namespaces: 'nope' } }) }),
          get: vi.fn(makeReady),
        },
      },
    ];
    for (const testCase of cases) {
      const { bundle } = applyWithConfigForms(testCase.configForms);
      const view = miniReact.mount(bundle, { view: 'page' });
      const root = asElement(view.tree);
      expect(
        findAll(root, (el) => typeof el.props['data-field'] === 'string'),
        testCase.label,
      ).toHaveLength(12);
      expect(diagnostics(root), testCase.label).toHaveLength(0);
    }
    {
      const harness = makeFakeController(makeSnapshot({ status: 'loading', value: {}, user: {} }));
      const { bundle } = applyWithConfigForms({
        describe: () => {
          throw new Error('describe boom');
        },
        get: vi.fn(() => harness.controller),
      });
      const view = miniReact.mount(bundle, { view: 'page' });
      const root = asElement(view.tree);
      expect(textOf(root)).toMatch(/loading/i);
      expect(diagnostics(root)).toHaveLength(0);
    }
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
    expect(pkg.version).toBe('0.14.0');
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
      inject: [
        '@deepseek-ai/dsh-client-locale',
        '@deepseek-ai/dsh-client-ui-settings',
        '@deepseek-ai/dsh-client-ui-plugin-manager',
      ],
    });
    expect(Object.keys(pkg.dsh?.client ?? {})).toEqual(['platform', 'inject']);
    expect(pkg.dsh?.client).not.toHaveProperty('immediately');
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
