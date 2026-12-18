// dsh-timeline-float — browser half.
//
// 目标：把官方 Timeline 的进度条（`conversation.input.dock` 里那条
// 「场景壁纸 R6 交付 ▓▓▓▓░░ 66.67%」）搬到**会话右上角的悬浮卡片**，
// 做成和 dsh-todo-float 同一套观感的可收起卡片，并保留官方的
// 「输入框上方」形态作为可切换的另一档。
//
// 做法（零源码补丁，与 dsh-todo-float 同一套路）：
//   1. 往同一个 list slot `conversation.input.dock` 注册自己的条目
//      `timeline-float`，渲染一个 fixed 定位的卡片，贴住会话列右上角；
//   2. 注入一行 CSS 把官方那条 dock（`.timeline-dock`）在 card 模式下隐藏；
//      list 模式这条规则不生效，官方原样回来 —— 与 todo-float 的互斥逻辑同构；
//   3. 数据仍取自同一份投影 `useProjection("timeline")`。
//
// 与 todo-float 的关键差别：timeline 投影的 wire 只给 `view`
// （`{ trees, annotations, activeTreeId, reports, error }`），**没有预算好的
// 进度**。所以进度必须在客户端用 `measureAll` 现算 —— 算法在
// ./progress.mjs 里，与官方 `src/tasks.ts` 逐字同构，差分测试 389 断言全绿。
//
// 视觉规范：所有量都取自宿主，不自造档位。
//   · 卡片表面 = todo-float 同一组官方 token（bg-base 打底 + specific-menu 叠色
//     + menu-backdrop-filter，描边走 elevation），两卡并排时观感一致；
//   · 进度条 = 官方 `.timeline-progress` 的分段 DOM 与配色（done 成功色 /
//     active business / pending base / blocked 斜纹），只是尺寸按卡片调；
//   · 文案走官方 `timeline` 命名空间（`t('tasks')` = 「任务树」、
//     `t('openTaskTree')` = 「打开任务树」…），与官方 dock 逐字一致；
//   · 字号 = `--dsw-font-xs-13` / `--dsw-font-xs-strong-13`；
//   · 焦点环 = `--dsw-focus-ring-width` / `--dsw-focus-ring-color`；
//   · 动效 = 官方档位（120ms hover / 160ms 位移 + ease）。
//
// 回滚：删掉 profile `cordis.patch.yml` 里 id 为 `timeline-float` 的 insert
// 行，重启应用（官方 dock 立刻回来）。
window.__ModuleLoader__.load({
	id: "dsh-timeline-float",
	factory: (require) => {
		var module = { exports: {} };
		var exports = module.exports;
		Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });

		const React = require("react");
		const ReactDOM = require("react-dom");
		const primitives = require("@deepseek-ai/dsh-client-ui-primitives");
		const h = React.createElement;

		const STYLE_ID = "dsh-timeline-float-style";
		/** 官方命名空间：任务树文案逐字复用宿主字典。 */
		const TIMELINE_NS = "timeline";
		/** 本插件独有文案的命名空间。 */
		const LOCALE_NS = "timelineFloat";
		const zh = {
			"float.aria.toggle": "展开或收起任务进度",
			"float.aria.resize": "拖动调整宽度",
			"float.allDone": "全部完成 {done}/{total}",
			"float.noTree": "暂无任务树",
			"float.idle": "空闲",
			"float.openTree": "打开任务树",
			"settings.title": "任务进度显示位置",
			"settings.mode.card": "卡片（右上角）",
			"settings.mode.list": "列表（输入框上方）",
			"settings.mode.card.title": "任务进度显示在会话右上角的悬浮卡片里，点卡片头部可收起 / 展开。",
			"settings.mode.list.title": "恢复 DSH 原样式：进度条显示在输入框上方。",
			"settings.narrowFixed": "手机 / 窄屏固定为输入框上方（列表形态），此选择在电脑端生效。",
			"settings.stackHint": "与「任务清单」卡片同处右上角时自动纵向排列。"
		};
		const en = {
			"float.aria.toggle": "Expand or collapse task progress",
			"float.aria.resize": "Drag to resize",
			"float.allDone": "All done {done}/{total}",
			"float.noTree": "No task tree yet",
			"float.idle": "Idle",
			"float.openTree": "Open task tree",
			"settings.title": "Task progress placement",
			"settings.mode.card": "Card (top right)",
			"settings.mode.list": "List (above the input)",
			"settings.mode.card.title": "Shows task progress in a floating card at the top-right of the session; click its header to collapse or expand.",
			"settings.mode.list.title": "Restores the original DSH style: the progress bar above the input box.",
			"settings.narrowFixed": "On phones and narrow screens the list is always used (above the input); this choice applies on desktop.",
			"settings.stackHint": "Stacks below the To-do card automatically when both sit in the top-right corner."
		};

		const STORAGE_KEY = "dsh-timeline-float:expanded.v1";
		const MODE_STORAGE_KEY = "dsh-timeline-float:mode";
		const WIDTH_STORAGE_KEY = "dsh-timeline-float:width";
		const MIN_CARD_WIDTH = 240;
		const MAX_CARD_WIDTH = 560;
		const DEFAULT_CARD_WIDTH = 320;
		const MODE_ATTR = "data-timeline-float-mode";
		const MODE_CARD = "card";
		const MODE_LIST = "list";
		/** 与 dsh-todo-float / dsh-h5-adapter 同档断点。 */
		const NARROW_QUERY = "(max-width: 1023px)";
		const HEADER_OFFSET = 84;
		const MINI_CARD_HEIGHT = 32;
		/** 与 todo-float 同层：低于官方 overlayLayer 的 20。 */
		const CARD_Z_INDEX = 14;

		// ── 进度算法：与官方 src/tasks.ts 逐字同构 ────────────────────────
		// （见 ./progress.mjs 的完整注释与差分测试；此处内联一份，因为 client
		//   bundle 走 __ModuleLoader__，只能 require 平台包，不能 import 本地文件。）
		const progressStates = ["done", "active", "pending", "blocked"];

		function emptyParts() {
			return {
				done: { fraction: 0, leaves: 0, titles: [] },
				active: { fraction: 0, leaves: 0, titles: [] },
				pending: { fraction: 0, leaves: 0, titles: [] },
				blocked: { fraction: 0, leaves: 0, titles: [] }
			};
		}

		function remainderState(status) {
			return status === "active" || status === "blocked" ? status : "pending";
		}

		function measureAll(tasks, withParts) {
			const children = new Map();
			for (const task of tasks) {
				if (task.status === "retired") continue;
				const siblings = children.get(task.parent);
				if (siblings === undefined) children.set(task.parent, [task]);
				else siblings.push(task);
			}
			const result = new Map();
			const visit = (id, mode) => {
				const rows = children.get(id);
				if (rows === undefined) return undefined;
				const values = rows.map((task) => {
					const value = visit(task.id, task.mode) ?? {
						progress: task.status === "done" ? 1 : task.done[0] / task.done[1],
						remaining: task.status === "done" ? 0 : task.remaining,
						status: task.status
					};
					if (withParts && value.parts === undefined) {
						value.parts = emptyParts();
						value.parts.done.fraction = value.progress;
						value.parts[remainderState(value.status)].fraction = 1 - value.progress;
						const part = value.parts[value.status === "done" ? "done" : remainderState(value.status)];
						part.leaves = 1;
						part.titles = [task.title];
					}
					result.set(task.id, value);
					return { task, value };
				});
				const largest = Math.max(...rows.map((task) => task.timeShare));
				const total = values.reduce((sum, { task }) => sum + task.timeShare / largest, 0);
				const states = values.map(({ value }) => value.status);
				const status = states.every((state) => state === "done")
					? "done"
					: states.includes("active")
						? "active"
						: states.includes("blocked")
							? "blocked"
							: states.includes("paused")
								? "paused"
								: "pending";
				const durations = values.map(({ value }) => value.remaining ?? 0);
				const value = {
					progress:
						status === "done"
							? 1
							: Math.min(
								0.9999,
								values.reduce(
									(sum, { task, value: item }) => sum + (task.timeShare / largest) * item.progress,
									0
								) / total
							),
					remaining: values.some(({ value: item }) => item.remaining === null)
						? null
						: mode === "parallel"
							? Math.max(...durations)
							: durations.reduce((sum, duration) => sum + duration, 0),
					status
				};
				if (withParts) {
					const parts = emptyParts();
					for (const { task, value: item } of values) {
						const childParts = item.parts;
						for (const state of progressStates) {
							const part = childParts[state];
							parts[state].fraction += (task.timeShare / largest / total) * part.fraction;
							parts[state].leaves += part.leaves;
							parts[state].titles.push(...part.titles.slice(0, 6 - parts[state].titles.length));
						}
					}
					parts.done.fraction = value.progress;
					const rest = parts.active.fraction + parts.pending.fraction + parts.blocked.fraction;
					for (const state of ["active", "pending", "blocked"])
						parts[state].fraction = rest === 0 ? 0 : (parts[state].fraction / rest) * (1 - value.progress);
					if (rest === 0) parts[remainderState(status)].fraction = 1 - value.progress;
					value.parts = parts;
				}
				result.set(id, value);
				return value;
			};
			visit(null, "serial");
			return result;
		}

		function formatProgress(value, decimals) {
			const d = decimals === undefined ? 2 : decimals;
			const percent = Math.max(0, Math.min(1, value)) * 100;
			return Math.min(percent, value < 1 ? 100 - Math.pow(10, -d) : 100).toFixed(d);
		}

		// ── 样式 ──────────────────────────────────────────────────────────
		const CSS = [
			".dsh-timeline-float-root{position:fixed;z-index:" + CARD_Z_INDEX + ";display:flex;justify-content:flex-end;pointer-events:none}",
			// 表面三层与 todo-float 逐字同源：两卡上下并排时不会看出两套材质。
			".dsh-timeline-float-card{pointer-events:auto;box-sizing:border-box;position:relative;width:320px;min-width:240px;max-width:min(var(--dsh-timeline-float-width,320px),calc(100vw - 48px));border:0;border-radius:var(--dsw-radius-lg);background-color:var(--dsw-alias-bg-base);background-image:linear-gradient(var(--dsw-specific-menu,transparent),var(--dsw-specific-menu,transparent));backdrop-filter:var(--dsw-menu-backdrop-filter);--dsw-elevation-stroke-color:var(--dsw-alias-border-l1);box-shadow:var(--dsw-elevation-prominent);--dsh-scrollbar-thumb:var(--dsw-alias-scrollbar-bg-l2);--dsh-scrollbar-thumb-hover:var(--dsw-alias-scrollbar-hover-l2);overflow:hidden;transition:width 160ms ease}",
			".dsh-timeline-float-card[data-collapsed='true']{width:auto;min-width:0}",
			".dsh-timeline-float-body{display:grid;grid-template-rows:1fr;overflow:hidden;transition:grid-template-rows 160ms ease,opacity 120ms ease,visibility 0s}",
			".dsh-timeline-float-card[data-collapsed='true'] .dsh-timeline-float-body{grid-template-rows:0fr;opacity:0;visibility:hidden;width:0;transition:grid-template-rows 160ms ease,opacity 120ms ease,visibility 0s linear 160ms}",
			".dsh-timeline-float-body>.dsh-timeline-float-list{min-height:0}",
			".dsh-timeline-float-card[data-collapsed='true'] .dsh-timeline-float-resize{display:none}",
			".dsh-timeline-float-resize{position:absolute;left:0;top:0;bottom:0;width:8px;cursor:col-resize;touch-action:none;border:0;background:0 0}",
			".dsh-timeline-float-resize::after{content:'';position:absolute;left:3px;top:50%;width:2px;height:28px;margin-top:-14px;border-radius:var(--dsw-radius-xs);background:var(--dsw-alias-border-l2);opacity:0;transition:opacity 120ms ease,background 120ms ease}",
			".dsh-timeline-float-card:hover .dsh-timeline-float-resize::after{opacity:1}",
			".dsh-timeline-float-resize::before{content:'';position:absolute;left:-18px;right:-18px;top:0;bottom:0}",
			"@media(hover:none){.dsh-timeline-float-resize::after{opacity:1}}",
			"@media(pointer:coarse){.dsh-timeline-float-resize::after{opacity:1}}",
			".dsh-timeline-float-card[data-resizing='1']{transition:none;user-select:none;cursor:col-resize}",
			".dsh-timeline-float-card[data-resizing='1'] .dsh-timeline-float-resize::after{opacity:1;background:var(--dsw-alias-state-business-primary)}",
			".dsh-timeline-float-inner{box-sizing:border-box;display:flex;flex-direction:column;gap:8px;padding:6px 12px;transition:gap 160ms ease}",
			".dsh-timeline-float-card[data-collapsed='true'] .dsh-timeline-float-inner{gap:0}",
			".dsh-timeline-float-head{box-sizing:border-box;display:flex;align-items:center;gap:4px}",
			".dsh-timeline-float-header{box-sizing:border-box;display:flex;align-items:center;gap:10px;flex:1;min-width:0;padding:0;background:0 0;border:none;color:var(--dsw-alias-label-primary);text-align:left;cursor:pointer}",
			".dsh-timeline-float-header:focus-visible{outline:var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:-2px;border-radius:var(--dsw-radius-sm)}",
			// 「打开任务树」：card 模式下官方那条 dock 被隐藏了，这里是唯一入口。
			// 尺寸取官方 dock 的 action 按钮档（28×28 圆形 / label-secondary）。
			".dsh-timeline-float-open{display:grid;place-items:center;flex:none;width:28px;height:28px;padding:0;border:0;border-radius:999px;background:0 0;color:var(--dsw-alias-label-secondary);cursor:pointer;transition:background-color 120ms ease,color 120ms ease}",
			".dsh-timeline-float-open:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}",
			".dsh-timeline-float-open:active{background:var(--dsw-alias-interactive-bg-active)}",
			".dsh-timeline-float-open:focus-visible{outline:var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:-2px}",
			".dsh-timeline-float-lead{display:grid;place-items:center;flex:none;color:var(--dsw-alias-label-tertiary);transition:color 120ms ease}",
			".dsh-timeline-float-lead[data-done='true']{color:var(--dsw-alias-state-success-primary)}",
			".dsh-timeline-float-title{flex:none;font:var(--dsw-font-xs-strong-13);line-height:24px;color:var(--dsw-alias-label-primary);min-width:0;max-width:45%;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}",
			".dsh-timeline-float-progress-text{flex:none;min-width:0;overflow:hidden;white-space:nowrap;text-overflow:ellipsis;font:var(--dsw-font-xs-13);color:var(--dsw-alias-label-tertiary);transition:color 120ms ease;font-variant-numeric:tabular-nums}",
			".dsh-timeline-float-card[data-collapsed='true'] .dsh-timeline-float-title{display:none}",
			".dsh-timeline-float-card[data-collapsed='true'] .dsh-timeline-float-chevron{display:none}",
			".dsh-timeline-float-chevron{display:grid;place-items:center;flex:none;color:var(--dsw-alias-label-tertiary);transition:transform 160ms ease,color 120ms ease}",
			".dsh-timeline-float-card:not([data-collapsed='true']) .dsh-timeline-float-chevron{transform:rotate(180deg)}",
			":where(.dsh-timeline-float-header:hover) .dsh-timeline-float-lead,:where(.dsh-timeline-float-header:hover) .dsh-timeline-float-progress-text,:where(.dsh-timeline-float-header:hover) .dsh-timeline-float-chevron{color:var(--dsw-alias-label-secondary)}",
			// 头部那根进度条：几何取官方 dock 档（8px 高、圆角 8），
			// 但宽度由卡片分配（flex:1），收起态也保留 —— 一眼能看到进度。
			".dsh-timeline-float-bar{flex:auto;min-width:24px;height:8px;position:relative;display:flex;isolation:isolate;background:var(--dsw-alias-bg-layer-1);border:0.5px solid var(--dsw-alias-border-l1);border-radius:8px;overflow:hidden}",
			".dsh-timeline-float-bar>span{position:relative;display:block;height:100%;background:var(--dsh-timeline-float-status,var(--dsw-alias-label-secondary));flex:none;min-width:0;border-radius:0;overflow:hidden;transition:width 320ms cubic-bezier(.2,.8,.2,1),background-color 180ms ease}",
			".dsh-timeline-float-bar>span[data-part=done]{background:var(--dsw-alias-state-success-primary)}",
			".dsh-timeline-float-bar>span[data-part=active]{background:var(--dsw-alias-state-business-primary,var(--dsw-alias-link))}",
			".dsh-timeline-float-bar>span[data-part=pending]{background:var(--dsw-alias-bg-base)}",
			".dsh-timeline-float-bar>span[data-part=blocked]{background:repeating-linear-gradient(135deg,color-mix(in srgb,var(--dsw-alias-label-secondary) 22%,var(--dsw-alias-bg-base)) 0 3px,var(--dsw-alias-bg-base) 3px 6px)}",
			".dsh-timeline-float-bar>span[data-part=done]{border-start-start-radius:inherit;border-end-start-radius:inherit}",
			".dsh-timeline-float-bar>:is([data-part=blocked],[data-part=active]){border-start-end-radius:inherit;border-end-end-radius:inherit}",
			".dsh-timeline-float-bar>.dsh-timeline-float-highlight{position:absolute;inset-block:0;inset-inline-start:0;background:transparent;border-radius:inherit;overflow:hidden;pointer-events:none}",
			// 运行中的流动光带：与官方 `.timeline-progress[data-flow=true]:after` 同一动画。
			".dsh-timeline-float-bar>.dsh-timeline-float-highlight[data-flow='true']:after{content:'';position:absolute;inset:0;background:linear-gradient(100deg,transparent 15%,color-mix(in srgb,var(--dsw-alias-bg-base) 35%,transparent) 50%,transparent 85%);transform:translateX(-100%);animation:dsh-timeline-float-flow 3s linear infinite}",
			"@keyframes dsh-timeline-float-flow{to{transform:translateX(100%)}}",
			// 展开态的清单：行量对齐官方卡片（每行 20px / 间距 8px / max-height 180）。
			".dsh-timeline-float-list{box-sizing:border-box;display:flex;flex-direction:column;gap:8px;margin:0;padding:0;list-style: none;max-height:180px;overflow-y:auto;overscroll-behavior:contain}",
			".dsh-timeline-float-item{box-sizing:border-box;display:flex;align-items:center;gap:10px;min-width:0;font:var(--dsw-font-xs-13);color:var(--dsw-alias-label-secondary)}",
			".dsh-timeline-float-item[data-status='done'] .dsh-timeline-float-content{color:var(--dsw-alias-label-tertiary)}",
			".dsh-timeline-float-glyph{display:grid;place-items:center;flex:none;width:16px;height:16px}",
			".dsh-timeline-float-content{min-width:0;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}",
			".dsh-timeline-float-item-pct{flex:none;font:var(--dsw-font-xs-13);color:var(--dsw-alias-label-tertiary);font-variant-numeric:tabular-nums}",
			"@media (prefers-reduced-motion:reduce){.dsh-timeline-float-card,.dsh-timeline-float-body,.dsh-timeline-float-inner,.dsh-timeline-float-chevron,.dsh-timeline-float-resize::after,.dsh-timeline-float-bar>span{transition:none}.dsh-timeline-float-bar>.dsh-timeline-float-highlight[data-flow='true']:after{animation:none}}",
			// card 模式隐藏官方那条 dock；list 模式这条不生效，官方原样回来。
			"[" + MODE_ATTR + "='" + MODE_CARD + "'] .timeline-dock{display:none !important}",
			// 设置行：行量逐字取官方 EnterBehaviorRow 那一档（与 todo-float 同规格）。
			".dsh-timeline-float-settings-row{box-sizing:border-box;display:flex;align-items:center;gap:8px;padding:16px 0;border-bottom:.5px solid var(--dsw-alias-border-l2)}",
			".dsh-timeline-float-settings-text{display:flex;flex-direction:column;gap:4px;flex:1;min-width:0;padding-right:48px}",
			".dsh-timeline-float-settings-title{font:var(--dsw-font-s-14);color:var(--dsw-alias-label-primary)}",
			".dsh-timeline-float-settings-desc{font:var(--dsw-font-xxs-12);color:var(--dsw-alias-label-tertiary)}",
			"@media (max-width:767px){.dsh-timeline-float-settings-row{flex-direction:column;align-items:flex-start}.dsh-timeline-float-settings-text{padding-right:0}}"
		].join("");

		function ensureStyle() {
			let style = document.getElementById(STYLE_ID);
			if (style === null) {
				style = document.createElement("style");
				style.id = STYLE_ID;
				document.head.appendChild(style);
			}
			// 热重载时旧 <style> 还挂在 head 上：每次都写当前版本，避免
			// 「新渲染逻辑 + 旧 CSS」一起跑。
			if (style.textContent !== CSS) style.textContent = CSS;
		}

		function readExpanded() {
			try {
				const stored = window.localStorage.getItem(STORAGE_KEY);
				return stored === null ? false : stored === "1";
			} catch {
				return false;
			}
		}

		function readWidth() {
			try {
				const stored = Number(window.localStorage.getItem(WIDTH_STORAGE_KEY));
				if (!Number.isFinite(stored) || stored <= 0) return DEFAULT_CARD_WIDTH;
				return Math.min(MAX_CARD_WIDTH, Math.max(MIN_CARD_WIDTH, Math.round(stored)));
			} catch {
				return DEFAULT_CARD_WIDTH;
			}
		}

		function maxWidthNow() {
			try {
				return Math.max(MIN_CARD_WIDTH, Math.min(MAX_CARD_WIDTH, window.innerWidth - 48));
			} catch {
				return MAX_CARD_WIDTH;
			}
		}

		function readMode() {
			try {
				return window.localStorage.getItem(MODE_STORAGE_KEY) === MODE_LIST ? MODE_LIST : MODE_CARD;
			} catch {
				return MODE_CARD;
			}
		}

		const modeListeners = new Set();
		let currentMode = readMode();

		const narrowListeners = new Set();
		let narrowQuery = null;
		function getNarrowQuery() {
			if (narrowQuery === null && typeof window.matchMedia === "function") {
				narrowQuery = window.matchMedia(NARROW_QUERY);
				const notify = () => {
					applyModeAttribute();
					for (const listener of [...narrowListeners]) listener();
				};
				if (typeof narrowQuery.addEventListener === "function") {
					narrowQuery.addEventListener("change", notify);
				} else if (typeof narrowQuery.addListener === "function") {
					narrowQuery.addListener(notify);
				}
			}
			return narrowQuery;
		}

		function isNarrowNow() {
			const query = getNarrowQuery();
			return query !== null && query.matches === true;
		}

		function subscribeNarrow(listener) {
			narrowListeners.add(listener);
			getNarrowQuery();
			return () => {
				narrowListeners.delete(listener);
			};
		}

		function getNarrowSnapshot() {
			return isNarrowNow();
		}

		function useNarrow() {
			return React.useSyncExternalStore(subscribeNarrow, getNarrowSnapshot, () => false);
		}

		function applyModeAttribute() {
			document.documentElement.setAttribute(MODE_ATTR, isNarrowNow() ? MODE_LIST : currentMode);
		}

		function getMode() {
			return currentMode;
		}

		function effectiveMode(narrow) {
			return narrow ? MODE_LIST : currentMode;
		}

		function setMode(next) {
			const value = next === MODE_LIST ? MODE_LIST : MODE_CARD;
			if (value === currentMode) return;
			currentMode = value;
			try {
				window.localStorage.setItem(MODE_STORAGE_KEY, value);
			} catch {}
			applyModeAttribute();
			for (const listener of [...modeListeners]) listener();
		}

		function subscribeMode(listener) {
			modeListeners.add(listener);
			return () => {
				modeListeners.delete(listener);
			};
		}

		/** 与本插件卡片同处右上角的另一张卡（dsh-todo-float）的占位高度。 */
		function todoFloatOccupiedHeight() {
			const card = document.querySelector(".dsh-todo-float-card");
			if (card === null) return 0;
			const root = card.parentElement;
			const shown = root === null ? null : window.getComputedStyle(root).display;
			if (shown === "none") return 0;
			const rect = card.getBoundingClientRect();
			return rect.height > 0 ? rect.height + 8 : 0;
		}

		/**
		 * 会话右上角那张卡片。
		 *
		 * 注册进 session scope 的 `conversation.input.dock` 只是为了拿到
		 * `useProjection` / `sessionId` 这些标准 props —— 真正的卡片 portal 到
		 * `<body>`，因为留在 composer 子树里会被会话宽度把手（z-index 8）吃掉点击。
		 */
		function TimelineFloat({ useProjection, sessionId, tf, t, openTree }) {
			const view = useProjection("timeline");
			const narrow = useNarrow();
			const mode = effectiveMode(narrow);
			const [expanded, setExpanded] = React.useState(readExpanded);
			const [width, setWidth] = React.useState(readWidth);
			const rootRef = React.useRef(null);
			const anchorRef = React.useRef(null);

			/* 自愈：与 todo-float 同一现象 —— 长连接重连后投影可能不再触发重渲染，
			 * 这里只在「当前没有树」时做 2s 低频强制刷新，一旦有树立刻停。 */
			const [, forceTick] = React.useState(0);
			const treeCount = view === undefined ? 0 : view.trees.length;
			React.useEffect(() => {
				if (treeCount > 0) return void 0;
				const timer = window.setInterval(() => {
					forceTick((n) => n + 1);
				}, 2000);
				return () => window.clearInterval(timer);
			}, [treeCount]);

			React.useEffect(() => {
				try {
					window.localStorage.setItem(STORAGE_KEY, expanded ? "1" : "0");
				} catch {}
			}, [expanded]);

			React.useEffect(() => {
				try {
					window.localStorage.setItem(WIDTH_STORAGE_KEY, String(Math.round(width)));
				} catch {}
			}, [width]);

			const startResize = (event) => {
				if (event.button !== undefined && event.button !== 0) return;
				const card = event.currentTarget.parentElement;
				if (card === null) return;
				event.preventDefault();
				event.stopPropagation();
				const startX = event.clientX;
				const startWidth = card.getBoundingClientRect().width;
				const min = MIN_CARD_WIDTH;
				const max = maxWidthNow();
				let last = Math.round(startWidth);
				card.setAttribute("data-resizing", "1");
				const onMove = (moveEvent) => {
					last = Math.round(Math.min(max, Math.max(min, startWidth + (startX - moveEvent.clientX))));
					card.style.width = last + "px";
					card.style.setProperty("--dsh-timeline-float-width", last + "px");
				};
				const onUp = () => {
					window.removeEventListener("pointermove", onMove);
					window.removeEventListener("pointerup", onUp);
					window.removeEventListener("pointercancel", onUp);
					card.removeAttribute("data-resizing");
					setWidth(last);
				};
				window.addEventListener("pointermove", onMove);
				window.addEventListener("pointerup", onUp);
				window.addEventListener("pointercancel", onUp);
			};

			/* 定位：贴会话列右上角；若有 tab 行（对话/轨迹/上下文）就与它同一行，
			 * 没有就落在 header 下方 12px。下面再让开 todo-float 卡片的高度。 */
			React.useLayoutEffect(() => {
				const node = rootRef.current;
				if (node === null) return;
				const anchor = anchorRef.current;
				const column = anchor === null ? null : anchor.closest("[data-conversation-scroll]");
				const miniCardHeight = () => {
					const inner = node.querySelector(".dsh-timeline-float-inner");
					const header = node.querySelector(".dsh-timeline-float-header");
					if (inner === null || header === null) return MINI_CARD_HEIGHT;
					const style = window.getComputedStyle(inner);
					const padding = (parseFloat(style.paddingTop) || 0) + (parseFloat(style.paddingBottom) || 0);
					const total = header.getBoundingClientRect().height + padding;
					return total > 0 ? total : MINI_CARD_HEIGHT;
				};
				const place = () => {
					const columnRect = column === null ? null : column.getBoundingClientRect();
					const usableColumn = columnRect !== null && columnRect.width > 0;
					const right = `${Math.round(usableColumn ? Math.max(12, window.innerWidth - columnRect.right + 16) : 20)}px`;
					const stack = todoFloatOccupiedHeight();
					const tabsRow = document.querySelector("[data-conversation-tabs]");
					if (tabsRow !== null) {
						const tabsRect = tabsRow.getBoundingClientRect();
						if (tabsRect.height > 0) {
							const firstTab = tabsRow.querySelector('[role="tab"]');
							const buttonRect = firstTab !== null ? firstTab.getBoundingClientRect() : tabsRect;
							const lift = expanded ? 0 : Math.max(0, (buttonRect.height - miniCardHeight()) / 2);
							node.style.top = `${Math.round(buttonRect.top + lift + stack)}px`;
							node.style.right = right;
							return;
						}
					}
					let headerBottom = null;
					for (const corner of document.querySelectorAll("[data-conversation-header-corner]")) {
						const cornerRect = corner.getBoundingClientRect();
						if (cornerRect.height <= 0) continue;
						const header = corner.closest("header");
						const headerRect = header === null ? null : header.getBoundingClientRect();
						if (headerRect !== null && headerRect.height > 0) {
							headerBottom = headerRect.bottom;
							break;
						}
					}
					node.style.top = `${Math.round((headerBottom !== null ? headerBottom + 12 : usableColumn ? columnRect.top + 16 : HEADER_OFFSET) + stack)}px`;
					node.style.right = right;
				};
				place();
				const observer = typeof ResizeObserver === "function" && column !== null
					? new ResizeObserver(place)
					: null;
				if (observer !== null) observer.observe(column);
				window.addEventListener("resize", place);
				// todo-float 卡片展开 / 收起会改变它的占位高度，本插件要跟着挪。
				// 用 MutationObserver 盯那两张卡的高度相关属性，不做定时轮询
				// （轮询里每帧 getBoundingClientRect 都是强制重排，长会话里代价不小）。
				let stackObserver = null;
				if (typeof MutationObserver === "function") {
					stackObserver = new MutationObserver(() => { place(); });
					const watch = (element) => {
						if (element === null) return;
						stackObserver.observe(element, {
							attributes: true,
							attributeFilter: ["data-collapsed", "style", "class"]
						});
						if (element.parentElement !== null) {
							stackObserver.observe(element.parentElement, { attributes: true, attributeFilter: ["style", "class"] });
						}
					};
					watch(document.querySelector(".dsh-todo-float-card"));
					if (typeof ResizeObserver === "function") {
						const other = document.querySelector(".dsh-todo-float-card");
						if (other !== null) new ResizeObserver(() => { place(); }).observe(other);
					}
				}
				return () => {
					window.removeEventListener("resize", place);
					if (stackObserver !== null) stackObserver.disconnect();
					if (observer !== null) observer.disconnect();
				};
			}, [expanded, treeCount, mode]);

			if (view === undefined || mode !== MODE_CARD) return null;
			const tree = view.trees.find((item) => item.id === view.activeTreeId) ?? view.trees[view.trees.length - 1];
			if (tree === undefined) return null;

			// 官方进度精度默认 2 位小数、分段默认开。这里不去读宿主的 timeline
			// 配置（那是另一个插件的 configForm，跨插件读要额外依赖），用官方默认值；
			// 两处若不一致，卡片只是显示位数不同，进度语义完全一致。
			// 整棵树量一次，连每行的进度一起拿（官方 measureAll 的返回里
			// 每个 task id 都有值，只有虚拟根是 null）。
			const measured = measureAll(tree.tasks, true);
			const overall = measured.get(null);
			const progress = overall === undefined ? 0 : overall.progress;
			const status = overall === undefined ? "pending" : overall.status;
			const parts = overall === undefined ? undefined : overall.parts;
			const percentText = formatProgress(progress, 2);

			const leaves = tree.tasks.filter((task) => task.status !== "retired");
			const doneCount = leaves.filter((task) => task.status === "done").length;
			const allDone = leaves.length > 0 && doneCount === leaves.length;
			const activeTask = leaves.find((task) => task.status === "active")
				|| leaves.find((task) => task.status !== "done");

			// 收起态：只留「标题 + 进度条 + 百分比」，一眼看到进展。
			const compactLabel = allDone
				? tf("float.allDone", { done: doneCount, total: leaves.length })
				: activeTask !== undefined
					? activeTask.title
					: tf("float.idle");

			const leadGlyph = expanded
				? h(primitives.IconClockOutlineRegular, {})
				: allDone
					? h(primitives.IconCheckOutlineRegular, {})
					: h(primitives.IconChevronRightOutlineRegular, {});

			// 分段进度条：DOM 与官方 `.timeline-progress[data-segmented]` 同构。
			const work = (parts === undefined ? progress : parts.done.fraction + parts.active.fraction);
			const barChildren = parts === undefined
				? [h("span", { key: "single", style: { width: `${Math.max(0, Math.min(1, progress)) * 100}%` } })]
				: [
					...progressStates.map((state) => h("span", {
						key: state,
						"data-part": state,
						"aria-hidden": "true",
						style: { width: `${parts[state].fraction * 100}%` }
					})),
					h("span", {
						key: "highlight",
						className: "dsh-timeline-float-highlight",
						"data-flow": status === "active" && work > 0 ? "true" : undefined,
						"aria-hidden": "true",
						style: { width: `${work * 100}%` }
					})
				];
			const bar = h(
				"div",
				{
					className: "dsh-timeline-float-bar",
					role: "progressbar",
					"aria-label": t("progress"),
					"aria-valuemin": 0,
					"aria-valuemax": 100,
					"aria-valuenow": Number(percentText),
					"aria-valuetext": `${percentText}%`
				},
				barChildren
			);

			const card = h(
				"div",
				{ ref: rootRef, className: "dsh-timeline-float-root", "data-testid": "timeline-float" },
				h(
					"section",
					{
						className: "dsh-timeline-float-card",
						"data-collapsed": String(!expanded),
						"data-status": status,
						"aria-label": t("tasks"),
						style: expanded
							? { width: width + "px", "--dsh-timeline-float-width": width + "px" }
							: { "--dsh-timeline-float-width": width + "px" }
					},
					h("div", {
						className: "dsh-timeline-float-resize",
						role: "separator",
						"aria-orientation": "vertical",
						"aria-label": tf("float.aria.resize"),
						title: `${tf("float.aria.resize")}（${MIN_CARD_WIDTH}–${MAX_CARD_WIDTH}px）`,
						onPointerDown: startResize
					}),
					h(
						"div",
						{ className: "dsh-timeline-float-inner" },
						h(
							"div",
							{ className: "dsh-timeline-float-head" },
							h(
								"button",
								{
									type: "button",
									className: "dsh-timeline-float-header",
									"aria-expanded": expanded,
									title: tf("float.aria.toggle"),
									onClick: () => setExpanded((value) => !value)
								},
								h("span", {
									className: "dsh-timeline-float-lead",
									"aria-hidden": true,
									"data-done": !expanded && allDone ? "true" : undefined
								}, leadGlyph),
								h("span", { className: "dsh-timeline-float-title", title: tree.title }, expanded ? tree.title : compactLabel),
								bar,
								h("span", { className: "dsh-timeline-float-progress-text" }, `${percentText}%`),
								h(
									"span",
									{ className: "dsh-timeline-float-chevron", "aria-hidden": true },
									h(primitives.IconChevronDownOutlineRegular, {})
								)
							),
							h(
								"button",
								{
									type: "button",
									className: "dsh-timeline-float-open",
									title: tf("float.openTree"),
									"aria-label": tf("float.openTree"),
									onClick: openTree
								},
								h(primitives.IconRightUpOutlineRegular, { size: 16 })
							)
						),
						h(
							"div",
							{ className: "dsh-timeline-float-body" },
							h(
								"ul",
								{ className: "dsh-timeline-float-list" },
								leaves.map((task) => {
									const item = measured.get(task.id);
									const isDone = task.status === "done";
									return h(
										"li",
										{ key: task.id, className: "dsh-timeline-float-item", "data-status": task.status },
										h("span", {
											className: "dsh-timeline-float-glyph",
											role: "img",
											"aria-label": task.status
										}, h(primitives.StateDot, {
											state: isDone ? "done" : task.status === "active" ? "ongoing" : "idle"
										})),
										h("span", { className: "dsh-timeline-float-content", title: task.title }, task.title),
										h("span", { className: "dsh-timeline-float-item-pct" },
											`${formatProgress(item === undefined ? (isDone ? 1 : 0) : item.progress, 0)}%`)
									);
								})
							)
						)
					)
				)
			);

			return h(
				React.Fragment,
				null,
				h("span", {
					ref: anchorRef,
					"data-timeline-float-anchor": "",
					"aria-hidden": true,
					style: { display: "none" }
				}),
				ReactDOM.createPortal(card, document.body)
			);
		}

		/** 设置 → 通用设置：「任务进度显示位置」一行。 */
		function TimelineFloatSettings({ tf }) {
			const mode = React.useSyncExternalStore(subscribeMode, getMode, getMode);
			const narrow = useNarrow();
			return h(
				"div",
				{ className: "dsh-timeline-float-settings-row" },
				h(
					"div",
					{ className: "dsh-timeline-float-settings-text" },
					h("div", { className: "dsh-timeline-float-settings-title" }, tf("settings.title")),
					h("div", { className: "dsh-timeline-float-settings-desc" },
						tf(narrow ? "settings.narrowFixed" : mode === MODE_LIST ? "settings.mode.list.title" : "settings.mode.card.title"))
				),
				h(primitives.SegmentedControl, {
					id: "dsh-timeline-float-mode",
					label: tf("settings.title"),
					value: narrow ? MODE_LIST : mode,
					disabled: narrow,
					options: [
						{ value: MODE_CARD, label: tf("settings.mode.card") },
						{ value: MODE_LIST, label: tf("settings.mode.list") }
					],
					onChange: setMode
				})
			);
		}

		function apply(ctx) {
			ensureStyle();
			applyModeAttribute();
			// 官方 Timeline 把「打开任务树」做在 dock 的按钮上；card 模式隐藏了
			// 那条 dock，所以本插件必须提供同一个入口：直接调右栏服务的
			// `openTabIn(sessionId, 'timeline')`（官方 TaskDock 的 toggleSidebar
			// 走的就是这条路径的 openTabIn 分支）。
			const sidebarRight = ctx.get("sidebarRight");
			ctx.effect(() => {
				const offZh = ctx.locale.register(LOCALE_NS, "zh", zh);
				const offEn = ctx.locale.register(LOCALE_NS, "en", en);
				return () => {
					offZh();
					offEn();
				};
			}, "dsh-timeline-float: dictionaries");
			const tf = ctx.locale.bind(LOCALE_NS);
			ctx.slots.inject("conversation.input.dock", () => ctx.slots.register({
				name: "conversation.input.dock",
				id: "timeline-float",
				// 官方 timeline 是 20、todo-float 是 50：本条目排在它们之间，
				// 只是拿来挂载拿 props，视觉上并不在这条 dock 里。
				order: 30,
				locale: TIMELINE_NS,
				inject: (sessionId) => ({
					tf,
					openTree: () => {
						if (sidebarRight === undefined) return;
						sidebarRight.openTabIn(sessionId, "timeline");
					}
				})
			}, TimelineFloat));
			ctx.slots.inject("settings.general.item", () => ctx.slots.register({
				name: "settings.general.item",
				id: "timeline-float",
				order: 33,
				locale: LOCALE_NS,
				inject: () => ({ tf })
			}, TimelineFloatSettings));
		}

		exports.name = "dsh-timeline-float";
		exports.inject = ["slots", "locale", "sidebarRight"];
		exports.apply = apply;
		return module.exports;
	}
});