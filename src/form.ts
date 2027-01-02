/**
 * フォームの定義（項目・文言・メール）と、入力のチェック。
 * すべてのフォームは ctx.kv の "forms" にまとめて保存する（src/store.ts）。
 */
import { sanitizeHtml } from "./html";
import { LANG_CODES, t, type Lang, type MessageKey } from "./i18n";

export const FIELD_TYPES = ["text", "textarea", "email", "tel", "url", "number", "date", "select", "radio", "checkbox", "consent"] as const;
export type FieldType = (typeof FIELD_TYPES)[number];

/** 入力チェックのプリセット（正規表現）。名前とメッセージは i18n.ts の preset.* */
export const PRESETS = {
	none: null,
	email: "^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$",
	tel_jp: "^(?=(?:\\D*\\d){10,11}\\D*$)[0-9-]+$",
	tel_intl: "^\\+?(?=(?:\\D*\\d){7,15}\\D*$)[0-9 ()-]+$",
	url: "^https?://[^\\s]+$",
	postal_jp: "^\\d{3}-?\\d{4}$",
	katakana: "^[ァ-ヶー　 ]+$",
	hiragana: "^[ぁ-んー　 ]+$",
	digits: "^[0-9]+$",
	alnum: "^[A-Za-z0-9]+$",
} as const;
export type Preset = keyof typeof PRESETS;
export const PRESET_KEYS = Object.keys(PRESETS) as Preset[];

/** 種類ごとに必ずかけるチェック。電話番号は、プリセットを選ばなければ言語に合わせる */
function typePreset(f: Field, lang: Lang): Preset {
	if (f.type === "email") return "email";
	if (f.type === "url") return "url";
	if (f.type === "tel" && f.preset === "none") return lang === "ja" ? "tel_jp" : "tel_intl";
	return f.preset;
}

export const TEXT_TYPES: FieldType[] = ["text", "textarea", "email", "tel", "url"];
export const CHOICE_TYPES: FieldType[] = ["select", "radio", "checkbox"];
export const KEY_RE = /^[a-z][a-z0-9_]{0,39}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export interface Field {
	/** 差し込み用の名前。メールの {{key}} で使う */
	key: string;
	label: string;
	type: FieldType;
	required: boolean;
	placeholder: string;
	help: string;
	options: string[];
	preset: Preset;
	/** 文字数の下限・上限（テキスト系）、値の下限・上限（数値）。0 は指定なし */
	min: number;
	max: number;
}

export const TEXT_KEYS = ["title", "lead", "confirmLead", "toConfirm", "back", "send", "doneTitle", "doneBody", "closed"] as const;
export type Texts = Record<(typeof TEXT_KEYS)[number], string>;

export interface Mail {
	subject: string;
	body: string;
}

export interface FormDef {
	id: string;
	name: string;
	/** サイトの URL のパス。例："/contact" */
	path: string;
	lang: Lang;
	enabled: boolean;
	/** 送信先。空ならプラグインの設定の送信先 */
	notifyTo: string;
	fields: Field[];
	texts: Texts;
	adminMail: Mail & { replyTo: string };
	autoReply: Mail & { enabled: boolean; to: string };
	/** 最後に保存した日時（ISO 形式）。一覧の「更新」に出す */
	updatedAt: string;
}

export const MAX_FORMS = 20;
export const MAX_FIELDS = 30;
const MAX_TEXT = 5000;
const MAX_OPTIONS = 50;

const s = (v: unknown, max = 500) => (typeof v === "string" ? v.trim().slice(0, max) : "");
const n = (v: unknown) => {
	const num = typeof v === "string" ? Number(v) : v;
	return typeof num === "number" && Number.isFinite(num) && num > 0 ? Math.floor(num) : 0;
};

export const newField = (f: Partial<Field> & Pick<Field, "key" | "label" | "type">): Field => ({
	required: false,
	placeholder: "",
	help: "",
	options: [],
	preset: "none",
	min: 0,
	max: 0,
	...f,
});

export function defaultTexts(lang: Lang): Texts {
	return Object.fromEntries(TEXT_KEYS.map((k) => [k, t(lang, `default.${k}` as MessageKey)])) as Texts;
}

export function newForm(lang: Lang, id: string, path: string): FormDef {
	return {
		id,
		name: t(lang, "default.formName"),
		path,
		lang,
		enabled: true,
		notifyTo: "",
		fields: [
			newField({ key: "name", label: t(lang, "default.name"), type: "text", required: true, max: 100 }),
			newField({ key: "email", label: t(lang, "default.email"), type: "email", required: true, help: t(lang, "default.emailHelp"), max: 254 }),
			newField({ key: "message", label: t(lang, "default.message"), type: "textarea", required: true, max: 5000 }),
		],
		texts: defaultTexts(lang),
		adminMail: { subject: t(lang, "default.adminSubject"), body: t(lang, "default.adminBody"), replyTo: "email" },
		autoReply: { enabled: false, to: "email", subject: t(lang, "default.replySubject"), body: t(lang, "default.replyBody") },
		updatedAt: new Date().toISOString(),
	};
}

/** サイトの URL のパスをそろえる。形が正しくなければ null */
export function normalizePath(raw: unknown): string | null {
	let p = s(raw, 200).toLowerCase();
	if (!p) return null;
	if (!p.startsWith("/")) p = `/${p}`;
	p = p.replace(/\/{2,}/g, "/").replace(/\/$/, "");
	return /^(\/[a-z0-9][a-z0-9-]*)+$/.test(p) ? p : null;
}

export function normalizeField(raw: Record<string, unknown>, key: string): Field {
	const type = (FIELD_TYPES as readonly string[]).includes(raw.type as string) ? (raw.type as FieldType) : "text";
	const options = (Array.isArray(raw.options) ? raw.options : s(raw.options, 10000).split("\n"))
		.map((o) => s(o, 200))
		.filter(Boolean)
		.slice(0, MAX_OPTIONS);
	return {
		key,
		label: s(raw.label, 100) || key,
		type,
		required: raw.required === true,
		placeholder: s(raw.placeholder, 200),
		// 上限は入力の長さ（1000文字）。サニタイズで rel の追加や閉じタグの補完が入るため、保存結果はそれより長くなることがある
		help: type === "consent" ? sanitizeHtml(s(raw.help, 1000)) : s(raw.help, 500),
		options: CHOICE_TYPES.includes(type) ? [...new Set(options)] : [],
		preset: TEXT_TYPES.includes(type) && PRESET_KEYS.includes(raw.preset as Preset) ? (raw.preset as Preset) : "none",
		min: n(raw.min),
		max: n(raw.max),
	};
}

export function normalizeForm(raw: unknown, fallbackId: string): FormDef {
	const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
	const lang = (LANG_CODES as string[]).includes(r.lang as string) ? (r.lang as Lang) : "ja";
	const base = newForm(lang, s(r.id, 40) || fallbackId, normalizePath(r.path) ?? "/contact");
	const seen = new Set<string>();
	const fields = (Array.isArray(r.fields) ? r.fields : base.fields)
		.filter((f): f is Record<string, unknown> => !!f && typeof f === "object")
		.map((f) => normalizeField(f, s(f.key, 40)))
		.filter((f) => KEY_RE.test(f.key) && !seen.has(f.key) && seen.add(f.key))
		.slice(0, MAX_FIELDS);
	const rt = (r.texts ?? {}) as Record<string, unknown>;
	const texts = Object.fromEntries(TEXT_KEYS.map((k) => [k, s(rt[k], 2000) || base.texts[k]])) as Texts;
	const am = (r.adminMail ?? {}) as Record<string, unknown>;
	const ar = (r.autoReply ?? {}) as Record<string, unknown>;
	const isEmailField = (k: string) => fields.some((f) => f.key === k && f.type === "email");
	const replyTo = s(am.replyTo, 40);
	const replyField = s(ar.to, 40);
	return {
		id: base.id,
		name: s(r.name, 100) || base.name,
		path: base.path,
		lang,
		enabled: r.enabled !== false,
		notifyTo: EMAIL_RE.test(s(r.notifyTo, 254)) ? s(r.notifyTo, 254) : "",
		fields,
		texts,
		adminMail: {
			subject: oneLine(s(am.subject, 300)) || base.adminMail.subject,
			body: s(am.body, 10000) || base.adminMail.body,
			replyTo: isEmailField(replyTo) ? replyTo : "",
		},
		autoReply: {
			enabled: ar.enabled === true && isEmailField(replyField),
			to: isEmailField(replyField) ? replyField : "",
			subject: oneLine(s(ar.subject, 300)) || base.autoReply.subject,
			body: s(ar.body, 10000) || base.autoReply.body,
		},
		updatedAt: /^\d{4}-\d{2}-\d{2}T/.test(s(r.updatedAt, 40)) ? s(r.updatedAt, 40) : base.updatedAt,
	};
}

export const oneLine = (v: string) => v.replace(/[\r\n]+/g, " ").trim();

/** 管理者宛メールの返信先。指定の項目の値が、改行を含まないメールアドレスのときだけ返す */
export function adminReplyTo(form: FormDef, values: Map<string, Value>): string | undefined {
	if (!form.adminMail.replyTo) return undefined;
	const raw = values.get(form.adminMail.replyTo);
	if (typeof raw !== "string") return undefined;
	const v = oneLine(raw);
	return v === raw && EMAIL_RE.test(v) ? v : undefined;
}

/** サイトに渡す項目の定義（プリセットを正規表現とメッセージに展開） */
export function publicField(f: Field, lang: Lang) {
	const preset = typePreset(f, lang);
	return {
		key: f.key,
		label: f.label,
		type: f.type,
		required: f.required,
		placeholder: f.placeholder,
		help: f.type === "consent" ? sanitizeHtml(f.help) : f.help,
		options: f.options,
		min: f.min,
		max: f.max,
		pattern: PRESETS[preset],
		patternMessage: preset === "none" ? "" : t(lang, `preset.${preset}.error` as MessageKey),
	};
}

export type Value = string | string[];

export function requiredMessage(f: Pick<Field, "type" | "label">, lang: Lang): string {
	if (f.type === "consent") return t(lang, "error.consent");
	if (["select", "radio", "checkbox", "date"].includes(f.type)) return t(lang, "error.requiredChoice", { label: f.label });
	return t(lang, "error.required", { label: f.label });
}

/** 1 つの項目をチェックする。エラーがなければ null */
export function checkField(f: Field, value: Value, lang: Lang): string | null {
	const empty = Array.isArray(value) ? value.length === 0 : value === "";
	if (empty) return f.required ? requiredMessage(f, lang) : null;

	if (CHOICE_TYPES.includes(f.type)) {
		const values = Array.isArray(value) ? value : [value];
		if (f.type !== "checkbox" && values.length > 1) return t(lang, "error.oneChoice");
		if (values.some((v) => !f.options.includes(v))) return t(lang, "error.choice");
		return null;
	}
	if (Array.isArray(value)) return t(lang, "error.shape");
	if (f.type === "consent") return value === "yes" ? null : t(lang, "error.consent");
	if (f.type === "number") {
		const num = Number(value);
		if (!/^-?\d+(\.\d+)?$/.test(value) || !Number.isFinite(num)) return t(lang, "error.number");
		if (f.min && num < f.min) return t(lang, "error.numberMin", { n: f.min });
		if (f.max && num > f.max) return t(lang, "error.numberMax", { n: f.max });
		return null;
	}
	if (f.type === "date") return /^\d{4}-\d{2}-\d{2}$/.test(value) ? null : t(lang, "error.date");

	const len = [...value].length;
	if (f.min && len < f.min) return t(lang, "error.minLength", { n: f.min });
	const max = f.max || (f.type === "textarea" ? MAX_TEXT : 500);
	if (len > max) return t(lang, "error.maxLength", { n: max.toLocaleString(lang) });
	const { pattern, patternMessage } = publicField(f, lang);
	if (pattern && !new RegExp(pattern, "u").test(value)) return patternMessage;
	return null;
}

/** 送られてきた値を、定義に沿って取り出す */
export function readValue(f: Field, raw: unknown): Value {
	if (f.type === "checkbox") {
		const list = Array.isArray(raw) ? raw : raw == null || raw === "" ? [] : [raw];
		return list
			.filter((v): v is string => typeof v === "string")
			.map((v) => v.slice(0, 200))
			.slice(0, MAX_OPTIONS);
	}
	if (typeof raw !== "string") return "";
	const v = raw.replace(/\r\n?/g, "\n");
	return (f.type === "textarea" ? v.trim() : v.replace(/\s+/g, " ").trim()).slice(0, MAX_TEXT + 1);
}

/** メール用に値を文字にする */
export function displayValue(f: Field, value: Value | undefined, lang: Lang): string {
	if (value === undefined) return "";
	if (Array.isArray(value)) return value.length ? value.join(t(lang, "value.join")) : t(lang, "value.unselected");
	if (f.type === "consent") return value === "yes" ? t(lang, "value.agreed") : t(lang, "value.notAgreed");
	return value || t(lang, "value.empty");
}

/**
 * メールの件名・本文の差し込みを置き換える。
 * {{form_name}} フォームの名前、{{all_fields}} 全項目の一覧、{{項目の差し込み用の名前}} その項目の値
 */
export function renderTemplate(template: string, form: FormDef, values: Map<string, Value>, subject = false): string {
	const all = form.fields.map((f) => `■ ${f.label}\n${displayValue(f, values.get(f.key), form.lang)}\n`).join("\n");
	const out = template.replace(/\{\{\s*([a-z][a-z0-9_]*)\s*\}\}/g, (m, key: string) => {
		if (key === "form_name") return form.name;
		if (key === "all_fields") return subject ? "" : all.trimEnd();
		const f = form.fields.find((x) => x.key === key);
		return f ? displayValue(f, values.get(key), form.lang) : m;
	});
	return subject ? oneLine(out).slice(0, 200) : out;
}
