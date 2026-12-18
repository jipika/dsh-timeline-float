// dsh-timeline-float — 进度算法（与官方 @deepseek-ai/dsh-timeline 的
// `src/tasks.ts` 逐字同构）。
//
// 为什么必须自己算：客户端 `useProjection("timeline")` 拿到的是投影的
// `wire.view`（`{ trees, annotations, activeTreeId, reports, error }`），
// **只有任务记录，没有预算好的进度**。官方进度是在 `TaskDock` 里用
// `measureAll(tree.tasks, segmented)` 现算的；卡片要显示同一个数字，
// 就得跑同一套加权算法。
//
// 关键约束（照抄官方，不许"优化"）：
//   · 权重 = 同级里 `timeShare` 相对最大者的比值，再按兄弟权重归一化；
//   · 组的状态 = 全 done→done / 有 active→active / 有 blocked→blocked /
//     有 paused→paused / 否则 pending；
//   · 未全完成时进度钳到 0.9999（永远不到 100%）；
//   · `retired` 任务完全不参与计算（连父节点的 rows 里都没有）。
//
// 自检：node ~/.dsh/local-plugins/dsh-timeline-float/lib/progress.mjs
// （同目录 progress-test.mjs 里跑断言，见 verify 脚本）

/** 参与分段进度显示的四档。 */
export const progressStates = ["done", "active", "pending", "blocked"];

/** 每档的空白初值：权重份额 + 叶子数 + 标题预览。 */
export function emptyParts() {
	return {
		done: { fraction: 0, leaves: 0, titles: [] },
		active: { fraction: 0, leaves: 0, titles: [] },
		pending: { fraction: 0, leaves: 0, titles: [] },
		blocked: { fraction: 0, leaves: 0, titles: [] }
	};
}

/** 未完成的「剩余」落到哪一档：只有 active/blocked 自己保留，其余归 pending。 */
export function remainderState(status) {
	return status === "active" || status === "blocked" ? status : "pending";
}

/**
 * 逐叶量一次，连虚拟根（parent = null）一起返回。
 * @param {readonly any[]} tasks - 该树的任务记录。
 * @param {boolean} withParts - 是否附带按状态的拆解（分段进度条要）。
 * @returns {Map<string|null, {progress:number, remaining:number|null, status:string, parts?:any}>}
 */
export function measureAll(tasks, withParts = false) {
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
					// 六条标题够用：小清单全量，大清单五条 + 省略号。
					parts[state].titles.push(...part.titles.slice(0, 6 - parts[state].titles.length));
				}
			}
			// 与既有的「不到 100%」封顶一致，同时不丢剩余工作的比例。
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

/**
 * 进度百分比文本：未完成时按所选精度封顶（0.9999 → 99.99 之类），
 * 与官方 `formatProgress` 同一算法、同一行为。
 * @param {number} value - 0..1 的进度。
 * @param {0|1|2|3} decimals - 显示的小数位（官方默认 2）。
 * @returns {string} 不含百分号的数字串。
 */
export function formatProgress(value, decimals = 2) {
	const percent = Math.max(0, Math.min(1, value)) * 100;
	return Math.min(percent, value < 1 ? 100 - 10 ** -decimals : 100).toFixed(decimals);
}