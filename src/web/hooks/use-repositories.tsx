// Page-scoped GitHub repository catalog for `RepoPicker`, with on-demand refresh (`fresh: true`) and zero module-level
// mutable state.

import { useAction, useHeld } from "@earendil-works/pi-roam/v1/web";
import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { type Repository, RocketAdmin } from "../../contract.ts";
import type { AdminPlain } from "./use-admin.ts";

const NONE = {} as const;
const EMPTY_READ = [] as const;

export type RepositoriesState = {
	readonly rows: readonly Repository[] | null;
	readonly available: boolean;
	readonly loading: boolean;
	readonly error: string | undefined;
	readonly refresh: () => void;
};

const RepositoriesContext = createContext<RepositoriesState>({
	rows: null,
	available: false,
	loading: false,
	error: undefined,
	refresh: () => {},
});

export function RepositoriesProvider({ children }: { readonly children: ReactNode }) {
	const hold = useHeld(RocketAdmin, NONE, EMPTY_READ);
	const plain = hold.kind === "ready" ? (hold.held.plain as unknown as AdminPlain) : undefined;
	const { run, pending, error } = useAction(hold.kind === "ready" ? hold.held : undefined);
	const [rows, setRows] = useState<readonly Repository[] | null>(null);

	const load = useCallback(
		async (fresh: boolean) => {
			if (plain === undefined) return;
			const got = await run((ctx) => plain.repositories(fresh ? { fresh: true } : {}, ctx));
			if (got.kind === "done") setRows(got.value);
		},
		[plain, run],
	);

	useEffect(() => {
		if (plain === undefined) return;
		let active = true;
		void run((ctx) => plain.repositories({}, ctx)).then((got) => {
			if (active && got.kind === "done") setRows(got.value);
		});
		return () => {
			active = false;
		};
	}, [plain, run]);

	const refresh = useCallback(() => {
		void load(true);
	}, [load]);

	const value = useMemo<RepositoriesState>(
		() => ({ rows, available: plain !== undefined, loading: pending, error, refresh }),
		[rows, plain, pending, error, refresh],
	);

	return <RepositoriesContext.Provider value={value}>{children}</RepositoriesContext.Provider>;
}

export function useRepositories(): RepositoriesState {
	return useContext(RepositoriesContext);
}
