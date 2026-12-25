// Rocket's own mark: a rocket climbing, its thrust a square behind it. The bolt is only for a quick task.

/** The mark, in the colour of its words and as large as them (`docs/logo` has it as files). */
export function RocketMark() {
	return (
		<svg
			aria-hidden="true"
			fill="currentColor"
			height="1em"
			stroke="currentColor"
			strokeLinejoin="round"
			strokeWidth="4"
			viewBox="0 0 64 64"
			width="1em"
		>
			<path d="M56 8C40 8 29 12 21 20L9 32H32V55L44 43C52 35 56 24 56 8Z" />
			<path d="M12 42H22V52H12Z" />
		</svg>
	);
}
