/// <reference types="vite/client" />
/**
 * 憲章の「やらないこと」を守れているかの固定テスト。
 *  - 名前・メールアドレス・本文・生の IP を保存しない（配信ログ deliveries と回数制限 limits）
 *  - 外部通信は Cloudflare Turnstile（challenges.cloudflare.com）だけ
 *
 * @emdash-cms/plugin-test のホストは、メール送信の失敗や fetch の失敗を作れないため、
 * メモリ上の手書きの ctx で send ハンドラを直接呼ぶ（Block Kit の検証などホスト側の検証は通らない）。
 */
import { afterEach, describe, expect, it, vi } from "vitest";

import manifestRaw from "../emdash-plugin.jsonc?raw";
import plugin from "../src/plugin";
import { newForm } from "../src/form";

const NAME = "SECRET-NAME-9f3a";
const EMAIL = "secret9f3a@example.test";
const BODY = "SECRET-BODY-9f3a";
const IP = "203.0.113.77";
const ALLOWED = "challenges.cloudflare.com";

type Rec = Record<string, unknown>;

function memStorage() {
	const m = new Map<string, Rec>();
	return {
		m,
		async get(id: string) {
			return m.get(id) ?? null;
		},
		async put(id: string, v: Rec) {
			m.set(id, v);
		},
		async query() {
			// 古い記録の掃除（prune）用。条件の絞り込みは再現せず、掃除対象なしを返す
			return { items: [] as Array<{ id: string; data: Rec }> };
		},
		async deleteMany(ids: string[]) {
			ids.forEach((i) => m.delete(i));
		},
	};
}

interface Opts {
	configured?: boolean;
	perHour?: number;
	autoReply?: boolean;
	turnstile?: "ok" | "failed" | "throw";
	mail?: "ok" | "fail" | "failSecond";
}

function setup(o: Opts = {}) {
	const { configured = true, perHour = 5, autoReply = false, turnstile = "ok", mail = "ok" } = o;
	const form = newForm("en", "form_test", "/contact");
	form.autoReply.enabled = autoReply;
	const kv = new Map<string, unknown>([["forms", [form]]]);
	const settings: Record<string, unknown> = configured
		? { notifyTo: "owner@example.com", turnstileSiteKey: "site", turnstileSecret: "secret", perHour }
		: { notifyTo: "owner@example.com", perHour };
	const deliveries = memStorage();
	const limits = memStorage();
	const fetchUrls: string[] = [];
	const warns: unknown[][] = [];
	let sent = 0;
	const ctx = {
		kv: {
			get: async (k: string) => kv.get(k) ?? null,
			set: async (k: string, v: unknown) => void kv.set(k, v),
			delete: async (k: string) => void kv.delete(k),
		},
		settings: { get: async (k: string) => settings[k] ?? null },
		storage: { deliveries, limits },
		email: {
			send: async () => {
				sent++;
				if (mail === "fail" || (mail === "failSecond" && sent === 2)) throw new Error("smtp down");
			},
		},
		http: {
			fetch: async (url: string) => {
				fetchUrls.push(url);
				if (turnstile === "throw") throw new Error("network");
				return { json: async () => ({ success: turnstile === "ok" }) };
			},
		},
		log: { info: () => {}, debug: () => {}, error: () => {}, warn: (...a: unknown[]) => void warns.push(a) },
		site: { locale: "en" },
	};
	const send = (extra: Rec = {}) =>
		((plugin.routes!.send as unknown as { handler: (r: unknown, c: unknown) => Promise<{ ok: boolean }> }).handler)(
			{
				input: { form: "form_test", values: { name: NAME, email: EMAIL, message: BODY }, token: "tok", ...extra },
				requestMeta: { ip: IP },
			},
			ctx,
		);
	return { send, deliveries, limits, fetchUrls, warns };
}

type Env = ReturnType<typeof setup>;

/** 保存された内容を読み、個人情報がないことと、記録が空でないことを確かめる */
function expectClean(e: Env, reason: string | null) {
	const d = [...e.deliveries.m.values()];
	expect(d.length).toBeGreaterThanOrEqual(1);
	expect(d.at(-1)!.reason).toBe(reason);
	const dump = JSON.stringify({ d: [...e.deliveries.m], l: [...e.limits.m], w: e.warns });
	for (const secret of [NAME, EMAIL, BODY, IP]) expect(dump).not.toContain(secret);
	return d;
}

afterEach(() => vi.restoreAllMocks());

describe("promise: no name, email, body or raw IP is stored", () => {
	it("after a successful send (admin only, status sent)", async () => {
		const e = setup();
		expect(await e.send()).toEqual({ ok: true });
		const d = expectClean(e, null);
		expect(d[0]!.status).toBe("sent");
		expect(e.limits.m.size).toBe(1);
	});

	it("after a successful send with an auto-reply", async () => {
		const e = setup({ autoReply: true });
		expect(await e.send()).toEqual({ ok: true });
		expectClean(e, null);
	});

	it("after only the auto-reply fails (reply_failed)", async () => {
		const e = setup({ autoReply: true, mail: "failSecond" });
		expect((await e.send()).ok).toBe(true);
		expectClean(e, "reply_failed");
		expect(e.warns.length).toBe(1);
	});

	it("after the admin mail fails (send_error), including what is passed to log.warn", async () => {
		const e = setup({ mail: "fail" });
		expect((await e.send()).ok).toBe(false);
		expectClean(e, "send_error");
		expect(e.warns.length).toBe(1);
	});

	it("after Turnstile fails (turnstile_failed)", async () => {
		const e = setup({ turnstile: "failed" });
		expect((await e.send()).ok).toBe(false);
		expectClean(e, "turnstile_failed");
	});

	it("when Turnstile is unreachable (turnstile_unavailable)", async () => {
		const e = setup({ turnstile: "throw" });
		expect((await e.send()).ok).toBe(false);
		expectClean(e, "turnstile_unavailable");
	});

	it("when rate limited (rate_limited)", async () => {
		const e = setup({ perHour: 1 });
		expect((await e.send()).ok).toBe(true);
		expect((await e.send()).ok).toBe(false);
		expect(e.deliveries.m.size).toBe(2);
		expectClean(e, "rate_limited");
	});

	it("when the honeypot is filled (honeypot)", async () => {
		const e = setup();
		expect((await e.send({ _hp: "bot" })).ok).toBe(true);
		expectClean(e, "honeypot");
	});

	it("when not configured (not_configured)", async () => {
		const e = setup({ configured: false });
		expect((await e.send()).ok).toBe(false);
		expectClean(e, "not_configured");
	});
});

describe("promise: stored records have only the known keys", () => {
	it("deliveries keep only createdAt/status/reason/chars/form; limits keep only count/hour; counter id is a salted hash", async () => {
		const e = setup({ autoReply: true, perHour: 2 });
		await e.send();
		await e.send({ _hp: "x" });
		expect(e.deliveries.m.size).toBe(2);
		for (const rec of e.deliveries.m.values()) {
			expect(Object.keys(rec).every((k) => ["createdAt", "status", "reason", "chars", "form"].includes(k))).toBe(true);
		}
		expect(e.limits.m.size).toBeGreaterThanOrEqual(1);
		for (const [id, rec] of e.limits.m) {
			expect(Object.keys(rec).sort()).toEqual(["count", "hour"]);
			expect(id).toMatch(/^[0-9a-f]{32}:\d+$/);
			expect(id).not.toContain(IP);
		}
	});
});

describe("promise: the only outside host is challenges.cloudflare.com", () => {
	// テストは Workers の中で動き node:fs が使えないため、Vite の ?raw でソースを文字列として読む
	const raw = (g: Record<string, string>) => Object.entries(g).map(([path, text]) => ({ path, text }));
	const srcFiles = raw(import.meta.glob("../src/*.ts", { query: "?raw", import: "default", eager: true }));
	const astroFiles = raw(import.meta.glob("../astro/*.{mjs,astro}", { query: "?raw", import: "default", eager: true }));

	it("manifest allowedHosts is exactly [challenges.cloudflare.com]", () => {
		const text = manifestRaw
			.split("\n")
			.filter((l) => !/^\s*\/\//.test(l))
			.join("\n");
		const manifest = JSON.parse(text) as { allowedHosts: string[] };
		expect(manifest.allowedHosts).toEqual([ALLOWED]);
	});

	it("every URL host written in src/ and astro/ code (outside comments) is challenges.cloudflare.com", () => {
		const hosts = new Set<string>();
		const sources = [...srcFiles, ...astroFiles];
		expect(sources.length).toBeGreaterThan(5);
		for (const f of sources) {
			const code = f.text
				.replace(/\/\*[\s\S]*?\*\//g, "")
				.replace(/^\s*\/\/.*$/gm, "")
				.replace(/\s\/\/.*$/gm, "");
			for (const m of code.matchAll(/https?:\/\/([a-z0-9.-]+\.[a-z]{2,})/gi)) hosts.add(m[1]!.toLowerCase());
		}
		expect([...hosts]).toEqual([ALLOWED]);
	});

	it("the only fetch call in src/ is ctx.http!.fetch", () => {
		const calls: string[] = [];
		for (const f of srcFiles) {
			const code = f.text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
			for (const m of code.matchAll(/[\w.!?]*\bfetch\s*\(/g)) calls.push(m[0]);
		}
		expect(calls).toEqual(["ctx.http!.fetch("]);
	});

	it("a send only reaches challenges.cloudflare.com and never calls the global fetch", async () => {
		const globalFetch = vi.spyOn(globalThis, "fetch");
		const e = setup({ autoReply: true });
		await e.send();
		expect(e.fetchUrls.length).toBeGreaterThanOrEqual(1);
		for (const u of e.fetchUrls) expect(new URL(u).hostname).toBe(ALLOWED);
		expect(globalFetch).not.toHaveBeenCalled();
	});
});
