// dsh-timeline-float — 进度算法差分测试。
//
// 对照组是官方 @deepseek-ai/dsh-timeline 的 src/tasks.ts 里原样抽出来的
// measureAll / emptyParts / remainderState（/tmp/official-measure.mts），
// 实验组是本插件的 lib/progress.mjs。同一份夹具喂两边，逐字段深比对。
//
// 跑法：node ~/.dsh/local-plugins/dsh-timeline-float/lib/progress-test.mjs

import { measureAll as mine, formatProgress, progressStates } from './progress.mjs';

const OFFICIAL = new URL('./official-measure.mts', import.meta.url).href;
const official = await import(OFFICIAL);

let passed = 0;
const failures = [];

function check(name, condition, detail) {
	if (condition) {
		passed++;
		return;
	}
	failures.push(`${name}${detail === undefined ? '' : ` — ${detail}`}`);
}

/** 造一条任务记录（官方 taskSchema 的必填字段一个不少）。 */
function task(id, parent, title, status, done, timeShare, mode = 'serial', remaining = 0) {
	return {
		id,
		parent,
		title,
		description: '',
		status,
		done,
		timeShare,
		remaining,
		mode,
		note: '',
		details: '',
		priority: null,
		createdAt: 0,
		updatedAt: 0,
		history: []
	};
}

/** 逐字段深比对两份 measureAll 结果。 */
function diff(label, tasks) {
	for (const withParts of [false, true]) {
		const a = official.measureAll(tasks, withParts);
		const b = mine(tasks, withParts);
		const keysA = [...a.keys()].map(String).sort();
		const keysB = [...b.keys()].map(String).sort();
		check(`${label} withParts=${withParts} 键集一致`, JSON.stringify(keysA) === JSON.stringify(keysB), `${keysA} vs ${keysB}`);
		for (const key of keysA) {
			const ka = key === 'null' ? null : key;
			const va = a.get(ka);
			const vb = b.get(ka);
			check(
				`${label} withParts=${withParts} ${key} progress`,
				Object.is(va?.progress, vb?.progress),
				`${va?.progress} vs ${vb?.progress}`
			);
			check(
				`${label} withParts=${withParts} ${key} status`,
				va?.status === vb?.status,
				`${va?.status} vs ${vb?.status}`
			);
			check(
				`${label} withParts=${withParts} ${key} remaining`,
				Object.is(va?.remaining, vb?.remaining),
				`${va?.remaining} vs ${vb?.remaining}`
			);
			if (withParts) {
				for (const state of progressStates) {
					const pa = va?.parts?.[state];
					const pb = vb?.parts?.[state];
					check(
						`${label} ${key} part ${state}.fraction`,
						Math.abs((pa?.fraction ?? 0) - (pb?.fraction ?? 0)) < 1e-12,
						`${pa?.fraction} vs ${pb?.fraction}`
					);
					check(
						`${label} ${key} part ${state}.leaves`,
						pa?.leaves === pb?.leaves,
						`${pa?.leaves} vs ${pb?.leaves}`
					);
					check(
						`${label} ${key} part ${state}.titles`,
						JSON.stringify(pa?.titles) === JSON.stringify(pb?.titles),
						`${JSON.stringify(pa?.titles)} vs ${JSON.stringify(pb?.titles)}`
					);
				}
			}
		}
	}
}

// ── 夹具 1：截图那张卡（场景壁纸 R6 交付，66.67%）───────────────────────
// 三项同级、权重相等，两项 done 一项 active → 2/3 = 0.6667。
diff('R6 三项等价', [
	task('a', null, '场景壁纸 R6 交付', 'active', [0, 1], 1),
	task('a1', 'a', '壁纸场景搭建', 'done', [1, 1], 1),
	task('a2', 'a', 'R6 切图与命名', 'done', [1, 1], 1),
	task('a3', 'a', '交付验收', 'active', [0, 1], 1)
]);
const r6 = mine(
	[
		task('a', null, '场景壁纸 R6 交付', 'active', [0, 1], 1),
		task('a1', 'a', '壁纸场景搭建', 'done', [1, 1], 1),
		task('a2', 'a', 'R6 切图与命名', 'done', [1, 1], 1),
		task('a3', 'a', '交付验收', 'active', [0, 1], 1)
	],
	true
).get(null);
check('R6 根进度 = 2/3', Math.abs(r6.progress - 2 / 3) < 1e-9, String(r6.progress));
check('R6 显示 66.67%', formatProgress(r6.progress, 2) === '66.67', formatProgress(r6.progress, 2));
check('R6 状态 active', r6.status === 'active', r6.status);

// ── 夹具 2：不均权重 + 三层嵌套 + 并行组 ──────────────────────────────
diff('三层嵌套不均权重', [
	task('r', null, '根', 'active', [0, 1], 5, 'parallel'),
	task('g1', 'r', '组一', 'active', [0, 1], 3, 'parallel'),
	task('t1', 'g1', '叶一', 'done', [1, 1], 2),
	task('t2', 'g1', '叶二', 'active', [1, 4], 1),
	task('g2', 'r', '组二', 'pending', [0, 1], 1),
	task('t3', 'g2', '叶三', 'pending', [0, 3], 7),
	task('t4', 'g2', '叶四', 'blocked', [2, 5], 2)
]);

// ── 夹具 3：全完成（进度必须恰好 1，不能是 0.9999）──────────────────────
diff('全完成', [
	task('x', null, '甲', 'done', [1, 1], 1),
	task('y', null, '乙', 'done', [1, 1], 2)
]);
const allDone = mine(
	[task('x', null, '甲', 'done', [1, 1], 1), task('y', null, '乙', 'done', [1, 1], 2)],
	true
).get(null);
check('全完成 progress = 1', allDone.progress === 1, String(allDone.progress));
check('全完成显示 100.00', formatProgress(allDone.progress, 2) === '100.00', formatProgress(allDone.progress, 2));
check('全完成状态 done', allDone.status === 'done', allDone.status);

// ── 夹具 4：retired 被完全跳过 ────────────────────────────────────────
diff('含 retired', [
	task('p', null, '主线', 'active', [1, 2], 1),
	task('q', null, '废弃', 'retired', [0, 1], 1),
	task('q1', 'q', '废弃子', 'pending', [0, 1], 1)
]);
const retired = mine([
	task('p', null, '主线', 'active', [1, 2], 1),
	task('q', null, '废弃', 'retired', [0, 1], 1),
	task('q1', 'q', '废弃子', 'pending', [0, 1], 1)
]);
check('retired 不出现在结果里', !retired.has('q'), [...retired.keys()].join(','));
check('retired 的子节点也不出现', !retired.has('q1'), [...retired.keys()].join(','));
check('含 retired 时根进度 = 0.5', Math.abs(retired.get(null).progress - 0.5) < 1e-9, String(retired.get(null).progress));

// ── 夹具 5：空树（没有任务时不应崩）──────────────────────────────────
diff('空树', []);

// ── 夹具 6：单叶未开始 ───────────────────────────────────────────────
diff('单叶 pending', [task('only', null, '唯一', 'pending', [0, 4], 1)]);
const single = mine([task('only', null, '唯一', 'pending', [0, 4], 1)], true).get(null);
check('单叶 pending 进度 = 0', single.progress === 0, String(single.progress));
check('单叶 pending 显示 0.00', formatProgress(single.progress, 2) === '0.00', formatProgress(single.progress, 2));

// ── 夹具 7：高精度（三位小数）与封顶行为 ─────────────────────────────
check('未完成封顶 99.99', formatProgress(0.99999, 2) === '99.99', formatProgress(0.99999, 2));
check('未完成封顶 99.9（一位小数）', formatProgress(0.99999, 1) === '99.9', formatProgress(0.99999, 1));
// 零位小数时官方封顶是 100 - 10^0 = 99（未完成的进度绝不显示成 100）。
check('未完成封顶 99（零位小数）', formatProgress(0.99999, 0) === '99', formatProgress(0.99999, 0));
check('完成时三位小数 100.000', formatProgress(1, 3) === '100.000', formatProgress(1, 3));
check('超出范围的负数归零', formatProgress(-0.5, 2) === '0.00', formatProgress(-0.5, 2));
check('超出范围的 >1 归 100', formatProgress(1.5, 2) === '100.00', formatProgress(1.5, 2));

// ── 报告 ─────────────────────────────────────────────────────────────
console.log(`\n差分断言：${passed} 通过，${failures.length} 失败`);
if (failures.length > 0) {
	for (const failure of failures.slice(0, 40)) console.error('  ✗ ' + failure);
	process.exitCode = 1;
} else {
	console.log('官方实现与移植实现逐字段一致 ✓');
}