/**
 * フォームの保存と読み込み。すべてのフォームを ctx.kv の "forms" に配列で持つ。
 * 以前の 1 フォームだけの形（"form"）が残っていれば、最初の読み込みで移す。
 */
import type { PluginContext } from "emdash/plugin";
import { MAX_FORMS, newForm, normalizeForm, normalizePath, type FormDef } from "./form";
import { toLang } from "./i18n";

const KEY = "forms";
const LEGACY_KEY = "form";

/** サイトの仕組みが使う URL。フォームには使えない（"/_" で始まる URL は、そもそも形のチェックで弾く） */
const RESERVED = ["/api", "/rss", "/rss.xml", "/sitemap", "/robots.txt", "/favicon.ico", "/404", "/500"];

export const newId = () => `form_${crypto.randomUUID().replace(/-/g, "").slice(0, 10)}`;

export function isReservedPath(path: string): boolean {
	return RESERVED.some((r) => path === r || path.startsWith(`${r}/`));
}

export async function loadForms(ctx: PluginContext): Promise<FormDef[]> {
	const raw = await ctx.kv.get<unknown>(KEY);
	if (Array.isArray(raw)) {
		const forms = raw.map((f) => normalizeForm(f, newId())).slice(0, MAX_FORMS);
		const seen = new Set<string>();
		return forms.filter((f) => !seen.has(f.id) && seen.add(f.id));
	}
	// 初めて：以前の 1 フォームの定義（0.1.0 より前の開発版）があれば移す。なければ、サイトの言語で /contact のフォームを作る
	const legacy = await ctx.kv.get<Record<string, unknown>>(LEGACY_KEY);
	const first = legacy ? migrateLegacy(legacy) : newForm(toLang(ctx.site?.locale), newId(), "/contact");
	await ctx.kv.set(KEY, [first]);
	if (legacy) await ctx.kv.delete(LEGACY_KEY);
	return [first];
}

function migrateLegacy(legacy: Record<string, unknown>): FormDef {
	const base = newForm("ja", newId(), "/contact");
	const subjectField = typeof legacy.subjectField === "string" ? legacy.subjectField : "name";
	return normalizeForm(
		{
			...base,
			fields: legacy.fields ?? base.fields,
			texts: { ...base.texts, ...((legacy.texts as object) ?? {}) },
			adminMail: {
				...base.adminMail,
				subject: subjectField ? `[お問い合わせ] {{${subjectField}}} さんから` : "[お問い合わせ]",
				replyTo: typeof legacy.replyTo === "string" ? legacy.replyTo : "email",
			},
		},
		base.id,
	);
}

export async function saveForms(ctx: PluginContext, forms: FormDef[]) {
	await ctx.kv.set(
		KEY,
		forms.slice(0, MAX_FORMS).map((f) => normalizeForm(f, f.id)),
	);
}

export async function findFormByPath(ctx: PluginContext, rawPath: unknown): Promise<FormDef | null> {
	const path = normalizePath(rawPath);
	if (!path) return null;
	return (await loadForms(ctx)).find((f) => f.path === path) ?? null;
}
