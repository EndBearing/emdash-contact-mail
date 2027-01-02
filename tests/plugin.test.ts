import { afterEach, describe, expect, it } from "vitest";

import { createPluginTestHost, type PluginTestHost } from "@emdash-cms/plugin-test";

import { adminReplyTo, newField, newForm, normalizeForm } from "../src/form";

let host: PluginTestHost | undefined;

afterEach(async () => {
	await host?.dispose();
	host = undefined;
});

type Config = {
	found: boolean;
	id?: string;
	lang?: string;
	fields?: Array<{ key: string; type: string }>;
	texts?: Record<string, string>;
	messages?: Record<string, string>;
};
type AdminResponse = { blocks: Array<Record<string, unknown>>; toast?: { message: string; type: string } };

const config = (h: PluginTestHost, path: string) =>
	h.invokeRoute("config", undefined, { method: "GET", url: `https://example.test/_emdash/api/plugins/contact-mail/config?path=${encodeURIComponent(path)}` }) as Promise<Config>;
const admin = (h: PluginTestHost, input: Record<string, unknown>) => h.invokeRoute("admin", { page: "/forms", ...input }) as Promise<AdminResponse>;

describe("config", () => {
	it("creates the first form at /contact in the site's language (English by default)", async () => {
		host = await createPluginTestHost();
		const c = await config(host, "/contact");
		expect(c.found).toBe(true);
		expect(c.lang).toBe("en");
		expect(c.fields?.map((f) => f.key)).toEqual(["name", "email", "message"]);
		expect(c.texts?.title).toBe("Contact");
	});

	it("creates a Japanese first form on a Japanese site", async () => {
		const { createPluginRuntimeTestHost } = await import("@emdash-cms/plugin-test");
		const rt = await createPluginRuntimeTestHost({ site: { locale: "ja" } });
		try {
			const c = (await rt.transport.invokeRoute("config", undefined, { method: "GET", url: "https://x.test/?path=/contact" })) as Config;
			expect(c.lang).toBe("ja");
			expect(c.texts?.title).toBe("お問い合わせ");
		} finally {
			await rt.dispose();
		}
	});

	it("lists the URLs of forms that accept messages", async () => {
		host = await createPluginTestHost();
		await config(host, "/contact");
		expect(await host.invokeRoute("paths", undefined, { method: "GET", url: "https://x.test/" })).toEqual({ paths: ["/contact"] });
	});

	it("returns found: false for an unknown URL", async () => {
		host = await createPluginTestHost();
		expect((await config(host, "/nope")).found).toBe(false);
	});
});

describe("forms admin", () => {
	it("adds a second form with its own URL and language", async () => {
		host = await createPluginTestHost();
		await config(host, "/contact");
		const added = await admin(host, { type: "block_action", action_id: "add_form" });
		expect(added.toast?.type).toBe("success");

		const forms = (await host.kv.get<Array<{ id: string; path: string }>>("forms"))!;
		expect(forms.map((f) => f.path)).toEqual(["/contact", "/contact-2"]);
		const id = forms[1]!.id;

		const saved = await admin(host, {
			type: "form_submit",
			action_id: "save_basic",
			block_id: `form:${id}`,
			values: { name: "Work", path: "/Job/Apply/", lang: "en", notifyTo: "", enabled: true },
		});
		expect(saved.toast?.type).toBe("success");

		const c = await config(host, "/job/apply");
		expect(c.found).toBe(true);
		expect(c.lang).toBe("en");
		expect(c.messages?.["public.required"]).toBe("Required");
	});

	it("rejects a URL another form already uses", async () => {
		host = await createPluginTestHost();
		await config(host, "/contact");
		await admin(host, { type: "block_action", action_id: "add_form" });
		const forms = (await host.kv.get<Array<{ id: string }>>("forms"))!;
		const res = await admin(host, {
			type: "form_submit",
			action_id: "save_basic",
			block_id: `form:${forms[1]!.id}`,
			values: { name: "x", path: "/contact", lang: "ja", notifyTo: "", enabled: true },
		});
		expect(res.toast?.type).toBe("error");
	});

	it("renames a field key and updates the email templates", async () => {
		host = await createPluginTestHost();
		await config(host, "/contact");
		const [form] = (await host.kv.get<Array<{ id: string }>>("forms"))!;
		await admin(host, {
			type: "form_submit",
			action_id: "save_field",
			block_id: `field:${form!.id}:name`,
			values: { label: "Full name", key: "full_name", type: "text", required: true },
		});
		const [after] = (await host.kv.get<Array<{ fields: Array<{ key: string }>; adminMail: { subject: string } }>>("forms"))!;
		expect(after!.fields.map((f) => f.key)).toContain("full_name");
		expect(after!.adminMail.subject).toContain("{{full_name}}");
	});
});

describe("send", () => {
	it("returns field errors in the form's language without storing input", async () => {
		host = await createPluginTestHost();
		const c = await config(host, "/contact");
		const res = (await host.invokeRoute("send", { form: c.id, values: { name: "", email: "bad", message: "" }, token: "t" })) as {
			ok: boolean;
			fields: Record<string, string>;
		};
		expect(res.ok).toBe(false);
		expect(res.fields.name).toBe("Enter Name.");
		expect(res.fields.email).toBe("Enter a valid email address.");
		expect(await host.storage("deliveries").list()).toEqual([]);
	});

	it("rejects an unknown form", async () => {
		host = await createPluginTestHost();
		const res = (await host.invokeRoute("send", { form: "nope", values: {} })) as { ok: boolean };
		expect(res.ok).toBe(false);
	});
});

describe("admin pages (Block Kit validated by the host)", () => {
	it("renders the forms list, a form, the field editor and the log in Japanese and English", async () => {
		const { createPluginRuntimeTestHost } = await import("@emdash-cms/plugin-test");
		const rt = await createPluginRuntimeTestHost();
		try {
			const ja = await rt.admin.loadPage("/forms", { locale: "ja" });
			expect(JSON.stringify(ja.blocks)).toContain("お問い合わせフォーム");
			const en = await rt.admin.loadPage("/forms", { locale: "en" });
			expect(JSON.stringify(en.blocks)).toContain("Contact forms");

			const forms = (await rt.transport.invokeRoute("config", undefined, {
				method: "GET",
				url: "https://example.test/x?path=/contact",
			})) as { id: string };
			const edit = await rt.admin.act("/forms", "edit_form", { value: { form: forms.id }, locale: "en" });
			expect(JSON.stringify(edit.blocks)).toContain("Notification email");
			const field = await rt.admin.act("/forms", "edit_field", { value: { form: forms.id, field: "name" }, locale: "ja" });
			expect(JSON.stringify(field.blocks)).toContain("差し込み用の名前");
			const added = await rt.admin.act("/forms", "add_form", { locale: "ja" });
			expect(added.toast?.type).toBe("success");

			const log = await rt.admin.loadPage("/log", { locale: "en" });
			expect(JSON.stringify(log.blocks)).toContain("Contact delivery log");
			const widget = await rt.admin.loadWidget("log", { locale: "ja" });
			expect(JSON.stringify(widget.blocks)).toContain("入力の文字数");
		} finally {
			await rt.dispose();
		}
	});
});

describe("settings page", () => {
	it("saves shared settings in the admin's language and encrypts the secret", async () => {
		// テスト用の暗号鍵（emdash secrets generate と同じ形）。本物の鍵ではない
		const bytes = crypto.getRandomValues(new Uint8Array(32));
		process.env.EMDASH_ENCRYPTION_KEY = `emdash_enc_v1_${Buffer.from(bytes).toString("base64url")}`;
		const { createPluginRuntimeTestHost } = await import("@emdash-cms/plugin-test");
		const rt = await createPluginRuntimeTestHost();
		try {
			const en = await rt.admin.loadPage("/settings", { locale: "en" });
			expect(JSON.stringify(en.blocks)).toContain("Contact Mail settings");
			const saved = await rt.admin.submit(
				"/settings",
				"save_settings",
				{ notifyTo: "owner@example.com", siteKey: "site-key", secret: "top-secret", perHour: 7 },
				{ blockId: "settings", locale: "ja" },
			);
			expect(saved.toast?.type).toBe("success");
			expect(JSON.stringify(saved.blocks)).toContain("Contact Mail の設定");
			expect(await rt.inspect.setting("notifyTo")).toBe("owner@example.com");
			expect(await rt.inspect.setting("perHour")).toBe(7);
			const raw = await rt.inspect.settings.raw("turnstileSecret");
			expect(JSON.stringify(raw)).not.toContain("top-secret");

			// 空のまま保存しても、シークレットキーは消えない
			await rt.admin.submit("/settings", "save_settings", { notifyTo: "owner@example.com", siteKey: "site-key", secret: "", perHour: 7 }, { blockId: "settings" });
			expect(await rt.inspect.settings.raw("turnstileSecret")).toEqual(raw);
		} finally {
			await rt.dispose();
		}
	});
});

describe("list tables", () => {
	it("shows forms and fields as tables, and the menu reorders, duplicates and confirms deletes", async () => {
		const { createPluginRuntimeTestHost } = await import("@emdash-cms/plugin-test");
		const rt = await createPluginRuntimeTestHost();
		try {
			const list = await rt.admin.loadPage("/forms", { locale: "ja" });
			const table = list.blocks.find((b) => b.type === "table") as { rows: Array<Record<string, unknown>> };
			expect(table.rows[0]).toMatchObject({ path: "/contact", status: "受付中", fields: 3 });
			expect(table.rows[0]!.edit).toBeUndefined();
			const id = ((await rt.transport.invokeRoute("config", undefined, { method: "GET", url: "https://x.test/?path=/contact" })) as { id: string }).id;

			// 項目を下へ
			const moved = await rt.admin.act("/forms", "field_menu", { value: `down:${id}:name`, locale: "ja" });
			const panels = (moved.blocks.find((b) => b.type === "tab") as { panels: Array<{ blocks: Array<{ type: string; rows?: Array<{ key: string }> }> }> }).panels;
			const fieldsTable = panels[1]!.blocks.find((b) => b.type === "table")!;
			expect(fieldsTable.rows!.map((r) => r.key)).toEqual(["{{email}}", "{{name}}", "{{message}}"]);

			// 項目を先頭へ
			const top = await rt.admin.act("/forms", "field_menu", { value: `top:${id}:message`, locale: "ja" });
			const topRows = ((top.blocks.find((b) => b.type === "tab") as typeof moved.blocks[number] & { panels: typeof panels }).panels[1]!.blocks.find((b) => b.type === "table")!).rows!;
			expect(topRows.map((r) => r.key)).toEqual(["{{message}}", "{{email}}", "{{name}}"]);

			// 名前のボタンで詳細を開く
			const nameCell = (table.rows[0]!.name as { action_id: string; value: unknown });
			expect(nameCell.action_id).toBe("edit_form");
			const opened = await rt.admin.act("/forms", nameCell.action_id, { value: nameCell.value, locale: "ja" });
			expect(JSON.stringify(opened.blocks)).toContain("フォームを編集");
			// パンくず：一番上に「← フォーム一覧」
			expect(opened.blocks[0]).toMatchObject({ type: "actions", elements: [{ label: "← フォーム一覧", action_id: "back_list" }] });
			const field = await rt.admin.act("/forms", "edit_field", { value: { form: id, field: "email" }, locale: "ja" });
			expect((field.blocks[0] as { elements: Array<{ action_id: string }> }).elements.map((e) => e.action_id)).toEqual(["back_list", "back_form"]);
			const back = await rt.admin.act("/forms", "back_form", { value: { form: id, tab: 1 }, locale: "ja" });
			expect((back.blocks.find((b) => b.type === "tab") as { default_tab: number }).default_tab).toBe(1);

			// 削除はまず確認画面
			const confirm = await rt.admin.act("/forms", "field_menu", { value: `delete:${id}:name`, locale: "ja" });
			expect(JSON.stringify(confirm.blocks)).toContain("削除する");

			// 複製
			const dup = await rt.admin.act("/forms", "form_menu", { value: `duplicate:${id}`, locale: "ja" });
			expect(dup.toast?.type).toBe("success");
			const after = dup.blocks.find((b) => b.type === "table") as { rows: Array<Record<string, unknown>> };
			expect(after.rows).toHaveLength(2);
			expect(after.rows[1]).toMatchObject({ path: "/contact-2", status: "停止中" });
		} finally {
			await rt.dispose();
		}
	});
});

describe("admin Reply-To (replyTo)", () => {
	const email = (key: string) => newField({ key, label: key, type: "email" });
	const base = () => newForm("en", "f1", "/contact");

	it("a new form replies to its email field by default", () => {
		const f = base();
		expect(f.adminMail.replyTo).toBe("email");
		expect(f.fields.find((x) => x.key === "email")?.type).toBe("email");
	});

	it("adminReplyTo returns the sender's address", () => {
		expect(adminReplyTo(base(), new Map([["email", "taro@example.com"]]))).toBe("taro@example.com");
	});

	it("adminReplyTo rejects values with line breaks (header injection)", () => {
		const v = adminReplyTo(base(), new Map([["email", "a@example.com\r\nBcc: x@example.com"]]));
		expect(v).toBeUndefined();
	});

	it("adminReplyTo is undefined for empty values or an empty replyTo", () => {
		expect(adminReplyTo(base(), new Map([["email", ""]]))).toBeUndefined();
		const f = base();
		f.adminMail.replyTo = "";
		expect(adminReplyTo(f, new Map([["email", "taro@example.com"]]))).toBeUndefined();
	});

	it("normalizeForm empties replyTo when the form has no email field", () => {
		const f = base();
		f.fields = f.fields.filter((x) => x.type !== "email");
		expect(normalizeForm(f, "f1").adminMail.replyTo).toBe("");
	});

	it("normalizeForm empties replyTo when it points at a text field", () => {
		const f = base();
		f.adminMail.replyTo = "name";
		expect(normalizeForm(f, "f1").adminMail.replyTo).toBe("");
		f.fields.push(email("work_mail"));
		f.adminMail.replyTo = "work_mail";
		expect(normalizeForm(f, "f1").adminMail.replyTo).toBe("work_mail");
	});

	it("the notification tab warns only when the form has no email field", async () => {
		const { createPluginRuntimeTestHost } = await import("@emdash-cms/plugin-test");
		const rt = await createPluginRuntimeTestHost();
		try {
			const c = (await rt.transport.invokeRoute("config", undefined, { method: "GET", url: "https://example.test/x?path=/contact" })) as { id: string };
			const withEmail = await rt.admin.act("/forms", "edit_form", { value: { form: c.id }, locale: "en" });
			expect(JSON.stringify(withEmail.blocks)).not.toContain("Reply-To can't be set");

			await rt.admin.act("/forms", "delete_field", { value: { form: c.id, field: "email" }, locale: "en" });
			const en = JSON.stringify((await rt.admin.act("/forms", "edit_form", { value: { form: c.id }, locale: "en" })).blocks);
			const ja = JSON.stringify((await rt.admin.act("/forms", "edit_form", { value: { form: c.id }, locale: "ja" })).blocks);
			expect(en).toContain("This form has no email field, so Reply-To can't be set.");
			expect(ja).toContain("このフォームにはメールアドレス項目がないため、返信先を設定できません。");
		} finally {
			await rt.dispose();
		}
	});
});
