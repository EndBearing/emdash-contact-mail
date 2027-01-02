import type { PluginContext, SandboxedPlugin } from "emdash/plugin";
import { formsPage } from "./admin";
import { settingsPage } from "./settings";
import { adminReplyTo, checkField, oneLine, publicField, readValue, renderTemplate, type Value } from "./form";
import { publicMessages, t, toLang, type Lang, type MessageKey } from "./i18n";
import { findFormByPath, loadForms } from "./store";
import { assessDelivery } from "./health";

/**
 * Contact Mail
 *
 * お問い合わせをメールで送るだけのプラグイン。入力された内容は保存しない。
 * 残すのは送信の記録（日時、フォーム、結果、失敗の理由、入力の文字数）と、送信回数の制限用のカウンターだけ。
 * メールが送れなかったときは何も残さず、送り主にエラーを返す。
 *
 * 公開ルート
 *   GET  paths                 受け付け中のフォームの URL の一覧
 *   GET  config?path=/contact  その URL のフォームの定義（項目・文言・決まった文言・Turnstile のサイトキー）
 *   POST send                  { form, values: { 差し込み用の名前: 値 }, token, _hp }
 *
 * 管理画面（サイドメニューの「Contact Mail」フォルダ）
 *   /forms  フォームの一覧と編集（src/admin.ts）
 *   /log       送信の記録。ダッシュボードのウィジェットにも出す
 *   /settings  共通の設定（送信先、Turnstile の鍵、送信回数の上限）。src/settings.ts
 *
 * 文言は src/i18n.ts の翻訳ファイル（日本語・英語）にある。
 */

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const HOUR_MS = 60 * 60 * 1000;
const LOG_DAYS = 90;

type Status = "sent" | "failed" | "rejected";
interface Delivery {
	createdAt: string;
	status: Status;
	/** 失敗・拒否の理由（機械的なコード） */
	reason: string | null;
	/** 入力の合計の文字数。内容そのものは残さない */
	chars: number;
	/** フォームの名前（送信した時点のもの） */
	form?: string;
}

interface Config {
	notifyTo: string | null;
	siteKey: string | null;
	secret: string | null;
	perHour: number;
}

async function readConfig(ctx: PluginContext): Promise<Config> {
	const [notifyTo, siteKey, secret, perHour] = await Promise.all([
		ctx.settings.get<string>("notifyTo"),
		ctx.settings.get<string>("turnstileSiteKey"),
		ctx.settings.get<string>("turnstileSecret"),
		ctx.settings.get<number>("perHour"),
	]);
	return {
		notifyTo: notifyTo?.trim() || null,
		siteKey: siteKey?.trim() || null,
		secret: secret?.trim() || null,
		perHour: typeof perHour === "number" && perHour > 0 ? perHour : 5,
	};
}

/** プラグイン全体として受け付けられる状態か（メールの送信手段と Turnstile の鍵） */
function isReady(ctx: PluginContext, c: Config): boolean {
	return Boolean(ctx.email && c.siteKey && c.secret);
}

async function logDelivery(ctx: PluginContext, status: Status, reason: string | null, chars: number, form?: string) {
	const record: Delivery = { createdAt: new Date().toISOString(), status, reason, chars, ...(form ? { form } : {}) };
	await ctx.storage.deliveries!.put(crypto.randomUUID(), record);
}

/** 古い記録を少しずつ消す（送信のたびに最大 100 件） */
async function prune(ctx: PluginContext) {
	const cutoff = new Date(Date.now() - LOG_DAYS * 24 * HOUR_MS).toISOString();
	const old = await ctx.storage.deliveries!.query({ where: { createdAt: { lt: cutoff } }, limit: 100 });
	if (old.items.length) await ctx.storage.deliveries!.deleteMany(old.items.map((i) => i.id));
	const oldLimits = await ctx.storage.limits!.query({
		where: { hour: { lt: Math.floor(Date.now() / HOUR_MS) - 48 } },
		limit: 100,
	});
	if (oldLimits.items.length) await ctx.storage.limits!.deleteMany(oldLimits.items.map((i) => i.id));
}

/** 送り主の IP を、このサイトだけのソルトでハッシュにする。元の IP には戻せない */
async function senderKey(ctx: PluginContext, ip: string | null): Promise<string> {
	let salt = await ctx.kv.get<string>("state:salt");
	if (!salt) {
		salt = crypto.randomUUID();
		await ctx.kv.set("state:salt", salt);
	}
	const bytes = new TextEncoder().encode(`${salt}:${ip ?? "unknown"}`);
	const digest = await crypto.subtle.digest("SHA-256", bytes);
	return [...new Uint8Array(digest)]
		.slice(0, 16)
		.map((b) => b.toString(16).padStart(2, "0"))
		.join("");
}

/** 1 時間あたりの回数を数える（全フォーム合計）。上限を超えたら false */
async function takeQuota(ctx: PluginContext, key: string, perHour: number): Promise<boolean> {
	const hour = Math.floor(Date.now() / HOUR_MS);
	const id = `${key}:${hour}`;
	const current = (await ctx.storage.limits!.get(id)) as { count: number; hour: number } | null;
	const count = current?.count ?? 0;
	if (count >= perHour) return false;
	await ctx.storage.limits!.put(id, { count: count + 1, hour });
	return true;
}

async function verifyTurnstile(ctx: PluginContext, secret: string, token: string, ip: string | null) {
	if (!token || token.length > 2048) return "failed" as const;
	try {
		const res = await ctx.http!.fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ secret, response: token, ...(ip ? { remoteip: ip } : {}) }),
		});
		const data = (await res.json()) as { success?: boolean };
		return data.success === true ? ("ok" as const) : ("failed" as const);
	} catch {
		return "unavailable" as const;
	}
}

function requestIp(meta: unknown): string | null {
	if (meta && typeof meta === "object" && "ip" in meta) {
		const ip = (meta as { ip: unknown }).ip;
		return typeof ip === "string" && ip ? ip : null;
	}
	return null;
}

function queryParam(request: { url: string } | undefined, name: string): string | null {
	try {
		return request ? new URL(request.url).searchParams.get(name) : null;
	} catch {
		return null;
	}
}

const plugin: SandboxedPlugin = {
	routes: {
		config: {
			public: true,
			methods: ["GET"],
			request: { body: "none" },
			cacheControl: "no-store",
			handler: async (routeCtx, ctx) => {
				const form = await findFormByPath(ctx, queryParam(routeCtx.request, "path"));
				if (!form) return { found: false };
				const c = await readConfig(ctx);
				const notifyTo = form.notifyTo || c.notifyTo;
				return {
					found: true,
					id: form.id,
					lang: form.lang,
					open: form.enabled && isReady(ctx, c) && Boolean(notifyTo) && form.fields.length > 0,
					siteKey: c.siteKey,
					texts: form.texts,
					fields: form.fields.map((f) => publicField(f, form.lang)),
					messages: publicMessages(form.lang),
				};
			},
		},

		/** 受け付け中のフォームの URL の一覧。サイト側の部品が、どの URL でフォームを出すか判断するのに使う */
		paths: {
			public: true,
			methods: ["GET"],
			request: { body: "none" },
			cacheControl: "no-store",
			handler: async (_routeCtx, ctx) => {
				const forms = await loadForms(ctx);
				return { paths: forms.filter((f) => f.enabled).map((f) => f.path) };
			},
		},

		send: {
			public: true,
			methods: ["POST"],
			request: { body: "json", maxBytes: 64 * 1024 },
			handler: async (routeCtx, ctx) => {
				const input = (routeCtx.input ?? {}) as Record<string, unknown>;
				const form = (await loadForms(ctx)).find((f) => f.id === input.form);
				const lang: Lang = form?.lang ?? "ja";
				const L = (key: MessageKey) => t(lang, key);
				if (!form || !form.enabled) return { ok: false, error: L("send.closed") };

				// スパム用のわなに何か入っていたら、成功したふりをして何もしない
				if (typeof input._hp === "string" && input._hp.trim()) {
					await logDelivery(ctx, "rejected", "honeypot", 0, form.name);
					return { ok: true };
				}

				const raw = (input.values && typeof input.values === "object" ? input.values : {}) as Record<string, unknown>;
				const values = new Map<string, Value>();
				const fieldErrors: Record<string, string> = {};
				for (const f of form.fields) {
					const v = readValue(f, raw[f.key]);
					values.set(f.key, v);
					const error = checkField(f, v, lang);
					if (error) fieldErrors[f.key] = error;
				}
				if (Object.keys(fieldErrors).length) return { ok: false, error: L("send.invalid"), fields: fieldErrors };
				const chars = [...values.values()].reduce((sum, v) => sum + (Array.isArray(v) ? v.join("").length : v.length), 0);
				const log = (status: Status, reason: string | null) => logDelivery(ctx, status, reason, chars, form.name);

				const c = await readConfig(ctx);
				const notifyTo = form.notifyTo || c.notifyTo;
				if (!isReady(ctx, c) || !notifyTo) {
					await log("failed", "not_configured");
					return { ok: false, error: L("send.closed") };
				}

				const ip = requestIp(routeCtx.requestMeta);
				if (!(await takeQuota(ctx, await senderKey(ctx, ip), c.perHour))) {
					await log("rejected", "rate_limited");
					return { ok: false, error: L("send.rateLimited") };
				}

				const human = await verifyTurnstile(ctx, c.secret!, typeof input.token === "string" ? input.token : "", ip);
				if (human === "unavailable") {
					await log("failed", "turnstile_unavailable");
					return { ok: false, error: L("send.turnstileUnavailable") };
				}
				if (human === "failed") {
					await log("rejected", "turnstile_failed");
					return { ok: false, error: L("send.turnstileFailed") };
				}

				// 管理者宛
				const replyTo = adminReplyTo(form, values);
				try {
					await ctx.email!.send({
						to: notifyTo,
						...(replyTo ? { replyTo } : {}),
						subject: renderTemplate(form.adminMail.subject, form, values, true),
						text: renderTemplate(form.adminMail.body, form, values),
					});
				} catch (error) {
					ctx.log.warn("contact-mail: send failed", { error: error instanceof Error ? error.message : String(error) });
					await log("failed", "send_error");
					return { ok: false, error: L("send.failed") };
				}

				// 送り主宛の自動返信。失敗しても、管理者には届いているので送信は成功にする
				let reason: string | null = null;
				const replyAddress = form.autoReply.enabled ? String(values.get(form.autoReply.to) ?? "") : "";
				if (EMAIL_RE.test(replyAddress)) {
					try {
						await ctx.email!.send({
							to: oneLine(replyAddress),
							subject: renderTemplate(form.autoReply.subject, form, values, true),
							text: renderTemplate(form.autoReply.body, form, values),
						});
					} catch (error) {
						ctx.log.warn("contact-mail: auto-reply failed", { error: error instanceof Error ? error.message : String(error) });
						reason = "reply_failed";
					}
				}

				await log("sent", reason);
				await prune(ctx).catch(() => {});
				return { ok: true };
			},
		},

		/** 管理ページ（/forms、/log）とダッシュボードのウィジェット */
		admin: {
			handler: async (routeCtx, ctx) => {
				const input = (routeCtx.input ?? {}) as { page?: unknown };
				const lang = toLang(routeCtx.ui?.locale);
				const L = (key: MessageKey, params?: Record<string, string | number>) => t(lang, key, params);
				if (input.page === "/forms") return formsPage(ctx, input as Parameters<typeof formsPage>[1], lang);
				if (input.page === "/settings") return settingsPage(ctx, input as Parameters<typeof settingsPage>[1], lang);

				const isWidget = typeof input.page === "string" && input.page.startsWith("widget:");
				const limit = isWidget ? 10 : 50;
				const c = await readConfig(ctx);
				// 表示は limit 件。警告の判定には、表示件数と関係なく最新 50 件を使う
				const latest = await ctx.storage.deliveries!.query({ orderBy: { createdAt: "desc" }, limit: 50 });
				const recent = { items: latest.items.slice(0, limit) };
				const health = assessDelivery(latest.items.map((i) => i.data as Delivery));
				const sep = lang === "ja" ? "、" : ", ";
				const warning = health.warn
					? [
							{
								type: "banner",
								variant: "alert",
								title: L("admin.log.warn.title"),
								description: [
									L("admin.log.warn.summary", { failed: health.failed, total: health.total }),
									L("admin.log.warn.reasons", {
										list: health.reasons
											.slice(0, 3)
											.map((r) => lang === "ja" ? `${L(`reason.${r.reason}` as MessageKey)}（${r.count} 件）` : `${L(`reason.${r.reason}` as MessageKey)} (${r.count})`)
											.join(sep),
									}),
									L("admin.log.warn.where"),
								].join("\n"),
							},
						]
					: [];
				const missing = [
					!c.notifyTo && L("admin.log.missing.notifyTo"),
					!ctx.email && L("admin.log.missing.email"),
					!c.siteKey && L("admin.log.missing.siteKey"),
					!c.secret && L("admin.log.missing.secret"),
				].filter(Boolean) as string[];
				return {
					blocks: [
						...(isWidget ? [] : [{ type: "header", text: L("admin.log.title") }]),
						{ type: "section", text: L("admin.log.intro", { n: limit }) },
						missing.length
							? {
									type: "banner",
									variant: "alert",
									title: L("admin.log.notReady"),
									description: L("admin.log.missing", { list: missing.join(lang === "ja" ? "、" : ", ") }),
								}
							: { type: "banner", title: L("admin.log.ready"), description: L("admin.log.readyText", { to: c.notifyTo! }) },
						...warning,
						{
							type: "table",
							page_action_id: "log",
							columns: [
								// 時刻は管理画面がブラウザの時刻で「3 分前」のように出す（サイトのタイムゾーンはプラグインに渡らないため）
								{ key: "time", label: L("admin.log.time"), format: "relative_time" },
								{ key: "form", label: L("admin.log.form") },
								{ key: "status", label: L("admin.log.status"), format: "badge" },
								{ key: "reason", label: L("admin.log.reason") },
								{ key: "chars", label: L("admin.log.chars"), format: "number" },
							],
							rows: recent.items.map(({ data }) => {
								const d = data as Delivery;
								return {
									time: d.createdAt,
									form: d.form ?? "",
									status: L(`status.${d.status}` as MessageKey),
									reason: d.reason ? L(`reason.${d.reason}` as MessageKey) : "",
									chars: d.chars,
								};
							}),
							empty_text: L("admin.log.empty"),
						},
					],
				};
			},
		},
	},
};

export default plugin;
