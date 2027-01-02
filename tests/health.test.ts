import { describe, expect, it } from "vitest";

import { assessDelivery } from "../src/health";

const NOW = Date.parse("2026-12-21T12:00:00Z");
type R = { createdAt: string; status: "sent" | "failed" | "rejected"; reason: string | null };
/** 古い順に並べた記録を作る（1 件 = 1 分間隔、最後が最新） */
const seq = (items: Array<[R["status"], string | null]>): R[] =>
	items.map(([status, reason], i) => ({ createdAt: new Date(NOW - (items.length - i) * 60_000).toISOString(), status, reason }));
const ok = (n: number): Array<[R["status"], string | null]> => Array.from({ length: n }, () => ["sent", null]);
const fail = (n: number, reason = "send_error"): Array<[R["status"], string | null]> => Array.from({ length: n }, () => ["failed", reason]);
const noise = (n: number): Array<[R["status"], string | null]> =>
	Array.from({ length: n }, (_, i) => ["rejected", i % 2 ? "honeypot" : "rate_limited"]);

describe("assessDelivery", () => {
	it("does not warn when the latest 10 are all sent", () => {
		expect(assessDelivery(seq(ok(10)), NOW).warn).toBe(false);
	});
	it("warns when 3 of the latest 10 failed (count rule)", () => {
		const r = assessDelivery(seq([...fail(3), ...ok(7)]), NOW);
		expect(r.warn).toBe(true);
		expect(r.failed).toBe(3);
	});
	it("warns when the latest 3 failed (streak rule)", () => {
		expect(assessDelivery(seq([...ok(7), ...fail(3)]), NOW).warn).toBe(true);
	});
	it("does not warn with only 2 failures mixed into the latest 3", () => {
		expect(assessDelivery(seq([...ok(7), ["failed", "send_error"], ["sent", null], ["failed", "send_error"]]), NOW).warn).toBe(false);
	});
	it("does not warn when the latest is sent and only 2 of the previous 9 failed", () => {
		expect(assessDelivery(seq([...ok(7), ...fail(2), ...ok(1)]), NOW).warn).toBe(false);
	});
	it("clears once failures drop below 3 in the latest 10 and the latest 3 are not failures", () => {
		const warned = assessDelivery(seq([...fail(3), ...ok(7)]), NOW);
		expect(warned.warn).toBe(true);
		const cleared = assessDelivery(seq([...fail(3), ...ok(8)]), NOW); // 最古の失敗が 10 件の窓から押し出される
		expect(cleared.failed).toBe(2);
		expect(cleared.warn).toBe(false);
	});
	it("ignores honeypot and rate_limited records", () => {
		expect(assessDelivery(seq(noise(20)), NOW).warn).toBe(false);
	});
	it("treats failures separated by honeypot records as a streak", () => {
		const r = assessDelivery(seq([...ok(7), ["failed", "send_error"], ...noise(3), ["failed", "send_error"], ...noise(2), ["failed", "send_error"]]), NOW);
		expect(r.warn).toBe(true);
		expect(r.failed).toBe(3);
		expect(r.total).toBe(10);
	});
	it("counts rejected + turnstile_failed as a failure", () => {
		expect(assessDelivery(seq(fail(0).concat([["rejected", "turnstile_failed"], ["rejected", "turnstile_failed"], ["rejected", "turnstile_failed"]])), NOW).warn).toBe(true);
	});
	it("counts sent + reply_failed as a success", () => {
		const r = assessDelivery(seq(Array.from({ length: 5 }, () => ["sent", "reply_failed"] as [R["status"], string | null])), NOW);
		expect(r.warn).toBe(false);
		expect(r.failed).toBe(0);
	});
	it("ignores failures older than 7 days", () => {
		const old = Array.from({ length: 5 }, (_, i) => ({
			createdAt: new Date(NOW - (8 * 24 * 60 + i) * 60_000).toISOString(),
			status: "failed" as const,
			reason: "send_error",
		}));
		expect(assessDelivery(old, NOW).warn).toBe(false);
	});
	it("handles 0 records and 2 failures without error", () => {
		expect(assessDelivery([], NOW)).toEqual({ warn: false, failed: 0, total: 0, reasons: [] });
		expect(assessDelivery(seq(fail(2)), NOW).warn).toBe(false);
	});
	it("returns failure reasons by count, excluding successes and ignored records", () => {
		const r = assessDelivery(seq([...ok(2), ...noise(2), ...fail(1, "not_configured"), ...fail(2, "send_error")]), NOW);
		expect(r.reasons).toEqual([
			{ reason: "send_error", count: 2 },
			{ reason: "not_configured", count: 1 },
		]);
	});
});
