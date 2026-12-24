import { render } from "preact";
import { Sidebar } from "@/src/components/Sidebar";
import { followActiveTab } from "@/src/lib/active-tab";
import { queryClient } from "@/src/lib/queryClient";
import { QueryClientProvider } from "@tanstack/react-query";

import "@/src/lib/styles.css";

function App() {
	return (
		<QueryClientProvider client={queryClient}>
			{/* @ts-ignore */}
			<Sidebar />
		</QueryClientProvider>
	);
}

void (async () => {
	await followActiveTab();
	render(<App />, document.getElementById("app")!);
})();
