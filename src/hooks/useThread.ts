import { useQuery } from "@tanstack/react-query";
import { fetchProcessedThread, type Thread } from "@/src/lib/threadUtils";
import { atCuteState } from "@/src/lib/oauth";

export function useThread(uri: string, enabled: boolean) {
	const state = atCuteState.value;
	const rpc = state?.rpc ?? null;
	return useQuery<Thread, Error>({
		queryKey: ["thread", uri, state?.session.info.sub ?? null],
		queryFn: ({ signal }) => fetchProcessedThread(uri, signal, rpc),
		staleTime: 1000 * 60,
		enabled,
	});
}
