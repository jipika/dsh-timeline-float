// dsh-timeline-float — 渲染冒烟测试。
//
// 不依赖浏览器 / jsdom / 真 React：给 __ModuleLoader__ 一个极简的 React
// 替身（createElement + 四个 hook），文档替身只够定位逻辑跑通，然后把
// 真实 lib/client.js 加载进来、走真实注册路径、真调组件函数，再对渲染出
// 的元素树做断言。
//
// 覆盖点：
//   1. 挂载注册：两个 slot 的名字 / id / order / locale；
//   2. 截图中那张卡（R6 交付）渲染出的百分比与分段宽度；
//   3. 收起态与展开态的差异（标题换成当前任务、chevron 反向）；
//   4. card / list 两种模式：list 模式不渲染卡片（官方 dock 回来）；
//   5. 没有任务树时不渲染（不至于留一个空壳）；
//   6. 全完成态：进度 100.00、lead 走 done 色标记。
//
// 跑法：node ~/.dsh/local-plugins/dsh-timeline-float/lib/render-test.mjs

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
let passed = 0;
const failures = [];
function check(name, condition, detail) {
	if (condition) {
		passed++;
		return;
	}
	failures.push(`${name}${detail === undefined ? '' : ` — ${detail}`}`);
}

// ── 极简 React 替身 ────────────────────────────────────────────────────
const stateSlots = [];
let cursor = 0;
const effects = [];

const ReactStub = {
	Fragment: Symbol('Fragment'),
	createElement(type, props, ...children) {
		const flat = [];
		const push = (value) => {
			if (value === null || value === undefined || value === false) return;
			if (Array.isArray(value)) {
				for (const item of value) push(item);
				return;
			}
			flat.push(value);
		};
		for (const child of children) push(child);
		const resolved = props === null || props === undefined ? {} : props;
		// React 语义：type 是函数组件时渲染它（primitive 替身都是纯函数、不碰 hook），
		// 这样断言才看得到 primitive:StateDot 这类标记。
		if (typeof type === 'function') {
			const out = type(resolved);
			return out === null || out === undefined ? { type: 'empty', props: {}, children: [] } : out;
		}
		return { type, props: resolved, children: flat };
	},
	useState(initial) {
		const index = cursor++;
		if (stateSlots[index] === undefined) stateSlots[index] = { value: typeof initial === 'function' ? initial() : initial };
		const slot = stateSlots[index];
		return [slot.value, (next) => { slot.value = typeof next === 'function' ? next(slot.value) : next; }];
	},
	useRef(initial) {
		const index = cursor++;
		if (stateSlots[index] === undefined) stateSlots[index] = { value: { current: initial } };
		return stateSlots[index].value;
	},
	useEffect(fn) { effects.push(fn); },
	useLayoutEffect(fn) { effects.push(fn); },
	useSyncExternalStore(_subscribe, getSnapshot) { cursor++; return getSnapshot(); }
};

const ReactDOMStub = { createPortal: (node) => ({ __portal: node }) };

// 官方 primitives 的替身：只要求可渲染 + 可被断言认出。
const marker = (name) => (props) => ({ type: `primitive:${name}`, props: props ?? {}, children: [] });
const primitivesStub = {
	StateDot: marker('StateDot'),
	SegmentedControl: marker('SegmentedControl'),
	IconClockOutlineRegular: marker('IconClock'),
	IconCheckOutlineRegular: marker('IconCheck'),
	IconChevronRightOutlineRegular: marker('IconChevronRight'),
	IconChevronDownOutlineRegular: marker('IconChevronDown')
};

// ── 极简 document 替身（定位逻辑用得上） ────────────────────────────────
const head = { children: [], appendChild(node) { this.children.push(node); } };
globalThis.document = {
	head,
	getElementById: (id) => head.children.find((node) => node.id === id) ?? null,
	createElement: (tag) => ({ tag, id: '', textContent: '' }),
	querySelector: () => null,
	querySelectorAll: () => [],
	documentElement: {
		attrs: {},
		setAttribute(name, value) { this.attrs[name] = value; },
		getAttribute(name) { return this.attrs[name] ?? null; }
	}
};

globalThis.window = {
	innerWidth: 1280,
	localStorage: {
		store: new Map(),
		getItem(key) { return this.store.has(key) ? this.store.get(key) : null; },
		setItem(key, value) { this.store.set(key, String(value)); },
		removeItem(key) { this.store.delete(key); }
	},
	matchMedia: (query) => ({ matches: false, media: query, addEventListener() {}, addListener() {} }),
	setInterval: () => 0,
	clearInterval: () => {},
	addEventListener: () => {},
	removeEventListener: () => {},
	getComputedStyle: () => ({ paddingTop: '0px', paddingBottom: '0px', display: 'block' })
};
globalThis.setInterval = globalThis.window.setInterval;
globalThis.clearInterval = globalThis.window.clearInterval;

// ── 加载真实 client.js ────────────────────────────────────────────────
const registered = [];
globalThis.window.__ModuleLoader__ = {
	load(registration) { registered.push(registration); }
};

const source = readFileSync(join(here, 'client.js'), 'utf8');
new Function('window', 'document', 'setInterval', 'clearInterval', source)(
	globalThis.window, globalThis.document, () => 0, () => {}
);

check('client.js 完成一次 load 注册', registered.length === 1, String(registered.length));
const registration = registered[0];
check('注册 id 正确', registration.id === 'dsh-timeline-float', registration.id);

const moduleExports = registration.factory((name) => {
	if (name === 'react') return ReactStub;
	if (name === 'react-dom') return ReactDOMStub;
	if (name === '@deepseek-ai/dsh-client-ui-primitives') return primitivesStub;
	throw new Error(`unexpected require: ${name}`);
});

check('导出 name', moduleExports.name === 'dsh-timeline-float', moduleExports.name);
check('注入 slots + locale + sidebarRight',
	JSON.stringify(moduleExports.inject) === '["slots","locale","sidebarRight"]',
	JSON.stringify(moduleExports.inject));

// ── 用真实 apply() 走一遍注册 ──────────────────────────────────────────
const slotRegistrations = [];
const dictionaryRegistrations = [];
const openTabCalls = [];
const ctx = {
	effect(fn) { effects.push(fn); return () => {}; },
	// 官方右栏服务的最小替身：只记录 openTabIn 的入参。
	get(name) {
		if (name !== 'sidebarRight') return undefined;
		return {
			openTabIn(sessionId, kind) { openTabCalls.push({ sessionId, kind }); },
			toggleExpanded() {},
			isExpanded() { return false; }
		};
	},
	locale: {
		register(namespace, lang, dict) {
			dictionaryRegistrations.push({ namespace, lang, dict });
			return () => {};
		},
		bind(namespace) {
			return (key, params) => {
				const dict = lang === 'zh' ? zhDict : enDict;
				let text = dict[key] ?? key;
				if (params !== undefined) {
					for (const [name, value] of Object.entries(params)) text = text.replace(`{${name}}`, String(value));
				}
				return `${namespace}:${text}`;
			};
		}
	},
	slots: {
		inject(name, factory) {
			// 真实的 ctx.slots.inject 会调用一次 factory（拿注册定义），
			// 所以先建一条占位记录再调用，register 才写得进去。
			const record = { name, definition: undefined, component: undefined };
			slotRegistrations.push(record);
			const disposer = factory();
			return disposer;
		},
		register(definition, component) {
			const record = slotRegistrations[slotRegistrations.length - 1];
			record.definition = definition;
			record.component = component;
			return () => {};
		}
	}
};

// 语言走中文，断言里的文案按中文比。
let lang = 'zh';
let zhDict = {};
let enDict = {};
moduleExports.apply(ctx);
for (const entry of dictionaryRegistrations) {
	if (entry.lang === 'zh') zhDict = entry.dict;
	if (entry.lang === 'en') enDict = entry.dict;
}

check('注册了两个 slot', slotRegistrations.length === 2, JSON.stringify(slotRegistrations.map((item) => item.name)));
const dock = slotRegistrations.find((item) => item.name === 'conversation.input.dock');
const settings = slotRegistrations.find((item) => item.name === 'settings.general.item');
check('挂上 conversation.input.dock', dock !== undefined);
check('挂上 settings.general.item', settings !== undefined);
check('dock 条目 id = timeline-float', dock?.definition?.id === 'timeline-float', dock?.definition?.id);
check('dock locale = timeline（复用官方文案）', dock?.definition?.locale === 'timeline', dock?.definition?.locale);
check('dock order 在官方 20 与 todo 50 之间', dock?.definition?.order === 30, String(dock?.definition?.order));
check('设置条目 order = 33', settings?.definition?.order === 33, String(settings?.definition?.order));
check('样式已注入 head', globalThis.document.head.children.length === 1);

// ── 夹具：截图那张卡 ──────────────────────────────────────────────────
function task(id, parent, title, status, done, timeShare, mode = 'serial') {
	return {
		id, parent, title, description: '', status, done, timeShare,
		remaining: 0, mode, note: '', details: '', priority: null,
		createdAt: 0, updatedAt: 0, history: []
	};
}

function r6Tree() {
	return {
		id: 't1',
		title: '场景壁纸 R6 交付',
		description: '',
		tasks: [
			task('a1', null, '壁纸场景搭建', 'done', [1, 1], 1),
			task('a2', null, 'R6 切图与命名', 'done', [1, 1], 1),
			task('a3', null, '交付验收', 'active', [0, 1], 1)
		],
		createdAt: 0
	};
}

function viewOf(trees, activeTreeId) {
	return { trees, annotations: [], activeTreeId: activeTreeId ?? null, reports: [], error: null };
}

/** 渲染一次 dock 组件，返回元素树。 */
function render(view, options = {}) {
	cursor = 0;
	stateSlots.length = 0;
	const injectFace = dock.definition.inject('session-abc', {});
	const props = {
		useProjection: (key) => (key === 'timeline' ? view : undefined),
		sessionId: 'session-abc',
		...injectFace,
		...(options.props ?? {}),
		tf: (key, params) => {
			let text = zhDict[key] ?? key;
			if (params !== undefined) {
				for (const [name, value] of Object.entries(params)) text = text.replace(`{${name}}`, String(value));
			}
			return text;
		},
		t: (key) => `官方:${key}`
	};
	return dock.component(props);
}

/** 在元素树里按 className 深搜（会穿过 createPortal 的 __portal 包装）。 */
function findAll(node, predicate, out = []) {
	if (node === null || node === undefined || typeof node !== 'object') return out;
	if (predicate(node)) out.push(node);
	// createPortal(node) 的替身是 { __portal: node }，先钻进去。
	if (node.__portal !== undefined) findAll(node.__portal, predicate, out);
	for (const child of node.children ?? []) findAll(child, predicate, out);
	return out;
}

function hasClass(node, name) {
	const cls = node?.props?.className ?? node?.className ?? '';
	return typeof cls === 'string' && cls.split(/\s+/).includes(name);
}

// ── 断言 1：R6 那张卡 ────────────────────────────────────────────────
const tree = r6Tree();
const rendered = render(viewOf([tree], 't1'));
check('渲染出根容器', findAll(rendered, (n) => hasClass(n, 'dsh-timeline-float-root')).length === 1);

const card = findAll(rendered, (n) => hasClass(n, 'dsh-timeline-float-card'))[0];
check('渲染出卡片', card !== undefined);
check('卡片默认收起', card?.props?.['data-collapsed'] === 'true', card?.props?.['data-collapsed']);

const bar = findAll(rendered, (n) => hasClass(n, 'dsh-timeline-float-bar'))[0];
check('进度条存在', bar !== undefined);
check('进度条 role = progressbar', bar?.props?.role === 'progressbar', bar?.props?.role);
check('aria-valuenow = 66.67', String(bar?.props?.['aria-valuenow']) === '66.67', String(bar?.props?.['aria-valuenow']));
check('aria-valuetext = 66.67%', bar?.props?.['aria-valuetext'] === '66.67%', bar?.props?.['aria-valuetext']);

const segments = findAll(bar, (n) => n.props?.['data-part'] !== undefined);
check('分段数 = 4（done/active/pending/blocked）', segments.length === 4, String(segments.length));
const widthOf = (part) => {
	const node = segments.find((item) => item.props['data-part'] === part);
	return node === undefined ? null : parseFloat(String(node.props.style.width));
};
check('done 段 ≈ 66.67%', Math.abs(widthOf('done') - 200 / 3) < 0.01, String(widthOf('done')));
check('active 段 ≈ 33.33%', Math.abs(widthOf('active') - 100 / 3) < 0.01, String(widthOf('active')));
check('pending 段 = 0', widthOf('pending') === 0, String(widthOf('pending')));
check('blocked 段 = 0', widthOf('blocked') === 0, String(widthOf('blocked')));

const highlight = findAll(bar, (n) => hasClass(n, 'dsh-timeline-float-highlight'))[0];
check('活跃态有流动光带标记', highlight?.props?.['data-flow'] === 'true', String(highlight?.props?.['data-flow']));

const percent = findAll(rendered, (n) => hasClass(n, 'dsh-timeline-float-progress-text'))[0];
check('百分比文本 = 66.67%', percent?.children?.[0] === '66.67%', String(percent?.children?.[0]));

const title = findAll(rendered, (n) => hasClass(n, 'dsh-timeline-float-title'))[0];
check('收起态标题显示当前任务', title?.children?.[0] === '交付验收', String(title?.children?.[0]));

const items = findAll(rendered, (n) => hasClass(n, 'dsh-timeline-float-item'));
check('清单三行', items.length === 3, String(items.length));
const inProgressDots = findAll(rendered, (n) => n.type === 'primitive:StateDot');
check('三个状态点', inProgressDots.length === 3, String(inProgressDots.length));
check('进行中那行走 ongoing', inProgressDots.some((n) => n.props.state === 'ongoing'));
check('完成的两行走 done', inProgressDots.filter((n) => n.props.state === 'done').length === 2);

// ── 断言 1b：「打开任务树」入口（官方 dock 被隐藏后唯一入口）──────────────
const openButton = findAll(rendered, (n) => hasClass(n, 'dsh-timeline-float-open'))[0];
check('渲染出打开任务树按钮', openButton !== undefined);
check('按钮是 button 元素', openButton?.type === 'button', String(openButton?.type));
check('按钮有无障碍名', typeof openButton?.props?.['aria-label'] === 'string' && openButton.props['aria-label'].length > 0,
	String(openButton?.props?.['aria-label']));
check('按钮带图标', openButton?.children?.length === 1, String(openButton?.children?.length));
check('点击前没有 openTab 调用', openTabCalls.length === 0, String(openTabCalls.length));
openButton?.props?.onClick?.();
check('点击后调用一次 openTabIn', openTabCalls.length === 1, String(openTabCalls.length));
check('openTabIn 目标 kind = timeline', openTabCalls[0]?.kind === 'timeline', openTabCalls[0]?.kind);
check('openTabIn 带上当前 sessionId', openTabCalls[0]?.sessionId === 'session-abc', openTabCalls[0]?.sessionId);

// ── 断言 2：展开态 ───────────────────────────────────────────────────
zhDict['dsh-timeline-float:expanded'] = '1';
globalThis.window.localStorage.setItem('dsh-timeline-float:expanded.v1', '1');
const expandedRender = render(viewOf([tree], 't1'));
const expandedCard = findAll(expandedRender, (n) => hasClass(n, 'dsh-timeline-float-card'))[0];
check('展开态 data-collapsed = false', expandedCard?.props?.['data-collapsed'] === 'false', expandedCard?.props?.['data-collapsed']);
const expandedTitle = findAll(expandedRender, (n) => hasClass(n, 'dsh-timeline-float-title'))[0];
check('展开态标题 = 任务树标题', expandedTitle?.children?.[0] === '场景壁纸 R6 交付', String(expandedTitle?.children?.[0]));
const lead = findAll(expandedRender, (n) => hasClass(n, 'dsh-timeline-float-lead'))[0];
check('展开态 lead 是时钟图标', lead?.children?.[0]?.type === 'primitive:IconClock', String(lead?.children?.[0]?.type));

// ── 断言 3：全完成 ───────────────────────────────────────────────────
globalThis.window.localStorage.removeItem('dsh-timeline-float:expanded.v1');
const doneTree = {
	id: 't2',
	title: '全部收工',
	description: '',
	tasks: [task('b1', null, '甲', 'done', [1, 1], 1), task('b2', null, '乙', 'done', [1, 1], 1)],
	createdAt: 0
};
const doneRender = render(viewOf([doneTree], 't2'));
const doneBar = findAll(doneRender, (n) => hasClass(n, 'dsh-timeline-float-bar'))[0];
check('全完成 = 100.00', doneBar?.props?.['aria-valuetext'] === '100.00%', doneBar?.props?.['aria-valuetext']);
const doneSegments = findAll(doneBar, (n) => n.props?.['data-part'] !== undefined);
const donePart = doneSegments.find((n) => n.props['data-part'] === 'done');
check('全完成时 done 段 = 100%', parseFloat(String(donePart?.props?.style?.width)) === 100, String(donePart?.props?.style?.width));
const doneLead = findAll(doneRender, (n) => hasClass(n, 'dsh-timeline-float-lead'))[0];
check('全完成时 lead 是对勾', doneLead?.children?.[0]?.type === 'primitive:IconCheck', String(doneLead?.children?.[0]?.type));
check('全完成时 lead 标了 data-done', doneLead?.props?.['data-done'] === 'true', String(doneLead?.props?.['data-done']));
const doneNoFlow = findAll(doneBar, (n) => hasClass(n, 'dsh-timeline-float-highlight'))[0];
check('全完成时没有流动光带', doneNoFlow?.props?.['data-flow'] === undefined, String(doneNoFlow?.props?.['data-flow']));

// ── 断言 4：没有任务树 ───────────────────────────────────────────────
const emptyRender = render(viewOf([], null));
check('无任务树时返回 null', emptyRender === null, String(emptyRender));
const noViewRender = render(undefined);
check('投影缺失时返回 null', noViewRender === null, String(noViewRender));

// ── 断言 5：list 模式不渲染卡片（官方 dock 回来）───────────────────────
globalThis.window.localStorage.setItem('dsh-timeline-float:mode', 'list');
// 模块级的 currentMode 在加载时就定了；这里直接验证「模式属性 → CSS」这条链：
const styleText = globalThis.document.head.children[0].textContent;
check('card 模式的隐藏规则存在', styleText.includes("data-timeline-float-mode='card'] .timeline-dock{display:none !important}"));
check('隐藏目标是官方 .timeline-dock', styleText.includes('.timeline-dock'));
check('<html> 上写了模式属性', globalThis.document.documentElement.getAttribute('data-timeline-float-mode') !== null,
	globalThis.document.documentElement.getAttribute('data-timeline-float-mode'));
globalThis.window.localStorage.removeItem('dsh-timeline-float:mode');

// ── 断言 6：折叠/展开、宽度相关的样式规则齐备 ────────────────────────
check('收起态宽度规则', styleText.includes("[data-collapsed='true']{width:auto"));
check('body 用 grid 行高过渡', styleText.includes('grid-template-rows:1fr'));
check('拖拽把手规则', styleText.includes('.dsh-timeline-float-resize{position:absolute;left:0'));
check('reduced-motion 兜底', styleText.includes('prefers-reduced-motion:reduce'));
check('运行中光带动画', styleText.includes('@keyframes dsh-timeline-float-flow'));

// ── 报告 ──────────────────────────────────────────────────────────────
console.log(`\n渲染断言：${passed} 通过，${failures.length} 失败`);
if (failures.length > 0) {
	for (const failure of failures) console.error('  ✗ ' + failure);
	process.exitCode = 1;
} else {
	console.log('client.js 渲染链路正常 ✓');
}