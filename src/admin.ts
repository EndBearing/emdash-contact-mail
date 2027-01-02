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
	/** 保存する。touched を渡したフォームは「更新」の日時を今にする */
	const save = async (touched?: FormDef) => {
		if (touched) touched.updatedAt = new Date().toISOString();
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
			{ type: "actions", elements: [{ type: "button", label: L("admin.forms.add"), action_id: "add_form", style: "primary" }] },
			forms.length
				? {
						type: "table",
						page_action_id: "forms_table",
						columns: [
							// 名前はボタン（押すと詳細）。Block Kit の表のリンクは特定のフォームを指せないため
							{ key: "name", label: L("admin.col.name"), format: "element" },
							{ key: "path", label: L("admin.col.url"), format: "code" },
							{ key: "lang", label: L("admin.col.lang") },
							{ key: "fields", label: L("admin.col.fields"), format: "number" },
							{ key: "status", label: L("admin.col.status"), format: "badge" },
							{ key: "updated", label: L("admin.col.updated"), format: "relative_time" },
							{ key: "more", label: L("admin.col.more"), format: "element" },
						],
						rows: forms.map((f) => ({
							name: { type: "button", label: f.name, action_id: "edit_form", value: { form: f.id } },
							path: f.path,
							lang: L(`lang.${f.lang}` as MessageKey),
							fields: f.fields.length,
							status: f.enabled
								? f.autoReply.enabled
									? `${L("admin.status.open")}・${L("admin.status.reply")}`
									: L("admin.status.open")
								: L("admin.status.off"),
							updated: f.updatedAt,
							more: {
								type: "menu",
								label: L("admin.more"),
								action_id: "form_menu",
								items: [
									{ label: L("admin.forms.duplicate"), value: `duplicate:${f.id}` },
									{ label: L("admin.forms.delete"), value: `delete:${f.id}` },
								],
							},
						})),
					}
				: { type: "empty", title: L("admin.forms.empty"), description: L("admin.forms.emptyHelp") },
			...(forms.length ? [{ type: "context", text: L("admin.forms.count", { n: forms.length }) }] : []),
		],
	});

	/**
	 * パンくず。Block Kit の画面は URL が変わらず、ブラウザの「戻る」では前の画面に戻れないため、
	 * サブ画面の一番上に、上の階層へ戻るボタンと、今いる場所を出す。
	 * trail の最後が今の画面。それより前は、押すとその画面に戻るボタンになる。
	 */
	type Crumb = { label: string; action_id: string; value?: Ref };
	const crumbs = (trail: Crumb[], current: string) => [
		{
			type: "actions",
			elements: trail.map((c) => ({
				type: "button",
				label: `← ${c.label}`,
				action_id: c.action_id,
				...(c.value ? { value: c.value } : {}),
			})),
		},
		{ type: "context", text: `${[...trail.map((c) => c.label), current].join(" › ")}　${L("admin.crumb.hint")}` },
	];
	const toList: Crumb = { label: L("admin.crumb.list"), action_id: "back_list" };
	const toForm = (form: FormDef, tab: number = TAB.basic): Crumb => ({
		label: form.name,
		action_id: "back_form",
		value: { form: form.id, tab },
	});

	/** 削除の確認（メニューには確認ダイアログを付けられないので、画面で確かめる） */
	const confirmDelete = (
		trail: Crumb[],
		title: string,
		text: string,
		value: Ref,
		actionId: string,
		backAction: string,
		backValue?: Ref,
	) => ({
		blocks: [
			...crumbs(trail, L("admin.crumb.confirm")),
			{ type: "header", text: title },
			{ type: "banner", variant: "alert", description: text },
			{
				type: "actions",
				elements: [
					{ type: "button", label: L("admin.delete.confirmButton"), action_id: actionId, value, style: "danger" },
					{ type: "button", label: L("admin.cancel"), action_id: backAction, ...(backValue ? { value: backValue } : {}) },
				],
			},
		],
	});

	const view = (form: FormDef, tab: number, toast?: Toast) => {
		const n = form.fields.length;
		const emailOptions = [
			{ label: L("admin.mail.none"), value: "" },
			...form.fields.filter((f) => f.type === "email").map((f) => ({ label: f.label, value: f.key })),
		];
		const vars = form.fields.map((f) => `{{${f.key}}}（${f.label}）`).join("、");
		const fieldBlocks = [
			{
				type: "table",
				page_action_id: "fields_table",
				columns: [
					{ key: "no", label: L("admin.col.no"), format: "number" },
					{ key: "label", label: L("admin.col.label"), format: "element" },
					{ key: "key", label: L("admin.col.key"), format: "code" },
					{ key: "type", label: L("admin.col.type") },
					{ key: "required", label: L("admin.col.required"), format: "badge" },
					{ key: "check", label: L("admin.col.check") },
					{ key: "more", label: L("admin.col.more"), format: "element" },
				],
				rows: form.fields.map((f, i) => ({
					no: i + 1,
					label: { type: "button", label: f.label, action_id: "edit_field", value: { form: form.id, field: f.key } },
					key: `{{${f.key}}}`,
					type: L(`type.${f.type}` as MessageKey) + (CHOICE_TYPES.includes(f.type) ? `（${f.options.join(" / ")}）` : ""),
					required: f.required ? L("admin.required.yes") : null,
					check: f.preset !== "none" ? L(`preset.${f.preset}` as MessageKey) : "",
					more: {
						type: "menu",
						label: L("admin.more"),
						action_id: "field_menu",
						items: [
							...(i > 1 ? [{ label: L("admin.fields.top"), value: `top:${form.id}:${f.key}` }] : []),
							...(i > 0 ? [{ label: L("admin.fields.up"), value: `up:${form.id}:${f.key}` }] : []),
							...(i < n - 1 ? [{ label: L("admin.fields.down"), value: `down:${form.id}:${f.key}` }] : []),
							...(i < n - 2 ? [{ label: L("admin.fields.bottom"), value: `bottom:${form.id}:${f.key}` }] : []),
							{ label: L("admin.fields.delete"), value: `delete:${form.id}:${f.key}` },
						],
					},
				})),
			},
			{ type: "context", text: L("admin.fields.count", { n }) },
		];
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
				...crumbs([toList], form.name),
				{ type: "header", text: L("admin.form.heading", { name: form.name }) },
				{ type: "context", text: L("admin.form.liveNote", { path: form.path }) },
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
								{
									type: "actions",
									elements: [{ type: "button", label: L("admin.fields.add"), action_id: "add_field", value: { form: form.id }, style: "primary" }],
								},
								...(n ? fieldBlocks : [{ type: "empty", title: L("admin.fields.empty") }]),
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
								...(emailOptions.length === 1 ? [{ type: "banner", variant: "alert", description: L("admin.mail.replyToUnavailable") }] : []),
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
				...crumbs([toList, toForm(form, TAB.fields)], f ? f.label : L("admin.field.addTitle")),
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
	// 「その他」メニューの値（"操作:フォーム[:項目]"）を、ボタンと同じ形の操作にする
	if (input.type === "block_action" && (input.action_id === "form_menu" || input.action_id === "field_menu")) {
		const [op, formId, fieldKey] = String(input.value ?? "").split(":");
		const form = get(formId);
		if (!form) return list(fail(L("admin.forms.notFound")));
		if (input.action_id === "form_menu") {
			if (op === "delete") {
				return confirmDelete(
					[toList],
					L("admin.forms.deleteTitle", { name: form.name }),
					L("admin.forms.deleteText"),
					{ form: form.id },
					"delete_form",
					"back_list",
				);
			}
			input = { type: "block_action", action_id: "duplicate_form", value: { form: form.id } };
		} else {
			const field = form.fields.find((f) => f.key === fieldKey);
			if (!field) return view(form, TAB.fields, fail(L("admin.fields.notFound")));
			if (op === "delete") {
				return confirmDelete(
					[toList, toForm(form, TAB.fields)],
					L("admin.fields.deleteTitle", { label: field.label }),
					L("admin.fields.deleteText"),
					{ form: form.id, field: field.key },
					"delete_field",
					"back_form",
					{ form: form.id, tab: TAB.fields },
				);
			}
			const moves: Record<string, string> = { top: "move_top", up: "move_up", down: "move_down", bottom: "move_bottom" };
			input = { type: "block_action", action_id: moves[op ?? ""] ?? "back_form", value: { form: form.id, field: field.key, tab: TAB.fields } };
		}
		Object.assign(ref, input.value);
	}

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
				await save(copy);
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
			case "move_top":
			case "move_up":
			case "move_down":
			case "move_bottom": {
				const last = form.fields.length - 1;
				const to = { move_top: 0, move_up: index - 1, move_down: index + 1, move_bottom: last }[input.action_id];
				if (index >= 0 && to >= 0 && to <= last && to !== index) {
					const [moved] = form.fields.splice(index, 1);
					form.fields.splice(to, 0, moved!);
					await save(form);
				}
				return view(get(form.id)!, TAB.fields);
			}
			case "delete_field": {
				if (index < 0) return view(form, TAB.fields);
				const [removed] = form.fields.splice(index, 1);
				await save(form);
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
				await save(form);
				return view(get(form.id)!, TAB.basic, ok(L("admin.saved")));
			}
			case "save_texts": {
				for (const k of TEXT_KEYS) if (typeof values[k] === "string") (form.texts as Texts)[k] = values[k] as string;
				await save(form);
				return view(get(form.id)!, TAB.texts, ok(L("admin.saved")));
			}
			case "save_admin_mail":
				form.adminMail = { subject: str("subject"), body: str("body"), replyTo: str("replyTo") };
				await save(form);
				return view(get(form.id)!, TAB.adminMail, ok(L("admin.saved")));
			case "save_reply": {
				const enabled = values.enabled === true;
				if (enabled && !str("to")) return view(form, TAB.reply, fail(L("admin.reply.needEmail")));
				form.autoReply = { enabled, to: str("to"), subject: str("subject"), body: str("body") };
				await save(form);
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
				await save(form);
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

