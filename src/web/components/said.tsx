// Renders an agent's Markdown safely (`imageLinks` prevents loading external images from agent text).

import { imageLinks, Markdown } from "@earendil-works/elanor-markdown/react";
import styles from "../app.module.css";

export const Said = ({ text }: { readonly text: string }) => (
	<div className={styles.said} data-rocket-said="">
		<Markdown breaks components={imageLinks} text={text} />
	</div>
);
