// What an agent said, drawn as its chat draws it.

import { imageLinks, Markdown } from "@earendil-works/elanor-markdown/react";
import styles from "./app.module.css";

/** `text` as Markdown. A picture shows as a link: opening a task loads nothing from an address an agent wrote. */
export const Said = ({ text }: { readonly text: string }) => (
	<div className={styles.said} data-rocket-said="">
		<Markdown breaks components={imageLinks} text={text} />
	</div>
);
