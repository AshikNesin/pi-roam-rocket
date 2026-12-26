// Why an action was refused, where it was asked for: the server's words, without the plugin's name in front of them.

import { ErrorLine } from "@earendil-works/pi-roam/v1/web";
import css from "./project-form.module.css";

export function Refused({ text, className }: { readonly text: string | undefined; readonly className?: string }) {
	if (text === undefined || text === "") return null;
	const words = text.replace(/^rocket: (.)/, (_all, first: string) => first.toUpperCase());
	return (
		<div className={className} data-rocket-refused="">
			<div className={css.refused}>
				<ErrorLine text={words} />
			</div>
		</div>
	);
}
