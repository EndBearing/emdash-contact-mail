import type { AstroIntegration } from "astro";

export interface ContactMailOptions {
	/**
	 * Your layout component, relative to the project root, e.g. "./src/layouts/Base.astro".
	 * It receives `title`, `description` and `lang`, and must render `<slot />`.
	 * フォームを包むサイトのレイアウト。省略すると素のページになる。
	 */
	layout?: string;
	/** The plugin ID. Detected automatically; set it only if detection fails. */
	pluginId?: string;
}

export default function contactMail(options?: ContactMailOptions): AstroIntegration;
