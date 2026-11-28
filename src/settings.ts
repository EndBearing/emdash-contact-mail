/**
 * 管理ページ「Settings」（/settings）。すべてのフォームに共通の設定を、管理者の言語で編集する。
 * 値は ctx.settings に保存する。シークレットキーは manifest の settingsSchema で secret と宣言しているので、
 * EmDash が暗号化して保存する。プラグインの一覧の歯車（翻訳されない画面）からも、同じ値を編集できる。
 */
import type { PluginContext } from "emdash/plugin";
import { t, type Lang, type MessageKey } from "./i18n";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

type Interaction = { type?: string; action_id?: string; values?: Record<string, unknown> };

export async function settingsPage(ctx: PluginContext, input: Interaction, lang: Lang) {
	const L = (key: MessageKey) => t(lang, key);
	let toast: { message: string; type: "success" | "error" } | undefined;

	if (input.type === "form_submit" && input.action_id === "save_settings") {
		const v = input.values ?? {};
		const notifyTo = typeof v.notifyTo === "string" ? v.notifyTo.trim() : "";
		const siteKey = typeof v.siteKey === "string" ? v.siteKey.trim() : "";
		const secret = typeof v.secret === "string" ? v.secret.trim() : "";
		const perHour = Math.min(100, Math.max(1, Math.floor(Number(v.perHour) || 5)));
		if (notifyTo && !EMAIL_RE.test(notifyTo)) {
			toast = { message: L("admin.settings.emailInvalid"), type: "error" };
		} else {
			await ctx.settings.set("notifyTo", notifyTo);
			await ctx.settings.set("turnstileSiteKey", siteKey);
			await ctx.settings.set("perHour", perHour);
			// 空なら今のシークレットキーのまま
			if (secret) await ctx.settings.set("turnstileSecret", secret);
			toast = { message: L("admin.saved"), type: "success" };
		}
	}

	const [notifyTo, siteKey, secret, perHour] = await Promise.all([
		ctx.settings.get<string>("notifyTo"),
		ctx.settings.get<string>("turnstileSiteKey"),
		ctx.settings.get<string>("turnstileSecret"),
		ctx.settings.get<number>("perHour"),
	]);

	return {
		...(toast ? { toast } : {}),
		blocks: [
			{ type: "header", text: L("admin.settings.title") },
			{ type: "context", text: L("admin.settings.intro") },
			{
				type: "form",
				block_id: "settings",
				fields: [
					{ type: "text_input", action_id: "notifyTo", label: L("admin.settings.notifyTo"), initial_value: notifyTo ?? "" },
					{ type: "text_input", action_id: "siteKey", label: L("admin.settings.siteKey"), initial_value: siteKey ?? "" },
					{ type: "secret_input", action_id: "secret", label: L("admin.settings.secret"), has_value: Boolean(secret) },
					{ type: "number_input", action_id: "perHour", label: L("admin.settings.perHour"), min: 1, max: 100, initial_value: perHour ?? 5 },
				],
				submit: { label: L("admin.settings.save"), action_id: "save_settings" },
			},
			{ type: "context", text: L("admin.settings.turnstileHelp") },
		],
	};
}
