// Shimmering live activity line for a running task; renders nothing when the task is not moving.

import { isMoving } from "../../domain/task-view.ts";
import styles from "../app.module.css";
import type { Task } from "../types.ts";

export function Doing({ task }: { readonly task: Task }) {
	if (!isMoving(task) || task.doing === "") return null;
	return (
		<span className={styles.doing} data-rocket-doing="" title={task.doing}>
			{task.doing}
		</span>
	);
}
