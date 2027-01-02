/**
 * 配信の失敗が続いているかの判定。既存の配信ログから計算するだけで、何も保存しない。
 *
 * - honeypot / rate_limited は、ボットや連投が原因なので、失敗にも成功にも数えない
 * - 失敗は status = failed、または reason = turnstile_failed（シークレットキーの誤りでも起きる）
 * - 7 日以内の最新 10 件のうち失敗が 3 件以上、または最新 3 件がすべて失敗のとき警告する
 */
export const WINDOW = 10;
export const MIN_FAILED = 3;
export const STREAK = 3;
export const DAYS = 7;

const IGNORED = new Set(["honeypot", "rate_limited"]);

export interface HealthRecord {
	createdAt: string;
	status: string;
	reason: string | null;
}

export interface HealthResult {
	warn: boolean;
	failed: number;
	total: number;
	reasons: Array<{ reason: string; count: number }>;
}

const isFailure = (r: HealthRecord) => r.status === "failed" || r.reason === "turnstile_failed";

export function assessDelivery(items: HealthRecord[], now: number = Date.now()): HealthResult {
	const cutoff = now - DAYS * 24 * 60 * 60 * 1000;
	const target = items
		.filter((r) => !(r.reason && IGNORED.has(r.reason)) && Date.parse(r.createdAt) >= cutoff)
		.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
		.slice(0, WINDOW);
	const failures = target.filter(isFailure);
	const streak = target.length >= STREAK && target.slice(0, STREAK).every(isFailure);
	const counts = new Map<string, number>();
	for (const r of failures) counts.set(r.reason ?? "unknown", (counts.get(r.reason ?? "unknown") ?? 0) + 1);
	return {
		warn: failures.length >= MIN_FAILED || streak,
		failed: failures.length,
		total: target.length,
		reasons: [...counts].map(([reason, count]) => ({ reason, count })).sort((a, b) => b.count - a.count),
	};
}
