/**
 * 管理ページ「Forms」（/forms）。Block Kit で、フォームの一覧と、フォームごとの設定を編集する。
 * 文言はすべて i18n.ts の翻訳ファイルから、管理者の言語で出す。
 */
import type { PluginContext } from "emdash/plugin";
import {
	CHOICE_TYPES,
	FIELD_TYPES,
	KEY_RE,
	MAX_FIELDS,
	MAX_FORMS,
	PRESET_KEYS,
	TEXT_KEYS,

	newForm,
	normalizeField,
	normalizePath,
	type Field,
	type FormDef,
	type Texts,
} from "./form";
import { LANG_CODES, t, type Lang, type MessageKey } from "./i18n";
import { isReservedPath, loadForms, newId, saveForms } from "./store";

type Interaction = {
	type?: string;
	action_id?: string;
	block_id?: string;
	value?: unknown;
	values?: Record<string, unknown>;
};
type Toast = { message: string; type: "success" | "error" | "info" };
type Ref = { form?: string; field?: string; tab?: number };

const TAB = { basic: 0, fields: 1, texts: 2, adminMail: 3, reply: 4 } as const;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export async function formsPage(ctx: PluginContext, input: Interaction, lang: Lang) {
	const L = (key: MessageKey, params?: Record<string, string | number>) => t(lang, key, params);
	const ok = (message: string): Toast => ({ message, type: "success" });
	const fail = (message: string): Toast => ({ message, type: "error" });

	let forms = await loadForms(ctx);
	const ref: Ref = input.value && typeof input.value === "object" ? (input.value as Ref) : { form: String(input.value ?? "") };
	const save = async () => {
		await saveForms(ctx, forms);
		forms = await loadForms(ctx);
	};
	const get = (id: string | undefined) => forms.find((f) => f.id === id);

	// ---- 画面 ----
	const list = (toast?: Toast) => ({
		...(toast ? { toast } : {}),
		blocks: [
			{ type: "header", text: L("admin.forms.title") },
			{ type: "context", text: L("admin.forms.intro") },
			...(forms.length
				? forms.flatMap((f) => [
						{ type: "section", text: f.enabled ? f.name : `${f.name}（${L("admin.off")}）` },
						{
							type: "context",
							text: L("admin.forms.summary", {
								path: f.path,
								lang: L(`lang.${f.lang}` as MessageKey),
								n: f.fields.length,
								reply: f.autoReply.enabled ? L("admin.on") : L("admin.off"),
							}),
						},
						{
							type: "actions",
							elements: [
								{ type: "button", label: L("admin.forms.edit"), action_id: "edit_form", value: { form: f.id }, style: "primary" },
								{ type: "button", label: L("admin.forms.duplicate"), action_id: "duplicate_form", value: { form: f.id } },
								{
									type: "button",
									label: L("admin.forms.delete"),
									action_id: "delete_form",
									value: { form: f.id },
									style: "danger",
									confirm: {
										title: L("admin.forms.deleteTitle", { name: f.name }),
										text: L("admin.forms.deleteText"),
										confirm: L("admin.forms.delete"),
										deny: L("admin.cancel"),
									},
								},
							],
						},
						{ type: "divider" },
					])
				: [{ type: "empty", title: L("admin.forms.empty"), description: L("admin.forms.emptyHelp") }]),
			{ type: "actions", elements: [{ type: "button", label: L("admin.forms.add"), action_id: "add_form", style: "primary" }] },
		],
	});

	const view = (form: FormDef, tab: number, toast?: Toast) => {
		const n = form.fields.length;
		const emailOptions = [
			{ label: L("admin.mail.none"), value: "" },
			...form.fields.filter((f) => f.type === "email").map((f) => ({ label: f.label, value: f.key })),
		];
		const vars = form.fields.map((f) => `{{${f.key}}}（${f.label}）`).join("、");
		const fieldBlocks = form.fields.flatMap((f, i) => [
			{
				type: "section",
				text:
					L("admin.fields.summary", { i: i + 1, label: f.label, type: L(`type.${f.type}` as MessageKey) }) +
					(f.required ? `・${L("admin.fields.required")}` : "") +
					(f.preset !== "none" ? `・${L(`preset.${f.preset}` as MessageKey)}` : "") +
					(CHOICE_TYPES.includes(f.type) ? `（${f.options.join(" / ")}）` : ""),
			},
			{ type: "context", text: L("admin.fields.key", { key: f.key }) },
			{
				type: "actions",
				elements: [
					{ type: "button", label: L("admin.fields.edit"), action_id: "edit_field", value: { form: form.id, field: f.key }, style: "primary" },
					...(i > 0 ? [{ type: "button", label: L("admin.fields.up"), action_id: "move_up", value: { form: form.id, field: f.key } }] : []),
					...(i < n - 1 ? [{ type: "button", label: L("admin.fields.down"), action_id: "move_down", value: { form: form.id, field: f.key } }] : []),
					{
						type: "button",
						label: L("admin.fields.delete"),
						action_id: "delete_field",
						value: { form: form.id, field: f.key },
						style: "danger",
						confirm: {
							title: L("admin.fields.deleteTitle", { label: f.label }),
							text: L("admin.fields.deleteText"),
							confirm: L("admin.fields.delete"),
							deny: L("admin.cancel"),
						},
					},
				],
			},
		]);
		const textInput = (action_id: string, label: string, initial_value: string, multiline = false) => ({
			type: "text_input",
			action_id,
			label,
			initial_value,
			...(multiline ? { multiline: true } : {}),
		});

		return {
			...(toast ? { toast } : {}),
			blocks: [
				{ type: "header", text: L("admin.form.heading", { name: form.name }) },
				{ type: "context", text: L("admin.form.liveNote", { path: form.path }) },
				{ type: "actions", elements: [{ type: "button", label: L("admin.backToList"), action_id: "back_list" }] },
				{
					type: "tab",
					default_tab: tab,
					panels: [
						{
							label: L("admin.tab.basic"),
							blocks: [
								{
									type: "form",
									block_id: `form:${form.id}`,
									fields: [
										textInput("name", L("admin.basic.name"), form.name),
										textInput("path", L("admin.basic.path"), form.path),
										{
											type: "select",
											action_id: "lang",
											label: L("admin.basic.lang"),
											options: LANG_CODES.map((c) => ({ label: L(`lang.${c}` as MessageKey), value: c })),
											initial_value: form.lang,
										},
										textInput("notifyTo", L("admin.basic.notifyTo"), form.notifyTo),
										{ type: "toggle", action_id: "enabled", label: L("admin.basic.enabled"), initial_value: form.enabled },
									],
									submit: { label: L("admin.basic.save"), action_id: "save_basic" },
								},
							],
						},
						{
							label: L("admin.tab.fields"),
							blocks: [
								...(n ? fieldBlocks : [{ type: "empty", title: L("admin.fields.empty") }]),
								{ type: "divider" },
								{
									type: "actions",
									elements: [{ type: "button", label: L("admin.fields.add"), action_id: "add_field", value: { form: form.id }, style: "primary" }],
								},
							],
						},
						{
							label: L("admin.tab.texts"),
							blocks: [
								{
									type: "form",
									block_id: `form:${form.id}`,
									fields: TEXT_KEYS.map((k) =>
										textInput(k, L(`admin.texts.${k}` as MessageKey), form.texts[k], ["lead", "confirmLead", "doneBody", "closed"].includes(k)),
									),
									submit: { label: L("admin.texts.save"), action_id: "save_texts" },
								},
							],
						},
						{
							label: L("admin.tab.adminMail"),
							blocks: [
								{ type: "context", text: L("admin.mail.vars", { vars }) },
								{
									type: "form",
									block_id: `form:${form.id}`,
									fields: [
										textInput("subject", L("admin.mail.subject"), form.adminMail.subject),
										textInput("body", L("admin.mail.body"), form.adminMail.body, true),
										{ type: "select", action_id: "replyTo", label: L("admin.mail.replyTo"), options: emailOptions, initial_value: form.adminMail.replyTo },
									],
									submit: { label: L("admin.mail.saveAdmin"), action_id: "save_admin_mail" },
								},
							],
						},
						{
							label: L("admin.tab.reply"),
							blocks: [
								{ type: "banner", variant: "alert", description: L("admin.reply.warn") },
								{ type: "context", text: L("admin.mail.vars", { vars }) },
								{
									type: "form",
									block_id: `form:${form.id}`,
									fields: [
										{ type: "toggle", action_id: "enabled", label: L("admin.reply.enabled"), initial_value: form.autoReply.enabled },
										{ type: "select", action_id: "to", label: L("admin.reply.to"), options: emailOptions, initial_value: form.autoReply.to },
										textInput("subject", L("admin.mail.subject"), form.autoReply.subject),
										textInput("body", L("admin.mail.body"), form.autoReply.body, true),
									],
									submit: { label: L("admin.reply.save"), action_id: "save_reply" },
								},
							],
						},
					],
				},
			],
		};
	};

	const fieldEditor = (form: FormDef, f: Field | null, draft?: Field, toast?: Toast) => {
		const v = draft ?? f;
		return {
			...(toast ? { toast } : {}),
			blocks: [
				{ type: "header", text: f ? L("admin.field.editTitle", { label: f.label }) : L("admin.field.addTitle") },
				{
					type: "form",
					block_id: `field:${form.id}:${f?.key ?? ""}`,
					fields: [
						{ type: "text_input", action_id: "label", label: L("admin.field.label"), initial_value: v?.label ?? "" },
						{ type: "text_input", action_id: "key", label: L("admin.field.key"), initial_value: v?.key ?? nextKey(form) },
						{
							type: "select",
							action_id: "type",
							label: L("admin.field.type"),
							options: FIELD_TYPES.map((type) => ({ label: L(`type.${type}` as MessageKey), value: type })),
							initial_value: v?.type ?? "text",
						},
						{ type: "toggle", action_id: "required", label: L("admin.field.required"), initial_value: v?.required ?? false },
						{ type: "text_input", action_id: "options", label: L("admin.field.options"), multiline: true, initial_value: v?.options.join("\n") ?? "" },
						{
							type: "select",
							action_id: "preset",
							label: L("admin.field.preset"),
							options: PRESET_KEYS.map((p) => ({ label: L(`preset.${p}` as MessageKey), value: p })),
							initial_value: v?.preset ?? "none",
						},
						{ type: "number_input", action_id: "min", label: L("admin.field.min"), min: 0, initial_value: v?.min ?? 0 },
						{ type: "number_input", action_id: "max", label: L("admin.field.max"), min: 0, initial_value: v?.max ?? 0 },
						{ type: "text_input", action_id: "placeholder", label: L("admin.field.placeholder"), initial_value: v?.placeholder ?? "" },
						{ type: "text_input", action_id: "help", label: L("admin.field.help"), multiline: true, initial_value: v?.help ?? "" },
					],
					submit: { label: L("admin.field.save"), action_id: "save_field" },
				},
				{
					type: "actions",
					elements: [{ type: "button", label: L("admin.field.back"), action_id: "back_form", value: { form: form.id, tab: TAB.fields } }],
				},
			],
		};
	};

	// ---- 操作 ----
	if (input.type === "block_action") {
		const form = get(ref.form);
		switch (input.action_id) {
			case "back_list":
				return list();
			case "add_form": {
				if (forms.length >= MAX_FORMS) return list(fail(L("admin.forms.max", { n: MAX_FORMS })));
				const created = newForm(lang, newId(), uniquePath(forms, "/contact"));
				forms.push(created);
				await save();
				return view(get(created.id)!, TAB.basic, ok(L("admin.forms.added")));
			}
			case "edit_form":
				return form ? view(form, TAB.basic) : list(fail(L("admin.forms.notFound")));
			case "back_form":
				return form ? view(form, ref.tab ?? TAB.basic) : list();
			case "duplicate_form": {
				if (!form) return list(fail(L("admin.forms.notFound")));
				if (forms.length >= MAX_FORMS) return list(fail(L("admin.forms.max", { n: MAX_FORMS })));
				const copy: FormDef = {
					...structuredClone(form),
					id: newId(),
					name: `${form.name}${L("admin.forms.copySuffix")}`,
					path: uniquePath(forms, form.path),
					enabled: false,
				};
				forms.push(copy);
				await save();
				return list(ok(L("admin.forms.duplicated", { name: form.name })));
			}
			case "delete_form":
				if (!form) return list();
				forms = forms.filter((f) => f.id !== form.id);
				await save();
				return list(ok(L("admin.forms.deleted", { name: form.name })));
		}
		if (!form) return list(fail(L("admin.forms.notFound")));
		const index = form.fields.findIndex((f) => f.key === ref.field);
		switch (input.action_id) {
			case "add_field":
				if (form.fields.length >= MAX_FIELDS) return view(form, TAB.fields, fail(L("admin.fields.max", { n: MAX_FIELDS })));
				return fieldEditor(form, null);
			case "edit_field":
				return index >= 0 ? fieldEditor(form, form.fields[index]!) : view(form, TAB.fields, fail(L("admin.fields.notFound")));
			case "move_up":
			case "move_down": {
				const to = index + (input.action_id === "move_up" ? -1 : 1);
				if (index >= 0 && to >= 0 && to < form.fields.length) {
					[form.fields[index], form.fields[to]] = [form.fields[to]!, form.fields[index]!];
					await save();
				}
				return view(get(form.id)!, TAB.fields);
			}
			case "delete_field": {
				if (index < 0) return view(form, TAB.fields);
				const [removed] = form.fields.splice(index, 1);
				await save();
				return view(get(form.id)!, TAB.fields, ok(L("admin.fields.deleted", { label: removed!.label })));
			}
		}
		return view(form, TAB.basic);
	}

	if (input.type === "form_submit") {
		const values = input.values ?? {};
		const [kind, formId, fieldKey] = (input.block_id ?? "").split(":");
		const form = get(formId);
		if (!form) return list(fail(L("admin.forms.notFound")));
		const str = (k: string) => (typeof values[k] === "string" ? (values[k] as string) : "");

		switch (input.action_id) {
			case "save_basic": {
				const path = normalizePath(str("path"));
				if (!path) return view(form, TAB.basic, fail(L("admin.basic.pathInvalid")));
				if (isReservedPath(path)) return view(form, TAB.basic, fail(L("admin.basic.pathReserved", { path })));
				const other = forms.find((f) => f.id !== form.id && f.path === path);
				if (other) return view(form, TAB.basic, fail(L("admin.basic.pathTaken", { name: other.name })));
				const notifyTo = str("notifyTo").trim();
				if (notifyTo && !EMAIL_RE.test(notifyTo)) return view(form, TAB.basic, fail(L("admin.basic.emailInvalid")));
				Object.assign(form, {
					name: str("name").trim() || form.name,
					path,
					lang: LANG_CODES.includes(values.lang as Lang) ? values.lang : form.lang,
					notifyTo,
					enabled: values.enabled !== false,
				});
				await save();
				return view(get(form.id)!, TAB.basic, ok(L("admin.saved")));
			}
			case "save_texts": {
				for (const k of TEXT_KEYS) if (typeof values[k] === "string") (form.texts as Texts)[k] = values[k] as string;
				await save();
				return view(get(form.id)!, TAB.texts, ok(L("admin.saved")));
			}
			case "save_admin_mail":
				form.adminMail = { subject: str("subject"), body: str("body"), replyTo: str("replyTo") };
				await save();
				return view(get(form.id)!, TAB.adminMail, ok(L("admin.saved")));
			case "save_reply": {
				const enabled = values.enabled === true;
				if (enabled && !str("to")) return view(form, TAB.reply, fail(L("admin.reply.needEmail")));
				form.autoReply = { enabled, to: str("to"), subject: str("subject"), body: str("body") };
				await save();
				return view(get(form.id)!, TAB.reply, ok(L("admin.saved")));
			}
			case "save_field": {
				if (kind !== "field") break;
				const existing = form.fields.find((f) => f.key === fieldKey) ?? null;
				const key = str("key").trim().toLowerCase();
				const draft = normalizeField(values, key);
				if (!KEY_RE.test(key)) return fieldEditor(form, existing, draft, fail(L("admin.fields.keyInvalid")));
				if (form.fields.some((f) => f.key === key && f !== existing)) {
					return fieldEditor(form, existing, draft, fail(L("admin.fields.keyTaken", { key })));
				}
				if (CHOICE_TYPES.includes(draft.type) && draft.options.length === 0) {
					return fieldEditor(form, existing, draft, fail(L("admin.fields.needOptions")));
				}
				if (existing) {
					form.fields[form.fields.indexOf(existing)] = draft;
					if (existing.key !== key) renameKey(form, existing.key, key);
				} else {
					if (form.fields.length >= MAX_FIELDS) return view(form, TAB.fields, fail(L("admin.fields.max", { n: MAX_FIELDS })));
					form.fields.push(draft);
				}
				await save();
				return view(get(form.id)!, TAB.fields, ok(L("admin.fields.saved", { label: draft.label })));
			}
		}
		return view(form, TAB.basic);
	}

	return list();
}

/** 使われていない URL を作る（/contact、/contact-2、…） */
function uniquePath(forms: FormDef[], base: string): string {
	const used = new Set(forms.map((f) => f.path));
	if (!used.has(base)) return base;
	for (let i = 2; ; i++) if (!used.has(`${base}-${i}`)) return `${base}-${i}`;
}

function nextKey(form: FormDef): string {
	const used = new Set(form.fields.map((f) => f.key));
	for (let i = form.fields.length + 1; ; i++) if (!used.has(`field_${i}`)) return `field_${i}`;
}

/** 差し込み用の名前を変えたら、メールの差し込みと返信先の指定も合わせる */
function renameKey(form: FormDef, from: string, to: string) {
	const re = new RegExp(`\\{\\{\\s*${from}\\s*\\}\\}`, "g");
	for (const mail of [form.adminMail, form.autoReply]) {
		mail.subject = mail.subject.replace(re, `{{${to}}}`);
		mail.body = mail.body.replace(re, `{{${to}}}`);
	}
	if (form.adminMail.replyTo === from) form.adminMail.replyTo = to;
	if (form.autoReply.to === from) form.autoReply.to = to;
}

